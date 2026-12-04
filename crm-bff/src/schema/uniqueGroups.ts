/**
 * Registry unique groups → crm_schema UNIQUE indexes (Directus-style avoid-duplicates).
 */
import { query } from '../db/pool.js'
import {
  CRM_SCHEMA,
  crmQualifiedTable,
  quoteIdent,
  resolveCrmStorageConfig,
  shouldPromoteField,
} from './crmStorage.js'

export interface EntityUniqueGroup {
  /** Stable index suffix / label (snake_case preferred). */
  name: string
  /** Field api_names that must be unique together. */
  fields: string[]
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function sanitizeIndexPart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 40)
}

/** Parse uniqueGroups array from entities.backend_config. */
export function parseUniqueGroupsFromConfig(backendConfig: unknown): EntityUniqueGroup[] {
  const config = asObject(backendConfig)
  const raw = config.uniqueGroups
  if (!Array.isArray(raw)) return []
  const out: EntityUniqueGroup[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    const fields = Array.isArray(row.fields)
      ? row.fields.map(String).map((f) => f.trim()).filter(Boolean)
      : []
    // Composite groups only — single-field uniqueness lives on fields.is_unique.
    if (fields.length < 2) continue
    const nameRaw =
      typeof row.name === 'string' && row.name.trim()
        ? row.name.trim()
        : fields.join('_')
    const name = sanitizeIndexPart(nameRaw) || 'group'
    const key = `${name}:${fields.join(',')}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ name, fields })
  }
  return out
}

/** Collect 1-field uniqueGroups from raw backend_config (pre-normalization leftovers). */
export function parseSingleFieldUniqueGroupsFromConfig(
  backendConfig: unknown,
): EntityUniqueGroup[] {
  const config = asObject(backendConfig)
  const raw = config.uniqueGroups
  if (!Array.isArray(raw)) return []
  const out: EntityUniqueGroup[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    const fields = Array.isArray(row.fields)
      ? row.fields.map(String).map((f) => f.trim()).filter(Boolean)
      : []
    if (fields.length !== 1) continue
    const field = fields[0]!
    if (seen.has(field)) continue
    seen.add(field)
    out.push({
      name:
        typeof row.name === 'string' && row.name.trim()
          ? sanitizeIndexPart(row.name.trim()) || `field_${sanitizeIndexPart(field)}`
          : `field_${sanitizeIndexPart(field)}`,
      fields: [field],
    })
  }
  return out
}

/**
 * Effective unique groups for an entity: backend_config.uniqueGroups
 * plus one synthetic group per fields.is_unique = true.
 */
export async function loadEntityUniqueGroups(
  entityApiName: string,
): Promise<EntityUniqueGroup[]> {
  const entities = await query<{ backend_config: unknown }>(
    `SELECT backend_config
     FROM public.entities
     WHERE api_name = $1 AND deleted_at IS NULL
     LIMIT 1`,
    [entityApiName],
  )
  const fromConfig = parseUniqueGroupsFromConfig(entities[0]?.backend_config)

  const uniqueFields = await query<{ api_name: string }>(
    `SELECT f.api_name
     FROM public.fields f
     JOIN public.entities e ON e.id = f.entity_id
     WHERE e.api_name = $1
       AND e.deleted_at IS NULL
       AND f.is_unique = true
     ORDER BY f.sort, f.api_name`,
    [entityApiName],
  )

  const out = [...fromConfig]
  const covered = new Set(
    fromConfig
      .filter((g) => g.fields.length === 1)
      .map((g) => g.fields[0]!),
  )
  for (const row of uniqueFields) {
    if (covered.has(row.api_name)) continue
    if (!shouldPromoteField(row.api_name, 'STRING') && row.api_name !== 'id') {
      // still allow known envelope skips except we never unique on id/status via is_unique typically
    }
    out.push({
      name: `field_${sanitizeIndexPart(row.api_name)}`,
      fields: [row.api_name],
    })
    covered.add(row.api_name)
  }
  return out
}

export function uniqueIndexName(entityApiName: string, group: EntityUniqueGroup): string {
  return `uq_${sanitizeIndexPart(entityApiName)}_${sanitizeIndexPart(group.name)}`
}

/** Column list for a unique index, including a leading location_id when location-scoped. */
export function uniqueIndexColumns(
  group: EntityUniqueGroup,
  includeLocationId?: boolean,
): string[] {
  const cols = group.fields.filter((field) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(field))
  if (includeLocationId && !cols.includes('location_id')) return ['location_id', ...cols]
  return cols
}

/**
 * Optional unique fields (e.g. booking_idempotency_key) must allow many NULLs.
 * With location-led `NULLS NOT DISTINCT`, bare `(location_id, key)` treats every
 * `(location, NULL)` as one key — UI rows without an idempotency key then block
 * index create / inserts. Partial `field IS NOT NULL` keeps uniqueness only when set.
 */
export function uniqueValueNotNullPredicates(group: EntityUniqueGroup): string[] {
  return group.fields
    .filter(
      (field) =>
        field !== 'location_id' && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(field),
    )
    .map((field) => `${quoteIdent(field)} IS NOT NULL`)
}

/** True when an existing indexdef is missing per-field IS NOT NULL predicates. */
export function uniqueIndexMissingNullPredicates(
  indexDef: string | null | undefined,
  group: EntityUniqueGroup,
): boolean {
  if (!indexDef) return true
  const def = indexDef.toLowerCase()
  for (const field of group.fields) {
    if (field === 'location_id') continue
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(field)) continue
    const bare = field.toLowerCase()
    if (
      !def.includes(`${bare} is not null`) &&
      !def.includes(`"${bare}" is not null`)
    ) {
      return true
    }
  }
  return false
}

/** Build CREATE UNIQUE INDEX SQL for a typed CRM table (partial: non-archived). */
export function buildUniqueIndexSql(
  entityApiName: string,
  group: EntityUniqueGroup,
  schema: string = CRM_SCHEMA,
  table: string = entityApiName,
  options?: {
    archive?: 'deleted' | 'status' | 'none'
    /** When true, lead unique key with location_id (per-location uniqueness). */
    includeLocationId?: boolean
    /** @deprecated Use includeLocationId */
    includeRegionId?: boolean
  },
): string | null {
  const includeLocationId = Boolean(
    options?.includeLocationId ?? options?.includeRegionId,
  )
  const withLocation = uniqueIndexColumns(group, includeLocationId)
  if (!withLocation.length) return null
  const relation = crmQualifiedTable({ schema, table }, entityApiName)
  const idx = quoteIdent(uniqueIndexName(entityApiName, group))
  const colSql = withLocation.map((c) => quoteIdent(c)).join(', ')
  // NULLS NOT DISTINCT so (NULL location_id, value) still collides — otherwise
  // leading location_id would weaken uniqueness for legacy/system null locations.
  const nullsClause = includeLocationId ? ' NULLS NOT DISTINCT' : ''
  const archive = options?.archive ?? 'deleted'
  const predicates: string[] = []
  if (archive === 'deleted') predicates.push('is_deleted IS NOT TRUE')
  else if (archive === 'status') {
    predicates.push(`status IS DISTINCT FROM 'archived'`)
  }
  predicates.push(...uniqueValueNotNullPredicates(group))
  const whereSql = predicates.length
    ? `\n    WHERE ${predicates.join(' AND ')}`
    : ''
  return `CREATE UNIQUE INDEX IF NOT EXISTS ${idx}
    ON ${relation} (${colSql})${nullsClause}${whereSql}`
}

function parsePgTextArray(value: string[] | string | null): string[] {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string' || value === '{}' || value === '') return []
  const body = value.startsWith('{') ? value.slice(1, -1) : value
  if (!body) return []
  return body.split(',').map((part) => part.replace(/^"|"$/g, ''))
}

async function listExistingUniqueIndexColumns(
  schema: string,
  table: string,
): Promise<Map<string, string[]>> {
  const rows = await query<{ indexname: string; cols: string[] | null }>(
    `SELECT i.relname AS indexname,
            array_agg(a.attname ORDER BY k.ord) AS cols
     FROM pg_index x
     JOIN pg_class i ON i.oid = x.indexrelid
     JOIN pg_class t ON t.oid = x.indrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     JOIN LATERAL unnest(x.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
     JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
     WHERE n.nspname = $1
       AND t.relname = $2
       AND i.relname LIKE 'uq_%'
       AND k.attnum > 0
     GROUP BY i.relname`,
    [schema, table],
  )
  return new Map(
    rows.map((row) => [row.indexname, parsePgTextArray(row.cols)]),
  )
}

async function listExistingUniqueIndexDefs(
  schema: string,
  table: string,
): Promise<Map<string, string>> {
  const rows = await query<{ indexname: string; indexdef: string }>(
    `SELECT indexname, indexdef
     FROM pg_indexes
     WHERE schemaname = $1
       AND tablename = $2
       AND indexname LIKE 'uq_%'`,
    [schema, table],
  )
  return new Map(rows.map((row) => [row.indexname, row.indexdef]))
}

export async function listExistingUniqueIndexNames(
  entityApiName: string,
  schema: string = CRM_SCHEMA,
): Promise<string[]> {
  const rows = await query<{ indexname: string }>(
    `SELECT indexname
     FROM pg_indexes
     WHERE schemaname = $1
       AND tablename = $2
       AND indexname LIKE $3`,
    [schema, entityApiName, `uq_${sanitizeIndexPart(entityApiName)}_%`],
  )
  return rows.map((r) => r.indexname)
}

export interface UniqueIndexAction {
  type: 'CREATE_UNIQUE_INDEX' | 'DROP_UNIQUE_INDEX'
  entityApiName: string
  indexName: string
  sql: string
  group?: EntityUniqueGroup
}

/** Plan create/drop unique indexes to match registry unique groups. */
export async function planUniqueIndexActions(
  entityApiName: string,
): Promise<UniqueIndexAction[]> {
  const entityRows = await query<{ backend_config: unknown }>(
    `SELECT backend_config
     FROM public.entities
     WHERE api_name = $1 AND deleted_at IS NULL
     LIMIT 1`,
    [entityApiName],
  )
  if (!entityRows[0]) return []
  const storage = resolveCrmStorageConfig(entityRows[0].backend_config, entityApiName)
  if (storage.storage !== 'typed') return []

  const schema = storage.schema || CRM_SCHEMA
  const table = storage.table || entityApiName
  const groups = await loadEntityUniqueGroups(entityApiName)
  const archiveRows = await query<{ api_name: string }>(
    `SELECT f.api_name
     FROM public.fields f
     JOIN public.entities e ON e.id = f.entity_id
     WHERE e.api_name = $1
       AND e.deleted_at IS NULL
       AND f.api_name = ANY($2::text[])`,
    [entityApiName, ['is_deleted', 'status']],
  )
  const archiveNames = new Set(archiveRows.map((row) => row.api_name))
  const archive = archiveNames.has('is_deleted')
    ? 'deleted'
    : archiveNames.has('status')
      ? 'status'
      : 'none'
  const locationRows = await query<{ api_name: string }>(
    `SELECT f.api_name
     FROM public.fields f
     JOIN public.entities e ON e.id = f.entity_id
     WHERE e.api_name = $1
       AND e.deleted_at IS NULL
       AND f.api_name = 'location_id'
     LIMIT 1`,
    [entityApiName],
  )
  const includeLocationId = Boolean(locationRows[0])
  const desired = new Map<string, { group: EntityUniqueGroup; sql: string }>()
  for (const group of groups) {
    const sql = buildUniqueIndexSql(entityApiName, group, schema, table, {
      archive,
      includeLocationId,
    })
    if (!sql) continue
    desired.set(uniqueIndexName(entityApiName, group), { group, sql })
  }

  const existing = await listExistingUniqueIndexNames(entityApiName, schema)
  const existingColumns = await listExistingUniqueIndexColumns(schema, table)
  const existingDefs = await listExistingUniqueIndexDefs(schema, table)
  const actions: UniqueIndexAction[] = []

  for (const indexName of existing) {
    if (desired.has(indexName)) continue
    actions.push({
      type: 'DROP_UNIQUE_INDEX',
      entityApiName,
      indexName,
      sql: `DROP INDEX IF EXISTS ${quoteIdent(schema)}.${quoteIdent(indexName)}`,
    })
  }

  for (const [indexName, { group, sql }] of desired) {
    const wanted = uniqueIndexColumns(group, includeLocationId).join(',')
    const current = existingColumns.get(indexName)
    const columnsMatch = Boolean(current && current.join(',') === wanted)
    const whereOk = !uniqueIndexMissingNullPredicates(
      existingDefs.get(indexName),
      group,
    )
    if (columnsMatch && whereOk) continue
    if (current) {
      actions.push({
        type: 'DROP_UNIQUE_INDEX',
        entityApiName,
        indexName,
        sql: `DROP INDEX IF EXISTS ${quoteIdent(schema)}.${quoteIdent(indexName)}`,
      })
    }
    actions.push({
      type: 'CREATE_UNIQUE_INDEX',
      entityApiName,
      indexName,
      sql,
      group,
    })
  }

  return actions
}

export async function applyUniqueIndexActions(
  actions: UniqueIndexAction[],
): Promise<void> {
  for (const action of actions) {
    await query(action.sql)
  }
}

/**
 * Promote leftover 1-field uniqueGroups onto fields.is_unique, then persist
 * only composite groups (2+ fields) into backend_config.uniqueGroups.
 */
export async function saveEntityUniqueGroups(
  entityApiName: string,
  groups: EntityUniqueGroup[],
): Promise<EntityUniqueGroup[]> {
  const prepared = groups.map((g) => ({
    name: sanitizeIndexPart(g.name || g.fields.join('_')) || 'group',
    fields: g.fields.map((f) => f.trim()).filter(Boolean),
  }))

  for (const group of prepared.filter((g) => g.fields.length === 1)) {
    await setFieldIsUnique(entityApiName, group.fields[0]!, true)
  }

  const normalized = prepared.filter((g) => g.fields.length >= 2)

  const patch = JSON.stringify({ uniqueGroups: normalized })
  await query(
    `UPDATE public.entities
     SET backend_config = COALESCE(backend_config, '{}'::jsonb) || $2::jsonb,
         updated_at = now()
     WHERE api_name = $1 AND deleted_at IS NULL`,
    [entityApiName, patch],
  )
  return normalized
}

/**
 * Strip duplicated 1-field uniqueGroups from every entity config, promoting
 * those fields to fields.is_unique. Returns number of entities updated.
 */
export async function cleanupSingleFieldUniqueGroupsEverywhere(): Promise<number> {
  const entities = await query<{ api_name: string; backend_config: unknown }>(
    `SELECT api_name, backend_config
     FROM public.entities
     WHERE deleted_at IS NULL
       AND backend_config ? 'uniqueGroups'`,
  )
  let updated = 0
  for (const row of entities) {
    const singles = parseSingleFieldUniqueGroupsFromConfig(row.backend_config)
    const composites = parseUniqueGroupsFromConfig(row.backend_config)
    if (!singles.length) continue
    for (const group of singles) {
      await setFieldIsUnique(row.api_name, group.fields[0]!, true)
    }
    await saveEntityUniqueGroups(row.api_name, composites)
    const actions = await planUniqueIndexActions(row.api_name)
    await applyUniqueIndexActions(actions)
    updated += 1
  }
  return updated
}

export async function setFieldIsUnique(
  entityApiName: string,
  fieldApiName: string,
  isUnique: boolean,
): Promise<boolean> {
  const rows = await query<{ api_name: string }>(
    `UPDATE public.fields f
     SET is_unique = $3,
         updated_at = now()
     FROM public.entities e
     WHERE f.entity_id = e.id
       AND e.api_name = $1
       AND e.deleted_at IS NULL
       AND f.api_name = $2
     RETURNING f.api_name`,
    [entityApiName, fieldApiName, isUnique],
  )
  return rows.length > 0
}

/** Map Postgres unique_violation (23505) to a readable message. */
/**
 * Human-facing unique violation. Do **not** echo Postgres `detail` — it includes
 * the conflicting field value and would leak restricted/confidential columns.
 */
export function formatUniqueViolationError(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null
  const pg = err as { code?: string; constraint?: string }
  if (pg.code !== '23505') return null
  const constraint = pg.constraint ? ` (${pg.constraint})` : ''
  return `Unique constraint violated${constraint}`
}
