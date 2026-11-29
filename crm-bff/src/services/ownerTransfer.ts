/**
 * Bulk leaver transfer + inheritOwnerFrom child cascade on parent Change Owner.
 *
 * SMB priority ahead of Teams / sharing: managers need to move a departing
 * user's book and keep master-detail children aligned with the parent owner.
 */
import { loadM2ORelations } from '../adapters/records/relations.js'
import type { RecordAccess } from '../adapters/records/types.js'
import { isSystemRecordAccess } from '../adapters/records/types.js'
import { query } from '../db/pool.js'
import { assertActiveOwnerId, canAssignOwnerOnCreate } from './ownerInheritance.js'
import {
  isAdminMe,
  listOwnerSecuredEntityApiNames,
  readRecordOwnerId,
  resolveEntityOwnerSecurity,
  ROW_OWNER_FIELD,
} from './rowLevelSecurity.js'

export type InheritOwnerChildLink = {
  entityApiName: string
  parentField: string
}

export type OwnerTransferEntityResult = {
  entityApiName: string
  updatedCount: number
  skippedCount: number
}

export type TransferOwnedRecordsResult = {
  fromOwnerId: string
  toOwnerId: string
  totalUpdated: number
  totalSkipped: number
  entities: OwnerTransferEntityResult[]
}

const MAX_CASCADE_DEPTH = 8
const DEFAULT_BATCH_LIMIT = 2000

/**
 * `backend_user_id` for an app user addressed by that id or by `app_users.id`.
 * Inactive users are allowed (leavers). Missing / unknown → null.
 */
export async function resolveOwnerIdAllowInactive(
  requestedOwnerId: string,
): Promise<string | null> {
  const id = requestedOwnerId.trim()
  if (!id) return null
  const rows = await query<{ actor_id: string | null }>(
    `SELECT TRIM(u.backend_user_id) AS actor_id
     FROM public.app_users u
     WHERE NULLIF(TRIM(u.backend_user_id), '') IS NOT NULL
       AND (
         TRIM(u.backend_user_id) = $1
         OR u.id::text = $1
       )
     ORDER BY CASE WHEN TRIM(u.backend_user_id) = $1 THEN 0 ELSE 1 END
     LIMIT 1`,
    [id],
  )
  const actor = typeof rows[0]?.actor_id === 'string' ? rows[0].actor_id.trim() : ''
  return actor || null
}

/** Child entities that copy owner from this parent via inheritOwnerFrom. */
export async function listInheritOwnerChildLinks(
  parentEntityApiName: string,
): Promise<InheritOwnerChildLink[]> {
  const parentKey = String(parentEntityApiName || '')
    .trim()
    .toLowerCase()
  if (!parentKey) return []

  const secured = await listOwnerSecuredEntityApiNames()
  const allApiNames = secured.length
    ? secured
    : Array.from(
        new Set(
          (
            await query<{ api_name: string }>(
              `SELECT api_name FROM public.entities WHERE deleted_at IS NULL`,
            )
          ).map((row) => String(row.api_name || '').trim()),
        ),
      ).filter(Boolean)

  const out: InheritOwnerChildLink[] = []
  for (const apiName of allApiNames) {
    const config = await resolveEntityOwnerSecurity(apiName)
    const parentField = config.inheritOwnerFrom
    if (!parentField) continue
    const rels = await loadM2ORelations(apiName)
    const rel = rels.find((entry) => entry.fieldApiName === parentField)
    const related = String(rel?.relatedEntityApiName || '')
      .trim()
      .toLowerCase()
    if (related !== parentKey) continue
    out.push({ entityApiName: apiName, parentField })
  }
  return out
}

/**
 * After a parent Change Owner, push the new owner_id onto inheritOwnerFrom
 * children (recursive). Trusted server policy — caller already authorized the
 * parent reassignment.
 */
export async function cascadeInheritedOwners(input: {
  parentEntityApiName: string
  parentRecordId: string
  newOwnerId: string
  actorUserId?: string | null
  visited?: Set<string>
  depth?: number
}): Promise<number> {
  const parentEntity = String(input.parentEntityApiName || '').trim()
  const parentId = String(input.parentRecordId || '').trim()
  const newOwnerId = String(input.newOwnerId || '').trim()
  if (!parentEntity || !parentId || !newOwnerId) return 0

  const depth = input.depth ?? 0
  if (depth >= MAX_CASCADE_DEPTH) return 0

  const visited = input.visited ?? new Set<string>()
  const visitKey = `${parentEntity}:${parentId}`
  if (visited.has(visitKey)) return 0
  visited.add(visitKey)

  const children = await listInheritOwnerChildLinks(parentEntity)
  if (!children.length) return 0

  const { findManyRecords, updateRecord } = await import(
    '../adapters/records/facade.js'
  )
  const { SYSTEM_RECORD_ACCESS } = await import('../adapters/records/types.js')

  let updated = 0
  for (const child of children) {
    const list = await findManyRecords(child.entityApiName, {
      filter: { [child.parentField]: { _eq: parentId } },
      fields: ['id', ROW_OWNER_FIELD],
      limit: DEFAULT_BATCH_LIMIT,
      access: SYSTEM_RECORD_ACCESS,
    })
    for (const row of list.nodes) {
      const id = String(row.id ?? '').trim()
      if (!id) continue
      if (readRecordOwnerId(row) === newOwnerId) continue
      await updateRecord(
        child.entityApiName,
        id,
        { owner_id: newOwnerId },
        null,
        {
          access: SYSTEM_RECORD_ACCESS,
          actorUserId: input.actorUserId ?? null,
          ownerCascadeVisited: visited,
        },
      )
      updated += 1
    }
  }
  return updated
}

/**
 * Reassign every owner-secured row from `fromOwnerId` → `toOwnerId`.
 * Admin only (or system). Destination must be an active user; source may be
 * inactive (leaver). Optional `entityApiNames` limits the scan.
 */
export async function transferOwnedRecords(input: {
  fromOwnerId: string
  toOwnerId: string
  entityApiNames?: string[] | null
  access: RecordAccess
  actorUserId?: string | null
  maxPerEntity?: number
}): Promise<TransferOwnedRecordsResult> {
  if (!isSystemRecordAccess(input.access) && !isAdminMe(input.access.me)) {
    throw new Error('Permission denied')
  }

  const fromOwnerId = await resolveOwnerIdAllowInactive(input.fromOwnerId)
  if (!fromOwnerId) throw new Error('Source owner not found')
  const toOwnerId = await assertActiveOwnerId(input.toOwnerId)
  if (fromOwnerId === toOwnerId) {
    return {
      fromOwnerId,
      toOwnerId,
      totalUpdated: 0,
      totalSkipped: 0,
      entities: [],
    }
  }

  const requested = (input.entityApiNames ?? [])
    .map((name) => String(name || '').trim())
    .filter(Boolean)
  const entities =
    requested.length > 0 ? requested : await listOwnerSecuredEntityApiNames()
  if (!entities.length) {
    return {
      fromOwnerId,
      toOwnerId,
      totalUpdated: 0,
      totalSkipped: 0,
      entities: [],
    }
  }

  // Parents (no inheritOwnerFrom) first so cascade covers children before the
  // per-entity scan; orphans still get updated when their entity is processed.
  const ranked: Array<{ apiName: string; inherit: boolean }> = []
  for (const apiName of entities) {
    const config = await resolveEntityOwnerSecurity(apiName)
    ranked.push({ apiName, inherit: Boolean(config.inheritOwnerFrom) })
  }
  ranked.sort((a, b) => Number(a.inherit) - Number(b.inherit))

  const { findManyRecords, updateRecord } = await import(
    '../adapters/records/facade.js'
  )
  const maxPerEntity = Math.min(
    Math.max(Math.floor(input.maxPerEntity ?? DEFAULT_BATCH_LIMIT), 1),
    10_000,
  )

  const entityResults: OwnerTransferEntityResult[] = []
  let totalUpdated = 0
  let totalSkipped = 0
  const cascadeVisited = new Set<string>()

  for (const { apiName } of ranked) {
    // Bulk transfer is admin-scoped; still require assign privilege per entity
    // so a compromised admin-less path cannot widen later.
    if (
      !isSystemRecordAccess(input.access) &&
      !(await canAssignOwnerOnCreate(input.access, apiName))
    ) {
      entityResults.push({
        entityApiName: apiName,
        updatedCount: 0,
        skippedCount: 0,
      })
      continue
    }

    const list = await findManyRecords(apiName, {
      filter: { [ROW_OWNER_FIELD]: { _eq: fromOwnerId } },
      fields: ['id', ROW_OWNER_FIELD],
      limit: maxPerEntity,
      access: input.access,
    })

    let updatedCount = 0
    let skippedCount = 0
    for (const row of list.nodes) {
      const id = String(row.id ?? '').trim()
      if (!id) {
        skippedCount += 1
        continue
      }
      if (readRecordOwnerId(row) === toOwnerId) {
        skippedCount += 1
        continue
      }
      await updateRecord(
        apiName,
        id,
        { owner_id: toOwnerId },
        null,
        {
          access: input.access,
          actorUserId: input.actorUserId ?? null,
          ownerCascadeVisited: cascadeVisited,
        },
      )
      updatedCount += 1
    }
    totalUpdated += updatedCount
    totalSkipped += skippedCount
    entityResults.push({
      entityApiName: apiName,
      updatedCount,
      skippedCount,
    })
  }

  return {
    fromOwnerId,
    toOwnerId,
    totalUpdated,
    totalSkipped,
    entities: entityResults,
  }
}
