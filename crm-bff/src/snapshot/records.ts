import { randomUUID } from 'node:crypto'
import { query, withTransaction } from '../db/pool.js'
import { SnapshotHttpError } from './errors.js'
import { isSandboxEnvironment } from './environment.js'
import {
  directRelations,
  isDeferredImportEdge,
  orderParentFirst,
  planRecordImport,
  type FkEdge,
} from './relations.js'

const IDENT = /^[a-z][a-z0-9_]*$/

function quoteIdent(ident: string): string {
  const name = ident.trim().toLowerCase()
  if (!IDENT.test(name)) throw new SnapshotHttpError(400, `Unsafe object name: ${ident}`)
  return `"${name}"`
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

export async function loadRelationEdges(): Promise<FkEdge[]> {
  // Include soft-deleted entities: config apply may soft-delete internal
  // objects (e.g. doc_*) that are absent from the snapshot entity list, but
  // their fields/relations/tables remain and record import still needs remaps.
  const rows = await query<{
    from_entity: string
    field: string
    to_entity: string
    required: boolean
    meta: unknown
  }>(
    `SELECT e.api_name AS from_entity,
            f.api_name AS field,
            related.api_name AS to_entity,
            COALESCE(f.required, false) AS required,
            r.meta AS meta
     FROM public.fields f
     JOIN public.entities e ON e.id = f.entity_id
     JOIN public.relations r ON r.field_id = f.id AND upper(r.kind) = 'M2O'
     JOIN public.entities related ON related.id = r.related_entity_id
     ORDER BY e.api_name, f.api_name`,
  )
  return rows.map((row) => {
    const meta = asObject(row.meta)
    const onDelete = String(meta.on_delete || 'SET NULL')
    return {
      fromEntity: row.from_entity,
      field: row.field,
      toEntity: row.to_entity,
      onDelete,
      required: Boolean(row.required),
    }
  })
}

export async function listDirectRelations(entity: string): Promise<ReturnType<typeof directRelations>> {
  const name = entity.trim().toLowerCase()
  if (!IDENT.test(name)) throw new SnapshotHttpError(400, 'entity is required')
  return directRelations(name, await loadRelationEdges())
}

export type SnapshotRecord = {
  recordId: string
  status: string
  data: Record<string, unknown>
  columns: Record<string, unknown>
}

const SKIP_COLUMNS = new Set([
  'record_id',
  'status',
  'data',
  'created_at',
  'updated_at',
  'date_created',
  'date_updated',
  'owner_id',
  'user_created',
  'user_updated',
])

async function readEntityRecords(entity: string): Promise<SnapshotRecord[]> {
  const table = quoteIdent(entity)
  const exists = await query<{ exists: boolean }>(
    `SELECT to_regclass($1) IS NOT NULL AS exists`,
    [`crm_schema.${entity}`],
  )
  if (!exists[0]?.exists) return []
  const rows = await query<Record<string, unknown>>(
    `SELECT * FROM crm_schema.${table} ORDER BY record_id`,
  )
  return rows.map((row) => {
    const columns: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
      if (SKIP_COLUMNS.has(key)) continue
      columns[key] = value
    }
    return {
      recordId: String(row.record_id ?? ''),
      status: row.status == null ? 'published' : String(row.status),
      data: asObject(row.data),
      columns,
    }
  })
}

export async function exportSelectedRecords(input: {
  entities: string[]
  confirmSensitive?: boolean
}): Promise<{ order: string[]; records: Record<string, SnapshotRecord[]> }> {
  const edges = await loadRelationEdges()
  const plan = planRecordImport(input.entities, edges, Boolean(input.confirmSensitive))
  const records: Record<string, SnapshotRecord[]> = {}
  for (const entity of plan.order) {
    records[entity] = await readEntityRecords(entity)
  }
  return { order: plan.order, records }
}

/** All self-M2O fields (e.g. item_group.parent + item_group.parent_group). */
function selfParentFields(entity: string, edges: readonly FkEdge[]): string[] {
  return edges
    .filter((item) => item.fromEntity === entity && item.toEntity === entity)
    .map((item) => item.field)
}

function coerceId(value: unknown): string | null {
  if (value == null) return null
  if (typeof value === 'string') {
    const text = value.trim()
    return text && text !== 'null' ? text : null
  }
  if (typeof value === 'number' || typeof value === 'bigint') return String(value)
  if (typeof value === 'object' && value !== null && 'id' in value) {
    return coerceId((value as { id: unknown }).id)
  }
  return null
}

function readField(row: SnapshotRecord, field: string): string | null {
  return coerceId(row.columns[field]) ?? coerceId(row.data[field])
}

function writeField(row: SnapshotRecord, field: string, value: string | null): void {
  if (field in row.columns) row.columns[field] = value
  if (field in row.data || !(field in row.columns)) row.data[field] = value
}

export async function importSelectedRecords(
  input: {
    entities: string[]
    records: Record<string, SnapshotRecord[]>
    confirmSensitive?: boolean
  },
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ imported: number }> {
  if (!isSandboxEnvironment(env)) {
    throw new SnapshotHttpError(
      403,
      'Record import is only allowed when APP_ENV=sandbox.',
    )
  }
  const edges = await loadRelationEdges()
  const plan = planRecordImport(input.entities, edges, Boolean(input.confirmSensitive))
  const clearFields = new Map<string, Set<string>>()
  for (const clear of plan.clears) {
    const set = clearFields.get(clear.entity) ?? new Set<string>()
    set.add(clear.field)
    clearFields.set(clear.entity, set)
  }
  // Per-entity id maps so message.id cannot be mistaken for incoming_message.id.
  const idMapByEntity = new Map<string, Map<string, string>>()
  for (const entity of plan.order) {
    const map = new Map<string, string>()
    for (const row of input.records[entity] ?? []) {
      if (row.recordId) map.set(row.recordId, randomUUID())
    }
    idMapByEntity.set(entity, map)
  }
  const remapFk = (toEntity: string, current: string): string | null =>
    idMapByEntity.get(toEntity)?.get(current) ?? null

  type TxQuery = typeof query
  const imported = await withTransaction(async (tx: TxQuery) => {
    // Optional: skip FK triggers for this transaction (superuser / REPLICATION).
    // Use a savepoint so permission errors do not abort the whole import tx.
    let fksOff = false
    await tx('SAVEPOINT before_replication_role')
    try {
      await tx(`SELECT set_config('session_replication_role', 'replica', true)`)
      fksOff = true
      await tx('RELEASE SAVEPOINT before_replication_role')
    } catch {
      await tx('ROLLBACK TO SAVEPOINT before_replication_role')
      fksOff = false
    }

    for (const entity of [...plan.order].reverse()) {
      const exists = await tx<{ exists: boolean }>(
        `SELECT to_regclass($1) IS NOT NULL AS exists`,
        [`crm_schema.${entity}`],
      )
      if (!exists[0]?.exists) continue
      await tx(`DELETE FROM crm_schema.${quoteIdent(entity)}`)
    }

    const selected = new Set(plan.order)
    const deferredEdges = edges.filter((edge) => isDeferredImportEdge(edge, selected))
    const deferredByEntity = new Map<string, FkEdge[]>()
    for (const edge of deferredEdges) {
      const list = deferredByEntity.get(edge.fromEntity) ?? []
      list.push(edge)
      deferredByEntity.set(edge.fromEntity, list)
    }
    type DeferredPatch = {
      entity: string
      recordId: string
      fields: Record<string, string | null>
    }
    const patches: DeferredPatch[] = []

    let count = 0
    for (const entity of plan.order) {
      const entityIds = idMapByEntity.get(entity) ?? new Map()
      const parentFields = selfParentFields(entity, edges)
      const rows = orderParentFirst(
        input.records[entity] ?? [],
        parentFields,
        (row, field) => readField(row, field),
      )
      const fkFields = edges.filter((edge) => edge.fromEntity === entity)
      const deferredFields = new Set(
        (deferredByEntity.get(entity) ?? []).map((edge) => edge.field),
      )
      for (const row of rows) {
        for (const field of clearFields.get(entity) ?? []) writeField(row, field, null)
        for (const edge of fkFields) {
          const current = readField(row, edge.field)
          if (!current) continue
          writeField(row, edge.field, remapFk(edge.toEntity, current))
        }
        writeField(row, 'owner_id', null)

        const newId = row.recordId ? entityIds.get(row.recordId) : undefined
        if (!newId) {
          throw new SnapshotHttpError(
            500,
            `Missing remapped id for ${entity} record ${row.recordId || '(empty)'}`,
          )
        }

        // Defer optional FKs (cycles like message ↔ incoming_message) until all rows exist.
        const deferredValues: Record<string, string | null> = {}
        for (const field of deferredFields) {
          deferredValues[field] = readField(row, field)
          writeField(row, field, null)
        }
        if (Object.keys(deferredValues).length) {
          patches.push({ entity, recordId: newId, fields: deferredValues })
        }

        await insertRecord(tx, entity, newId, row)
        count += 1
      }
    }

    for (const patch of patches) {
      await updateRecordFields(tx, patch.entity, patch.recordId, patch.fields)
    }

    if (fksOff) {
      await tx(`SELECT set_config('session_replication_role', 'origin', true)`)
    }
    return count
  })
  return { imported }
}

async function updateRecordFields(
  tx: typeof query,
  entity: string,
  recordId: string,
  fields: Record<string, string | null>,
): Promise<void> {
  const entries = Object.entries(fields).filter(([key]) => IDENT.test(key))
  if (!entries.length) return
  const cols = await tx<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'crm_schema' AND table_name = $1`,
    [entity],
  )
  const have = new Set(cols.map((column) => column.column_name))
  const sets: string[] = []
  const params: unknown[] = [recordId]
  for (const [key, value] of entries) {
    if (!have.has(key)) continue
    params.push(value)
    sets.push(`${quoteIdent(key)} = $${params.length}`)
  }
  if (!sets.length) return
  await tx(
    `UPDATE crm_schema.${quoteIdent(entity)}
     SET ${sets.join(', ')}
     WHERE ${quoteIdent('record_id')} = $1`,
    params,
  )
}

async function insertRecord(
  tx: typeof query,
  entity: string,
  recordId: string,
  row: SnapshotRecord,
): Promise<void> {
  const table = quoteIdent(entity)
  const cols = await tx<{ column_name: string; udt_name: string }>(
    `SELECT column_name, udt_name FROM information_schema.columns
     WHERE table_schema = 'crm_schema' AND table_name = $1`,
    [entity],
  )
  const have = new Map(cols.map((column) => [column.column_name, column.udt_name]))
  const names = ['record_id']
  const params: unknown[] = [recordId]
  // crm_schema.record_id is text (UUID field type maps to text).
  const placeholders = ['$1']
  if (have.has('status')) {
    names.push('status')
    params.push(row.status || 'published')
    placeholders.push(`$${params.length}`)
  }
  if (have.has('data')) {
    names.push('data')
    params.push(JSON.stringify(row.data ?? {}))
    placeholders.push(`$${params.length}::jsonb`)
  }
  if (have.has('owner_id')) {
    names.push('owner_id')
    params.push(null)
    placeholders.push(`$${params.length}`)
  }
  for (const [key, value] of Object.entries(row.columns)) {
    if (!IDENT.test(key) || !have.has(key) || key === 'record_id' || key === 'owner_id') continue
    names.push(key)
    const udt = have.get(key)
    if (udt === 'json' || udt === 'jsonb') {
      params.push(typeof value === 'string' ? value : JSON.stringify(value ?? null))
      placeholders.push(`$${params.length}::${udt}`)
    } else {
      params.push(value)
      placeholders.push(`$${params.length}`)
    }
  }
  const quotedNames = names.map((name) => quoteIdent(name))
  await tx(
    `INSERT INTO crm_schema.${table} (${quotedNames.join(', ')}) VALUES (${placeholders.join(', ')})`,
    params,
  )
}
