import { isFilesAssetCollection } from '../../files/fileNames.js'
import {
  FORM_ROLES_ENTITY,
  isFormRolesEntity,
  isRolesAssetCollection,
} from '../../roles/roleNames.js'
import { isUsersAssetCollection } from '../../users/userNames.js'
import { isLocationsAssetCollection } from '../../locations/locationNames.js'
import { listRoles } from '../../services/rolesService.js'
import {
  createAppLocation,
  listLocationAssets,
  locationInputFromRecordData,
  updateAppLocation,
} from '../../services/locationAdminService.js'
import { listUsers, updateUserProfile } from '../usersAdapter.js'
import { findFile, findFiles, listFiles, listRecordFiles } from '../filesAdapter.js'
import { assertMeEntityPermission } from '../../services/rolePermissions.js'
import type {
  FacadeListParams,
  RecordAccess,
  RecordsListParams,
  RecordsListResult,
} from './types.js'
import { isSystemRecordAccess, SYSTEM_RECORD_ACCESS } from './types.js'
import { ROLE_PREVIEW_NO_USER_ID } from '../../auth/rolePreview.js'
import { resolveRecordsStore } from './registry.js'
import { resolveCanonicalEntityApiName } from './entityName.js'
import {
  fkIdFromValue,
  loadM2ARelations,
  loadM2ORelations,
  loadO2MRelations,
  loadReverseM2OChildren,
  readRecordField,
  splitRelationFields,
  writeRecordField,
} from './relations.js'
import {
  applyM2ANestedWrites,
  peelM2AAliasFields,
} from './m2aNestedWrite.js'
import {
  applyO2MNestedWrites,
  peelO2MAliasFields,
} from './o2mNestedWrite.js'
import { applyFormulasOnWrite, stripRollupWrites } from '../../computed/applyFormulas.js'
import { sanitizeHtmlFieldWrites } from '../../computed/sanitizeHtmlFields.js'
import { assertStringFieldLengths } from '../../computed/assertStringFieldLengths.js'
import { assertAppointmentTimeOrder } from '../../computed/assertAppointmentTimeOrder.js'
import { assertListOffsetAllowed } from '../../rest/listQueryPolicy.js'
import {
  applyAutoNumbersOnCreate,
  loadAutoNumberFields,
  stripAutoNumberWrites,
} from '../../computed/applyAutoNumber.js'
import { applyFieldDefaultsOnCreate } from '../../computed/applyFieldDefaults.js'
import {
  attachLiveRollupsOnRead,
  recomputeRollupsForChildChange,
} from '../../computed/applyRollups.js'
import { isLiveRollup, loadRollupFields } from '../../computed/fieldMeta.js'
import {
  AUTOMATION_TOASTS_KEY,
  applyRecordAutomations,
  attachAutomationToasts,
  type AutomationToast,
} from '../../computed/applyRecordAutomations.js'
import { scheduleAutomationFlows } from '../../computed/dispatchAutomationFlows.js'
import {
  enforceCascadeRestore,
  enforceSoftDeleteConstraints,
} from './softDeleteConstraints.js'
import { loadPromotedFields } from '../../schema/crmStorage.js'
import {
  assertFieldsEditable,
  assertPayloadWritable,
  assertReadableQuery,
  filterReadableFieldPaths,
  redactRecord,
  redactRecords,
  resolveFieldAccess,
} from '../../services/fieldSecurity.js'
import {
  applyOwnerFilterIfNeeded,
  assertOwnerAccessIfNeeded,
  entityHasLocationField,
  ownerAccessCheckFields,
  readRecordOwnerId,
  readRecordLocationId,
  ROW_LOCATION_FIELD,
} from '../../services/rowLevelSecurity.js'
import { resolveLocationScope } from '../../auth/locationContext.js'
import {
  assertInheritOwnerParentImmutable,
  resolveEffectiveCreateOwnerId,
  resolveOwnerReassignment,
} from '../../services/ownerInheritance.js'
import type { MeUser } from '../usersAdapter.js'

export { clearRecordsBackendCache, resolveRecordsBackend, resolveRecordsStore } from './registry.js'
export type { RecordsBackend } from './registry.js'
export type {
  FacadeListParams,
  RecordAccess,
  RecordsListParams,
  RecordsListResult,
  RecordsStore,
} from './types.js'
export { isSystemRecordAccess, SYSTEM_RECORD_ACCESS } from './types.js'
export { clearRecordRelationsCache } from './relations.js'

export type RecordWriteOptions = {
  /** Authenticated actor (`backend_user_id`) for Created By / Last Modified By. */
  actorUserId?: string | null
  /**
   * Required. Pass `{ me }` for user writes or `SYSTEM_RECORD_ACCESS` for
   * trusted server jobs. Omitting access is a type error.
   */
  access: RecordAccess
  /**
   * Shared visit set for inheritOwnerFrom owner cascade (parent Change Owner /
   * bulk leaver transfer). Prevents cycles across recursive child updates.
   */
  ownerCascadeVisited?: Set<string>
}

/** Caller-sent payload (before server hooks) plus nested junction links it implies. */
async function assertWriteAllowed(
  access: RecordAccess,
  apiName: string,
  data: Record<string, unknown>,
): Promise<void> {
  if (isSystemRecordAccess(access)) return
  const me = access.me
  if (!me) {
    throw new Error(
      'Record write requires authenticated `{ me }` or SYSTEM_RECORD_ACCESS',
    )
  }
  assertPayloadWritable(data, await resolveFieldAccess(me, apiName))
  const [m2a, o2m] = await Promise.all([
    loadM2ARelations(apiName),
    loadO2MRelations(apiName),
  ])
  for (const rel of m2a) {
    if (!(rel.fieldApiName in data)) continue
    await assertFieldsEditable(me, rel.junctionEntityApiName, [
      rel.parentFkField,
      rel.collectionField,
      rel.itemField,
      rel.sortField,
    ])
  }
  for (const rel of o2m) {
    if (!(rel.fieldApiName in data)) continue
    await assertFieldsEditable(me, rel.junctionEntityApiName, [
      rel.parentFkField,
      rel.junctionField,
      rel.sortField,
    ])
  }
}

/** True when `access.me` may read `entity` (SYSTEM_RECORD_ACCESS skips the check). */
async function canReadWithAccess(
  access: RecordAccess,
  entity: string,
): Promise<boolean> {
  if (isSystemRecordAccess(access)) return true
  const me = access.me
  if (me === null || me === undefined) return false
  try {
    await assertMeEntityPermission(me, entity, 'read')
    return true
  } catch {
    return false
  }
}

function withAccess(
  params: Omit<RecordsListParams, 'access'>,
  access: RecordAccess,
): FacadeListParams {
  return { ...params, access }
}

function stripClientAuditUserFields(
  data: Record<string, unknown>,
): Record<string, unknown> {
  if (
    !('user_created' in data) &&
    !('user_updated' in data) &&
    !('date_created' in data) &&
    !('date_updated' in data) &&
    !('owner_id' in data)
  ) {
    return data
  }
  const next: Record<string, unknown> = { ...data }
  delete next.user_created
  delete next.user_updated
  delete next.date_created
  delete next.date_updated
  delete next.owner_id
  return next
}

/**
 * Strip client region_id unless the caller has access_all_locations
 * (scoped users never move records across regions via update).
 */
async function stripClientRegionField(
  entityApiName: string,
  data: Record<string, unknown>,
  me: MeUser | null | undefined,
): Promise<Record<string, unknown>> {
  if (!(ROW_LOCATION_FIELD in data)) return data
  if (!(await entityHasLocationField(entityApiName))) return data
  if (me?.accessAllLocations === true) return data
  const next = { ...data }
  delete next[ROW_LOCATION_FIELD]
  return next
}

/** Stamp / validate region_id on create for region-scoped entities. */
async function resolveCreateRegionId(
  entityApiName: string,
  me: MeUser | null | undefined,
  data: Record<string, unknown>,
): Promise<string | null> {
  if (!(await entityHasLocationField(entityApiName))) return null
  const scope = await resolveLocationScope(me)
  if (scope.mode === 'scoped' && scope.locationId) return scope.locationId
  if (scope.mode === 'all') {
    const fromClient = readRecordLocationId(data)
    if (!fromClient) {
      throw new Error(
        `Permission denied: create on ${entityApiName} (region_id required)`,
      )
    }
    return fromClient
  }
  throw new Error(`Permission denied: create on ${entityApiName}`)
}

/**
 * Effective user for **owner_id** under View-as-role (`me.id` = sample user).
 * Fall back to `actorUserId` (real session / audit actor).
 */
function recordOwnerStampId(
  options: RecordWriteOptions,
): string | null | undefined {
  const meIdRaw =
    !isSystemRecordAccess(options.access) &&
    typeof options.access.me?.id === 'string'
      ? options.access.me.id.trim()
      : ''
  if (meIdRaw && meIdRaw !== ROLE_PREVIEW_NO_USER_ID) return meIdRaw
  return options?.actorUserId
}

/**
 * Created By / Last Modified By — real session actor (`actorUserId` /
 * `auditActorId`), so System fields match the Activity log under View-as-role.
 */
function recordAuditStampId(
  options: RecordWriteOptions,
): string | null | undefined {
  const fromOptions =
    typeof options.actorUserId === 'string' ? options.actorUserId.trim() : ''
  if (fromOptions) return fromOptions
  if (!isSystemRecordAccess(options.access)) {
    const audit =
      typeof options.access.me?.auditActorId === 'string'
        ? options.access.me.auditActorId.trim()
        : ''
    if (audit) return audit
  }
  return recordOwnerStampId(options)
}

/**
 * Stamp audit users + dates + owner (server-owned; clients cannot set these).
 * `actorUserId` must be `me.id` / `backend_user_id`.
 * On create: `user_created` = actor (audit), `owner_id` = owner (sharing;
 * may differ when inheritOwnerFrom copies the parent owner).
 */
async function stampAuditUsers(
  entityApiName: string,
  data: Record<string, unknown>,
  mode: 'create' | 'update',
  actorUserId?: string | null,
  ownerUserId?: string | null,
  locationId?: string | null,
): Promise<Record<string, unknown>> {
  const actor =
    typeof actorUserId === 'string' && actorUserId.trim()
      ? actorUserId.trim()
      : ''
  const owner =
    typeof ownerUserId === 'string' && ownerUserId.trim()
      ? ownerUserId.trim()
      : actor
  const region =
    typeof locationId === 'string' && locationId.trim() ? locationId.trim() : ''
  const nowIso = new Date().toISOString()
  const promoted = await loadPromotedFields(entityApiName)
  const names = new Set(promoted.map((field) => field.apiName))
  const next: Record<string, unknown> = { ...data }

  // Keep JSONB date_* mirrors in sync with envelope created_at / updated_at.
  if (mode === 'create') {
    next.date_created = nowIso
    next.date_updated = nowIso
  } else {
    next.date_updated = nowIso
  }

  if (!actor && !owner && !region) return next

  if (mode === 'create') {
    if (names.has('user_created') && actor) next.user_created = actor
    if (names.has('owner_id') && owner) next.owner_id = owner
    if (names.has(ROW_LOCATION_FIELD) && region) next[ROW_LOCATION_FIELD] = region
    if (names.has('user_updated') && actor) next.user_updated = actor
  } else if (names.has('user_updated') && actor) {
    next.user_updated = actor
  }
  return next
}

/**
 * Expand single-level (and, via recursion, deeper) M2O relations for records.
 */
async function expandM2O(
  entity: string,
  nodes: Record<string, unknown>[],
  access: RecordAccess,
  fields?: string[] | null,
): Promise<Record<string, unknown>[]> {
  if (!nodes.length || !fields?.length) return nodes
  if (!fields.some((field) => field.includes('.'))) return nodes

  const rels = await loadM2ORelations(entity)
  if (!rels.length) return nodes

  const m2oFields = new Set(rels.map((rel) => rel.fieldApiName))
  const { relations } = splitRelationFields(fields, m2oFields)
  if (!relations.size) return nodes

  for (const [field, subFields] of relations) {
    const rel = rels.find((entry) => entry.fieldApiName === field)
    if (!rel) continue
    if (!(await canReadWithAccess(access, rel.relatedEntityApiName))) continue

    const idSet = new Set<string>()
    for (const node of nodes) {
      const fk = fkIdFromValue(readRecordField(node, field))
      if (fk) idSet.add(fk)
    }
    // No readable FKs on this page — leave existing values alone.
    // Writing null here wiped self-FK trees (e.g. item_group.parent) when
    // nested fields like parent.id were requested but scalars lived only on
    // promoted columns / were missing from the projected row.
    if (!idSet.size) {
      continue
    }

    const ids = [...idSet]
    const relFields = subFields.length
      ? Array.from(new Set(['id', ...subFields]))
      : null
    const related = await findManyRecords(
      rel.relatedEntityApiName,
      withAccess(
        {
          filter: { id: { _in: ids } },
          fields: relFields,
          limit: ids.length,
          includeDeleted: true,
        },
        access,
      ),
    )

    const byId = new Map<string, Record<string, unknown>>()
    for (const relatedNode of related.nodes) {
      const rid = fkIdFromValue(relatedNode.id)
      if (rid) byId.set(rid, relatedNode)
    }

    for (const node of nodes) {
      const fk = fkIdFromValue(readRecordField(node, field))
      if (!fk) {
        writeRecordField(node, field, null)
        continue
      }
      // Keep scalar FK when related row is missing so callers can still resolve
      // (common for file assets not yet registered in public.files).
      writeRecordField(node, field, byId.get(fk) ?? fk)
    }
  }

  return nodes
}

function collectItemSubFields(subFields: string[], itemField: string): string[] | null {
  // Bare alias (`blocks`) → full polymorphic hydrate (null fields), matching O2M bare expand.
  if (!subFields.length) return null

  const nested: string[] = []
  let wantsAll = false
  for (const sub of subFields) {
    if (sub === itemField || sub === `${itemField}.*`) {
      wantsAll = true
      continue
    }
    if (sub.startsWith(`${itemField}.`)) {
      const rest = sub.slice(itemField.length + 1)
      if (rest === '*') {
        wantsAll = true
      } else if (rest) {
        nested.push(rest)
      }
    }
  }
  if (wantsAll) return null
  // Junction-only subfields (e.g. `blocks.id`) keep a shallow item id.
  if (!nested.length) return ['id']
  return Array.from(new Set(['id', ...nested]))
}

async function hydratePolymorphicItems(
  rows: Record<string, unknown>[],
  collectionField: string,
  itemField: string,
  itemFields: string[] | null,
  access: RecordAccess,
): Promise<Record<string, unknown>[]> {
  const byCollection = new Map<string, Set<string>>()
  for (const row of rows) {
    const collection =
      typeof row[collectionField] === 'string' ? String(row[collectionField]).trim() : ''
    const itemId = fkIdFromValue(row[itemField])
    if (!collection || !itemId) continue
    const bucket = byCollection.get(collection) ?? new Set<string>()
    bucket.add(itemId)
    byCollection.set(collection, bucket)
  }

  const loaded = new Map<string, Record<string, unknown>>()
  for (const [collection, ids] of byCollection) {
    if (!(await canReadWithAccess(access, collection))) continue
    const related = await findManyRecords(
      collection,
      withAccess(
        {
          filter: { id: { _in: [...ids] } },
          fields: itemFields,
          limit: ids.size,
          includeDeleted: true,
        },
        access,
      ),
    )
    for (const node of related.nodes) {
      const id = fkIdFromValue(node.id)
      if (!id) continue
      loaded.set(`${collection}:${id}`, node)
    }
  }

  return rows.map((row) => {
    const collection =
      typeof row[collectionField] === 'string' ? String(row[collectionField]).trim() : ''
    const itemId = fkIdFromValue(row[itemField])
    if (!collection || !itemId) return row
    const item = loaded.get(`${collection}:${itemId}`)
    return {
      ...row,
      [itemField]: item ?? itemId,
    }
  })
}

/**
 * Expand M2A alias fields (junction rows + polymorphic item hydrate).
 * Requested via bare field (`blocks`) or nested (`blocks.item.*`).
 */
async function expandM2A(
  entity: string,
  nodes: Record<string, unknown>[],
  access: RecordAccess,
  fields?: string[] | null,
): Promise<Record<string, unknown>[]> {
  if (!nodes.length || !fields?.length) return nodes

  const rels = await loadM2ARelations(entity)
  if (!rels.length) return nodes

  const m2aFields = new Set(rels.map((rel) => rel.fieldApiName))
  const wantsM2A = fields.some((field) => {
    if (m2aFields.has(field)) return true
    const dot = field.indexOf('.')
    return dot > 0 && m2aFields.has(field.slice(0, dot))
  })
  if (!wantsM2A) return nodes

  const { relations } = splitRelationFields(fields, m2aFields)
  if (!relations.size) return nodes

  for (const [field, subFields] of relations) {
    const rel = rels.find((entry) => entry.fieldApiName === field)
    if (!rel) continue
    if (!(await canReadWithAccess(access, rel.junctionEntityApiName))) {
      for (const node of nodes) node[field] = []
      continue
    }

    const parentIds = nodes
      .map((node) => fkIdFromValue(node.id))
      .filter((id): id is string => Boolean(id))
    if (!parentIds.length) {
      for (const node of nodes) node[field] = []
      continue
    }

    const junctionFields = Array.from(
      new Set([
        'id',
        rel.parentFkField,
        rel.collectionField,
        rel.itemField,
        ...(rel.sortField ? [rel.sortField] : []),
        'hide_block',
      ]),
    )

    const junction = await findManyRecords(
      rel.junctionEntityApiName,
      withAccess(
        {
          filter: { [rel.parentFkField]: { _in: parentIds } },
          fields: junctionFields,
          sort: rel.sortField ? [rel.sortField] : ['id'],
          limit: -1,
          includeDeleted: false,
        },
        access,
      ),
    )

    const itemFields = collectItemSubFields(subFields, rel.itemField)
    const hydrated = await hydratePolymorphicItems(
      junction.nodes,
      rel.collectionField,
      rel.itemField,
      itemFields,
      access,
    )

    const byParent = new Map<string, Record<string, unknown>[]>()
    for (const row of hydrated) {
      const parentId = fkIdFromValue(row[rel.parentFkField])
      if (!parentId) continue
      const list = byParent.get(parentId) ?? []
      list.push(row)
      byParent.set(parentId, list)
    }

    for (const node of nodes) {
      const parentId = fkIdFromValue(node.id)
      node[field] = parentId ? (byParent.get(parentId) ?? []) : []
    }
  }

  return nodes
}

/**
 * Expand O2M / files alias fields (junction rows + nested M2O on junction FKs).
 * Requested via bare field (`attachments`) or nested (`attachments.file_id.*`).
 */
async function expandO2M(
  entity: string,
  nodes: Record<string, unknown>[],
  access: RecordAccess,
  fields?: string[] | null,
): Promise<Record<string, unknown>[]> {
  // Do not expand on null fields — "expand all aliases" recurses through
  // junction → related → alias and hangs list/detail reads.
  if (!nodes.length || !fields?.length) return nodes

  const rels = await loadO2MRelations(entity)
  if (!rels.length) return nodes

  const o2mFields = new Set(rels.map((rel) => rel.fieldApiName))
  const wantsO2M = fields.some((field) => {
    if (o2mFields.has(field)) return true
    const dot = field.indexOf('.')
    return dot > 0 && o2mFields.has(field.slice(0, dot))
  })
  if (!wantsO2M) return nodes

  const { relations } = splitRelationFields(fields, o2mFields)
  if (!relations.size) return nodes

  for (const [field, subFields] of relations) {
    const rel = rels.find((entry) => entry.fieldApiName === field)
    if (!rel) continue
    if (!(await canReadWithAccess(access, rel.junctionEntityApiName))) {
      for (const node of nodes) node[field] = []
      continue
    }

    const parentIds = nodes
      .map((node) => fkIdFromValue(node.id))
      .filter((id): id is string => Boolean(id))
    if (!parentIds.length) {
      for (const node of nodes) node[field] = []
      continue
    }

    const junctionFields = new Set<string>(['id', rel.parentFkField])
    if (rel.junctionField) junctionFields.add(rel.junctionField)
    if (rel.sortField) junctionFields.add(rel.sortField)

    if (!subFields.length) {
      if (rel.junctionField) junctionFields.add(`${rel.junctionField}.*`)
    } else {
      for (const sub of subFields) {
        if (!sub || sub === '*') {
          if (rel.junctionField) junctionFields.add(`${rel.junctionField}.*`)
          continue
        }
        junctionFields.add(sub)
        const base = sub.split('.')[0]
        if (base) junctionFields.add(base)
      }
    }

    const junction = await findManyRecords(
      rel.junctionEntityApiName,
      withAccess(
        {
          filter: { [rel.parentFkField]: { _in: parentIds } },
          fields: Array.from(junctionFields),
          sort: rel.sortField ? [rel.sortField] : ['id'],
          limit: -1,
          includeDeleted: false,
        },
        access,
      ),
    )

    const byParent = new Map<string, Record<string, unknown>[]>()
    for (const row of junction.nodes) {
      const parentId = fkIdFromValue(row[rel.parentFkField])
      if (!parentId) continue
      const list = byParent.get(parentId) ?? []
      list.push(row)
      byParent.set(parentId, list)
    }

    for (const node of nodes) {
      const parentId = fkIdFromValue(node.id)
      node[field] = parentId ? (byParent.get(parentId) ?? []) : []
    }
  }

  return nodes
}

async function expandRecordRelations(
  entity: string,
  nodes: Record<string, unknown>[],
  access: RecordAccess,
  fields?: string[] | null,
): Promise<Record<string, unknown>[]> {
  const withM2O = await expandM2O(entity, nodes, access, fields)
  const withO2M = await expandO2M(entity, withM2O, access, fields)
  return expandM2A(entity, withO2M, access, fields)
}

function idsFromFilter(filter: Record<string, unknown> | null | undefined): string[] {
  if (!filter || typeof filter !== 'object') return []
  const idFilter = filter.id
  if (idFilter == null) return []
  if (typeof idFilter === 'string' || typeof idFilter === 'number') {
    return [String(idFilter)]
  }
  if (typeof idFilter === 'object') {
    const obj = idFilter as Record<string, unknown>
    if (obj._eq != null) return [String(obj._eq)]
    if (Array.isArray(obj._in)) return obj._in.map(String)
  }
  return []
}

function collectMimeTypesFromFilter(
  filter: unknown,
  out: string[] = [],
): string[] {
  if (!filter || typeof filter !== 'object') return out
  if (Array.isArray(filter)) {
    for (const item of filter) collectMimeTypesFromFilter(item, out)
    return out
  }

  const record = filter as Record<string, unknown>
  for (const [key, value] of Object.entries(record)) {
    if (key === '_and' || key === '_or') {
      collectMimeTypesFromFilter(value, out)
      continue
    }
    if (key !== 'type' || !value || typeof value !== 'object') continue
    const ops = value as Record<string, unknown>
    if (ops._eq != null) out.push(String(ops._eq))
    if (ops._starts_with != null) {
      const prefix = String(ops._starts_with)
      out.push(prefix.endsWith('/') ? prefix : `${prefix}/`)
    }
    if (Array.isArray(ops._in)) {
      for (const item of ops._in) out.push(String(item))
    }
  }
  return out
}

async function findManyFileAssets(
  params: RecordsListParams = {},
): Promise<RecordsListResult> {
  const ids = idsFromFilter(params.filter ?? null)
  if (ids.length) {
    const nodes = await findFiles(ids, params.fields ?? undefined)
    return { nodes, totalCount: nodes.length }
  }

  // Browse mode for Image / file pickers (no id filter required).
  const mimeTypes = collectMimeTypesFromFilter(params.filter ?? null)
  const limit =
    params.limit != null && params.limit >= 0 ? Math.min(params.limit, 100) : 48
  const offset = params.offset ?? 0
  return listFiles({
    search: params.search ?? null,
    mimeTypes: mimeTypes.length ? mimeTypes : null,
    fields: params.fields ?? null,
    limit,
    offset,
  })
}

function projectRoleNode(
  role: { id: string; name: string },
  fields?: string[] | null,
): Record<string, unknown> {
  const full: Record<string, unknown> = { id: role.id, name: role.name }
  if (!fields?.length) return full
  const out: Record<string, unknown> = {}
  for (const field of fields) {
    const base = field.split('.')[0]
    if (base && base in full) out[base] = full[base]
  }
  if (!('id' in out)) out.id = full.id
  return out
}

async function findManyRoleAssets(
  params: RecordsListParams = {},
): Promise<RecordsListResult> {
  const roles = await listRoles()
  const ids = idsFromFilter(params.filter ?? null)
  const search = String(params.search || '')
    .trim()
    .toLowerCase()
  let filtered = roles
  if (ids.length) {
    const idSet = new Set(ids)
    filtered = filtered.filter((role) => idSet.has(String(role.id)))
  }
  if (search) {
    filtered = filtered.filter((role) =>
      String(role.name || '')
        .toLowerCase()
        .includes(search),
    )
  }
  const limit = params.limit != null && params.limit >= 0 ? params.limit : filtered.length
  const offset = params.offset ?? 0
  const slice = filtered.slice(offset, offset + limit)
  const nodes = slice.map((role) => projectRoleNode(role, params.fields))
  return { nodes, totalCount: filtered.length }
}

/** Exact `email._eq` from a list filter (also walks `_and`). */
function emailEqFromFilter(
  filter: Record<string, unknown> | null | undefined,
): string | null {
  if (!filter || typeof filter !== 'object') return null
  const direct = filter.email
  if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
    const eq = (direct as Record<string, unknown>)._eq
    if (eq != null && String(eq).trim()) return String(eq).trim()
  }
  const and = filter._and
  if (Array.isArray(and)) {
    for (const part of and) {
      if (part && typeof part === 'object' && !Array.isArray(part)) {
        const hit = emailEqFromFilter(part as Record<string, unknown>)
        if (hit) return hit
      }
    }
  }
  return null
}

async function findManyUserAssets(
  params: RecordsListParams = {},
): Promise<RecordsListResult> {
  const ids = idsFromFilter(params.filter ?? null)
  const emailEq = emailEqFromFilter(params.filter ?? null)
  const search = String(params.search || '').trim() || null
  const requested =
    params.limit != null && params.limit >= 0
      ? params.limit
      : ids.length > 0 || emailEq
        ? Math.max(ids.length, 1)
        : 20
  const me = params.access?.me
  const isAdmin = !me || Boolean(me.adminAccess || me.roleAdminAccess)
  // Directory pulls (no ids / email) are capped for non-admins — same as GraphQL `users`.
  const limit =
    isAdmin || ids.length > 0 || Boolean(emailEq)
      ? requested
      : Math.min(requested, 50)
  const nodes = await listUsers({
    ids: ids.length ? ids : null,
    emailEq,
    search,
    fields: params.fields ?? null,
    limit,
    sort: params.sort ?? null,
  })
  return { nodes, totalCount: nodes.length }
}

function projectRegionNode(
  region: Record<string, unknown>,
  fields?: string[] | null,
): Record<string, unknown> {
  if (!fields?.length) return region
  const out: Record<string, unknown> = {}
  for (const field of fields) {
    const base = field.split('.')[0]
    if (base && base in region) out[base] = region[base]
  }
  if (!('id' in out)) out.id = region.id
  return out
}

async function findManyRegionAssets(
  params: RecordsListParams = {},
): Promise<RecordsListResult> {
  const ids = idsFromFilter(params.filter ?? null)
  const search = String(params.search || '').trim() || null
  const requested =
    params.limit != null && params.limit >= 0
      ? params.limit
      : ids.length
        ? Math.max(ids.length, 1)
        : 100
  const nodes = await listLocationAssets({
    ids: ids.length ? ids : null,
    search,
    includeInactive: ids.length > 0,
    limit: requested,
  })
  return {
    nodes: nodes.map((row) => projectRegionNode(row, params.fields)),
    totalCount: nodes.length,
  }
}

/** Region records are platform config: admins (or system) only, any action. */
function assertRegionRecordWriteAccess(access: RecordAccess): void {
  if (isSystemRecordAccess(access)) return
  const me = access.me
  if (!me?.id || !(me.adminAccess || me.roleAdminAccess)) {
    throw new Error('Permission denied: regions are managed by administrators')
  }
}

async function findOneRegionRecord(
  id: string,
  fields: string[] | null | undefined,
): Promise<Record<string, unknown>> {
  const rows = await listLocationAssets({
    ids: [String(id)],
    includeInactive: true,
    limit: 1,
  })
  const row = rows[0]
  if (!row) throw new Error(`Region not found: ${id}`)
  return projectRegionNode(row, fields)
}

function normalizeEntityApiName(entity: string): string {
  if (isFormRolesEntity(entity)) return FORM_ROLES_ENTITY
  return entity
}

async function resolveEntity(entity: string): Promise<string> {
  return resolveCanonicalEntityApiName(normalizeEntityApiName(entity))
}

/** Store backends only see physical columns; aliases / live rollups hydrate after. */
async function physicalStoreFields(
  entity: string,
  fields?: string[] | null,
): Promise<string[] | null | undefined> {
  if (!fields?.length) return fields
  const [m2a, o2m, rollups] = await Promise.all([
    loadM2ARelations(entity),
    loadO2MRelations(entity),
    loadRollupFields(entity),
  ])
  const aliases = new Set([
    ...m2a.map((rel) => rel.fieldApiName),
    ...o2m.map((rel) => rel.fieldApiName),
    ...rollups
      .filter((field) => isLiveRollup(field.rollup))
      .map((field) => field.apiName),
  ])
  if (!aliases.size) return fields
  return fields.filter((field) => {
    const base = field.split(/[.:(]/)[0] ?? field
    return !aliases.has(base)
  })
}

export async function findManyRecords(
  entity: string,
  params: FacadeListParams,
): Promise<RecordsListResult> {
  assertListOffsetAllowed(params.offset)
  if (isFilesAssetCollection(entity)) {
    return findManyFileAssets(params)
  }
  if (isRolesAssetCollection(entity)) {
    return findManyRoleAssets(params)
  }
  if (isUsersAssetCollection(entity)) {
    return findManyUserAssets(params)
  }
  if (isLocationsAssetCollection(entity)) {
    return findManyRegionAssets(params)
  }
  const apiName = await resolveEntity(entity)
  const store = await resolveRecordsStore(apiName)
  const me = params.access.me
  const fieldAccess = await resolveFieldAccess(me, apiName)
  if (me) {
    await assertReadableQuery(me, apiName, { filter: params.filter, sort: params.sort })
  }
  const securedFilter = await applyOwnerFilterIfNeeded(
    apiName,
    params.access,
    params.filter,
  )
  const fields = filterReadableFieldPaths(params.fields, fieldAccess)
  const storeParams = {
    ...params,
    filter: securedFilter,
    fields: await physicalStoreFields(apiName, fields),
    searchExcludeFields: fieldAccess?.unreadable.size
      ? [...fieldAccess.unreadable]
      : params.searchExcludeFields,
  }
  const result = await store.findMany(apiName, storeParams)
  result.nodes = await expandRecordRelations(
    apiName,
    result.nodes,
    params.access,
    fields,
  )
  result.nodes = await attachLiveRollupsOnRead(
    apiName,
    result.nodes,
    fields,
    params.access,
  )
  result.nodes = redactRecords(result.nodes, fieldAccess)
  return result
}

/**
 * Audit before/after snapshot: full physical row plus shallow O2M/M2M/M2A
 * junction links (scalar related ids only — no recursive `.*` expand).
 */
export async function findOneRecordAuditSnapshot(
  entity: string,
  id: string,
  access: RecordAccess,
): Promise<Record<string, unknown>> {
  const record = await findOneRecord(entity, id, null, access)
  return attachShallowAliasLinksForAudit(entity, record, access)
}

async function attachShallowAliasLinksForAudit(
  entity: string,
  record: Record<string, unknown>,
  access: RecordAccess,
): Promise<Record<string, unknown>> {
  const apiName = await resolveEntity(entity)
  const parentId = fkIdFromValue(record.id)
  if (!parentId) return record

  const [o2m, m2a] = await Promise.all([
    loadO2MRelations(apiName),
    loadM2ARelations(apiName),
  ])
  if (!o2m.length && !m2a.length) return record

  const next: Record<string, unknown> = { ...record }

  for (const rel of o2m) {
    if (!(await canReadWithAccess(access, rel.junctionEntityApiName))) {
      next[rel.fieldApiName] = []
      continue
    }
    const junctionFields = new Set<string>(['id', rel.parentFkField])
    if (rel.junctionField) junctionFields.add(rel.junctionField)
    if (rel.sortField) junctionFields.add(rel.sortField)
    const junction = await findManyRecords(
      rel.junctionEntityApiName,
      withAccess(
        {
          filter: { [rel.parentFkField]: { _eq: parentId } },
          fields: Array.from(junctionFields),
          sort: rel.sortField ? [rel.sortField] : ['id'],
          limit: -1,
          includeDeleted: false,
        },
        access,
      ),
    )
    next[rel.fieldApiName] = junction.nodes
  }

  for (const rel of m2a) {
    if (!(await canReadWithAccess(access, rel.junctionEntityApiName))) {
      next[rel.fieldApiName] = []
      continue
    }
    const junctionFields = new Set<string>([
      'id',
      rel.parentFkField,
      rel.collectionField,
      rel.itemField,
    ])
    if (rel.sortField) junctionFields.add(rel.sortField)
    const junction = await findManyRecords(
      rel.junctionEntityApiName,
      withAccess(
        {
          filter: { [rel.parentFkField]: { _eq: parentId } },
          fields: Array.from(junctionFields),
          sort: rel.sortField ? [rel.sortField] : ['id'],
          limit: -1,
          includeDeleted: false,
        },
        access,
      ),
    )
    next[rel.fieldApiName] = junction.nodes
  }

  return next
}

export async function findOneRecord(
  entity: string,
  id: string,
  fields: string[] | null | undefined,
  access: RecordAccess,
): Promise<Record<string, unknown>> {
  if (isFilesAssetCollection(entity)) {
    const row = await findFile(id, fields ?? undefined)
    if (!row) throw new Error(`File not found: ${id}`)
    return row
  }
  if (isRolesAssetCollection(entity)) {
    const roles = await listRoles()
    const role = roles.find((entry) => String(entry.id) === String(id))
    if (!role) throw new Error(`Role not found: ${id}`)
    return projectRoleNode(role, fields)
  }
  if (isUsersAssetCollection(entity)) {
    const rows = await listUsers({
      ids: [String(id)],
      fields: fields ?? null,
      limit: 1,
      includeEmail: true,
      includeInactive: true,
    })
    const row = rows[0]
    if (!row) throw new Error(`User not found: ${id}`)
    return row
  }
  if (isLocationsAssetCollection(entity)) {
    return findOneRegionRecord(id, fields)
  }
  const apiName = await resolveEntity(entity)
  const store = await resolveRecordsStore(apiName)
  const fieldAccess = await resolveFieldAccess(access.me, apiName)
  const readable = filterReadableFieldPaths(fields, fieldAccess)
  // Owner RLS assert needs owner_id / user_created / readAlsoIf even when the
  // client field list omitted them (common for detail layouts).
  const ownerFields = await ownerAccessCheckFields(apiName)
  const fetchFields =
    readable == null
      ? null
      : Array.from(new Set([...(readable ?? []), ...ownerFields]))
  const storeFields = await physicalStoreFields(apiName, fetchFields)
  const record = await store.findOne(apiName, id, storeFields)
  await assertOwnerAccessIfNeeded(apiName, access, record, 'read')
  const [expanded] = await expandRecordRelations(apiName, [record], access, readable)
  const [withRollups] = await attachLiveRollupsOnRead(
    apiName,
    [expanded ?? record],
    readable,
    access,
  )
  return redactRecord(withRollups ?? expanded ?? record, fieldAccess)
}

export type ExpandChildrenOptions = {
  /** Max rows per child collection (default 100). */
  limit?: number
  /** Include public.files linked via parent_collection/parent_record_id. */
  includeFiles?: boolean
  /** Verified caller — child collections and files are gated per entity. */
  access: RecordAccess
}

/**
 * Attach reverse-M2O children under `_children` (and optional `_files`).
 * Used by REST `?expand=children`.
 */
export async function expandRecordWithChildren(
  entity: string,
  recordId: string,
  record: Record<string, unknown>,
  options: ExpandChildrenOptions,
): Promise<Record<string, unknown>> {
  const apiName = await resolveEntity(entity)
  const access = options.access
  const limit =
    options.limit != null && options.limit >= 0
      ? Math.min(Math.trunc(options.limit), 500)
      : 100
  const children = await loadReverseM2OChildren(apiName)
  const childMap: Record<string, Record<string, unknown>[]> = {}

  await Promise.all(
    children.map(async (rel) => {
      try {
        if (!(await canReadWithAccess(access, rel.childEntityApiName))) return
        const result = await findManyRecords(
          rel.childEntityApiName,
          withAccess(
            {
              filter: { [rel.fkFieldApiName]: { _eq: recordId } },
              fields: null,
              limit,
              offset: 0,
            },
            access,
          ),
        )
        const key = rel.childEntityApiName
        const existing = childMap[key] ?? []
        childMap[key] = existing.concat(result.nodes)
      } catch {
        // Skip collections the store cannot list (missing table, etc.).
      }
    }),
  )

  const out: Record<string, unknown> = {
    ...record,
    _children: childMap,
  }

  if (options.includeFiles !== false) {
    try {
      // Parent record is already ACL-checked; attach by parent link — do not
      // require blanket `files` entity read (that would re-open metadata browse).
      out._files = await listRecordFiles(apiName, recordId, null)
    } catch {
      out._files = []
    }
  }

  return out
}

export async function createRecord(
  entity: string,
  data: Record<string, unknown>,
  fields: string[] | null | undefined,
  options: RecordWriteOptions,
): Promise<Record<string, unknown>> {
  if (isUsersAssetCollection(entity)) {
    throw new Error(
      'Create users via Setup → Users (records API cannot create login users)',
    )
  }
  if (isLocationsAssetCollection(entity)) {
    assertRegionRecordWriteAccess(options.access)
    const input = locationInputFromRecordData(data)
    const created = await createAppLocation({ ...input, name: String(input.name ?? '') })
    return findOneRegionRecord(created.id, fields)
  }
  const apiName = await resolveEntity(entity)
  const store = await resolveRecordsStore(apiName)
  // Capture before strip / field ACL — only Modify-all / admin / system may apply it.
  const requestedOwnerId = fkIdFromValue(data.owner_id)
  const dataForWrite: Record<string, unknown> = { ...data }
  delete dataForWrite.owner_id
  await assertWriteAllowed(options.access, apiName, dataForWrite)
  const withoutClientAudit = await sanitizeHtmlFieldWrites(
    apiName,
    stripClientAuditUserFields(dataForWrite),
  )
  const createMe = isSystemRecordAccess(options.access)
    ? null
    : options.access.me
  const withoutClientRegion = isSystemRecordAccess(options.access)
    ? withoutClientAudit
    : await stripClientRegionField(apiName, withoutClientAudit, createMe)
  const strippedRollups = await stripRollupWrites(apiName, withoutClientRegion)
  const stripped = await stripAutoNumberWrites(apiName, strippedRollups)
  const withDefaults = await applyFieldDefaultsOnCreate(apiName, stripped)
  const withFormulas = await applyFormulasOnWrite(apiName, withDefaults, null)
  const autoNumberFields = await loadAutoNumberFields(apiName)
  const maxAttempts = autoNumberFields.length > 0 ? 5 : 1
  const stampRegionId = isSystemRecordAccess(options.access)
    ? readRecordLocationId(withoutClientRegion)
    : await resolveCreateRegionId(apiName, createMe, withoutClientRegion)

  let lastError: unknown = null
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const withAutoNumbers = await applyAutoNumbersOnCreate(apiName, withFormulas)
    const automationResult = await applyRecordAutomations(
      apiName,
      withAutoNumbers,
      null,
      'create',
    )
    await assertStringFieldLengths(apiName, automationResult.patch)
    assertAppointmentTimeOrder(apiName, automationResult.patch)
    const m2a = await peelM2AAliasFields(apiName, automationResult.patch)
    const o2m = await peelO2MAliasFields(apiName, m2a.parentData)
    // Under View-as-role: owner uses sample `me.id`; Created By uses real
    // `actorUserId` so System fields match the Activity log.
    const ownerStampId = recordOwnerStampId(options)
    const auditStampId = recordAuditStampId(options)
    const ownerUserId = await resolveEffectiveCreateOwnerId(
      apiName,
      o2m.parentData,
      options.access,
      ownerStampId,
      requestedOwnerId,
    )
    const parentData = await stampAuditUsers(
      apiName,
      o2m.parentData,
      'create',
      auditStampId,
      ownerUserId,
      stampRegionId,
    )
    try {
      const created = await store.create(apiName, parentData, null)
      const parentId = created.id == null ? null : String(created.id)
      if (!parentId) throw new Error(`createRecord("${apiName}"): missing id`)
      await applyM2ANestedWrites(apiName, parentId, m2a.nested)
      await applyO2MNestedWrites(apiName, parentId, o2m.nested)
      await recomputeRollupsForChildChange(apiName, {
        before: null,
        after: created,
      })
      const record = await findOneRecord(apiName, parentId, fields, options.access)
      scheduleAutomationFlows({
        entityApiName: apiName,
        recordId: parentId,
        record: asObject(record),
        before: null,
        trigger: 'create',
        flowTriggers: automationResult.flowTriggers,
      })
      return attachAutomationToasts(record, automationResult.toasts)
    } catch (err) {
      lastError = err
      if (
        attempt >= maxAttempts - 1 ||
        !isAutoNumberNameUniqueViolation(err)
      ) {
        throw err
      }
      console.warn(
        `[createRecord] ${apiName}: auto-number name collision (attempt ${attempt + 1}/${maxAttempts}), retrying`,
      )
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`createRecord("${apiName}"): failed after retries`)
}

function isAutoNumberNameUniqueViolation(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return (
    /uq_[a-z0-9_]+_field_name/i.test(message) ||
    (/Uniqueness violation/i.test(message) && /\bname\b/i.test(message)) ||
    (/duplicate key/i.test(message) && /\bname\b/i.test(message))
  )
}

export async function updateRecord(
  entity: string,
  id: string,
  data: Record<string, unknown>,
  fields: string[] | null | undefined,
  options: RecordWriteOptions,
): Promise<Record<string, unknown>> {
  if (isUsersAssetCollection(entity)) {
    // Defense in depth: users profile writes need update ACL (self or admin),
    // not only field-sensitivity checks inside assertWriteAllowed.
    if (!isSystemRecordAccess(options.access)) {
      const me = options.access.me
      if (!me) {
        throw new Error(
          'Record write requires authenticated `{ me }` or SYSTEM_RECORD_ACCESS',
        )
      }
      await assertMeEntityPermission(me, entity, 'update', {
        recordId: String(id),
      })
    }
    await assertWriteAllowed(options.access, entity, data)
    const updated = await updateUserProfile(String(id), data)
    if (fields?.length) {
      const projected: Record<string, unknown> = {}
      for (const field of fields) {
        const base = String(field).split(/[.:(]/)[0] ?? String(field)
        if (base in updated) projected[base] = updated[base]
      }
      if (!('id' in projected) && 'id' in updated) projected.id = updated.id
      return projected
    }
    return updated
  }
  if (isLocationsAssetCollection(entity)) {
    assertRegionRecordWriteAccess(options.access)
    await updateAppLocation(String(id), locationInputFromRecordData(data))
    return findOneRegionRecord(String(id), fields)
  }
  const apiName = await resolveEntity(entity)
  const store = await resolveRecordsStore(apiName)
  // Capture before strip / field ACL — only trusted callers may reassign owner.
  const requestedOwnerId = fkIdFromValue(data.owner_id)
  const dataForWrite: Record<string, unknown> = { ...data }
  delete dataForWrite.owner_id
  await assertWriteAllowed(options.access, apiName, dataForWrite)
  let existing: Record<string, unknown> | null = null
  try {
    existing = await store.findOne(apiName, String(id), null)
  } catch {
    existing = null
  }
  if (existing) {
    await assertOwnerAccessIfNeeded(apiName, options.access, existing, 'update')
  } else {
    // Missing row: still run owner/region gate so attackers cannot probe via update.
    await assertOwnerAccessIfNeeded(
      apiName,
      options.access,
      { user_created: null },
      'update',
    )
  }
  await assertInheritOwnerParentImmutable(apiName, existing, dataForWrite)
  const withoutClientAudit = await sanitizeHtmlFieldWrites(
    apiName,
    stripClientAuditUserFields(dataForWrite),
  )
  const updateMe = isSystemRecordAccess(options.access)
    ? null
    : options.access.me
  const withoutClientRegion = await stripClientRegionField(
    apiName,
    withoutClientAudit,
    updateMe,
  )
  const strippedRollups = await stripRollupWrites(apiName, withoutClientRegion)
  const stripped = await stripAutoNumberWrites(apiName, strippedRollups)
  const withFormulas = await applyFormulasOnWrite(apiName, stripped, existing)
  const automationResult = await applyRecordAutomations(
    apiName,
    withFormulas,
    existing,
    'update',
  )
  await assertStringFieldLengths(apiName, automationResult.patch)
  // Merge existing times so a partial patch still validates the resulting range.
  assertAppointmentTimeOrder(apiName, {
    starts_at:
      automationResult.patch.starts_at !== undefined
        ? automationResult.patch.starts_at
        : existing?.starts_at,
    ends_at:
      automationResult.patch.ends_at !== undefined
        ? automationResult.patch.ends_at
        : existing?.ends_at,
  })
  const m2a = await peelM2AAliasFields(apiName, automationResult.patch)
  const o2m = await peelO2MAliasFields(apiName, m2a.parentData)
  const parentData = await stampAuditUsers(
    apiName,
    o2m.parentData,
    'update',
    recordAuditStampId(options),
  )
  const previousOwnerId = existing ? readRecordOwnerId(existing) : null
  const nextOwnerId = await resolveOwnerReassignment(
    options.access,
    apiName,
    previousOwnerId,
    requestedOwnerId,
  )
  if (nextOwnerId) parentData.owner_id = nextOwnerId
  const updated = await store.update(apiName, id, parentData, null)
  await applyM2ANestedWrites(apiName, String(id), m2a.nested)
  await applyO2MNestedWrites(apiName, String(id), o2m.nested)
  if (nextOwnerId) {
    const { cascadeInheritedOwners } = await import(
      '../../services/ownerTransfer.js'
    )
    await cascadeInheritedOwners({
      parentEntityApiName: apiName,
      parentRecordId: String(id),
      newOwnerId: nextOwnerId,
      actorUserId: recordAuditStampId(options),
      visited: options.ownerCascadeVisited,
    })
  }
  await recomputeRollupsForChildChange(apiName, {
    before: existing,
    after: updated,
  })
  const record = await findOneRecord(apiName, String(id), fields, options.access)
  scheduleAutomationFlows({
    entityApiName: apiName,
    recordId: String(id),
    record: asObject(record),
    before: existing ? asObject(existing) : null,
    trigger: 'update',
    flowTriggers: automationResult.flowTriggers,
  })
  return attachAutomationToasts(record, automationResult.toasts)
}

export const OPEN_AUTOMATIONS_APPLIED_KEY = '__openAutomationsApplied'

/**
 * Run entity automations with trigger `open` after a record detail is opened.
 * Matching setFields write as trusted server policy (SYSTEM_RECORD_ACCESS) after
 * caller Update + owner checks — same FLS posture as create/update setFields.
 * Update automations may also run on that write. requireChanged is ignored for open.
 */
export async function runOpenRecordAutomations(
  entity: string,
  id: string,
  fields: string[] | null | undefined,
  options: RecordWriteOptions,
): Promise<Record<string, unknown>> {
  const apiName = await resolveEntity(entity)
  const recordId = String(id)
  const existing = await findOneRecord(apiName, recordId, null, options.access)

  const openResult = await applyRecordAutomations(apiName, {}, existing, 'open')
  const setPatch = { ...openResult.patch }
  // applyRecordAutomations copies the input patch; open starts empty so drop noise.
  delete setPatch.id

  const hasSetFields = Object.keys(setPatch).length > 0
  if (!hasSetFields && !openResult.flowTriggers.length && !openResult.toasts.length) {
    const unchanged = fields?.length
      ? await findOneRecord(apiName, recordId, fields, options.access)
      : existing
    return {
      ...asObject(unchanged),
      [OPEN_AUTOMATIONS_APPLIED_KEY]: false,
    }
  }

  if (hasSetFields) {
    // Trusted admin setFields (same as create/update merge): caller must still
    // hold Update + owner access, but FLS does not block automation keys.
    if (!isSystemRecordAccess(options.access)) {
      const me = options.access.me
      if (!me) {
        throw new Error(
          'Record write requires authenticated `{ me }` or SYSTEM_RECORD_ACCESS',
        )
      }
      await assertMeEntityPermission(me, apiName, 'update', {
        recordId,
      })
      await assertOwnerAccessIfNeeded(apiName, options.access, existing, 'update')
    }
    const updated = await updateRecord(
      apiName,
      recordId,
      setPatch,
      fields,
      {
        actorUserId: recordAuditStampId(options),
        access: SYSTEM_RECORD_ACCESS,
      },
    )
    scheduleAutomationFlows({
      entityApiName: apiName,
      recordId,
      record: asObject(updated),
      before: asObject(existing),
      trigger: 'open',
      flowTriggers: openResult.flowTriggers,
    })
    const mergedToasts = [
      ...readAutomationToasts(updated),
      ...openResult.toasts,
    ]
    const withToasts = attachAutomationToasts(asObject(updated), mergedToasts)
    return {
      ...withToasts,
      [OPEN_AUTOMATIONS_APPLIED_KEY]: true,
    }
  }

  scheduleAutomationFlows({
    entityApiName: apiName,
    recordId,
    record: asObject(existing),
    before: asObject(existing),
    trigger: 'open',
    flowTriggers: openResult.flowTriggers,
  })
  const withToasts = attachAutomationToasts(asObject(existing), openResult.toasts)
  return {
    ...withToasts,
    [OPEN_AUTOMATIONS_APPLIED_KEY]: false,
  }
}

export async function softDeleteRecord(
  entity: string,
  id: string,
  visited: Set<string> = new Set(),
  options: RecordWriteOptions = { access: SYSTEM_RECORD_ACCESS },
): Promise<Record<string, unknown>> {
  if (isUsersAssetCollection(entity)) {
    throw new Error(
      'Deactivate users via Setup → Users (records API cannot archive login users)',
    )
  }
  if (isLocationsAssetCollection(entity)) {
    throw new Error(
      'Deactivate or delete regions via Setup → Regions (records API cannot archive regions)',
    )
  }
  const apiName = await resolveEntity(entity)
  const recordId = String(id)
  const visitKey = `${apiName}:${recordId}`
  if (visited.has(visitKey)) {
    const store = await resolveRecordsStore(apiName)
    try {
      return asObject(await store.findOne(apiName, recordId, null))
    } catch {
      return {}
    }
  }
  visited.add(visitKey)

  const store = await resolveRecordsStore(apiName)
  let existing: Record<string, unknown> | null = null
  try {
    existing = await store.findOne(apiName, recordId, null)
  } catch {
    existing = null
  }
  if (existing) {
    await assertOwnerAccessIfNeeded(apiName, options.access, existing, 'delete')
  } else {
    await assertOwnerAccessIfNeeded(
      apiName,
      options.access,
      { user_created: null },
      'delete',
    )
  }

  // Cascade children as system — parent ownership already authorized the archive.
  await enforceSoftDeleteConstraints(apiName, recordId, async (childEntity, childId) => {
    await softDeleteRecord(childEntity, childId, visited, {
      ...options,
      access: SYSTEM_RECORD_ACCESS,
    })
  })

  const automationResult = await applyRecordAutomations(
    apiName,
    {},
    existing,
    'delete',
  )
  // Stamp Last Modified By / date so archived lists can show who/when deleted.
  // Schedule templates keep Status; every other object archives with is_deleted.
  let archivePatch: Record<string, unknown> =
    apiName === 'schedule_template'
      ? { status: 'archived', date_updated: new Date().toISOString() }
      : { is_deleted: true, date_updated: new Date().toISOString() }
  archivePatch = await stampAuditUsers(
    apiName,
    archivePatch,
    'update',
    recordAuditStampId(options),
  )
  const deleted = await store.update(apiName, recordId, archivePatch, null)
  await recomputeRollupsForChildChange(apiName, {
    before: existing,
    after: deleted,
  })
  const deletedObj = asObject(deleted)
  scheduleAutomationFlows({
    entityApiName: apiName,
    recordId,
    record: deletedObj,
    before: existing ? asObject(existing) : null,
    trigger: 'delete',
    flowTriggers: automationResult.flowTriggers,
  })
  return attachAutomationToasts(deletedObj, automationResult.toasts)
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function readAutomationToasts(record: Record<string, unknown>): AutomationToast[] {
  const raw = record[AUTOMATION_TOASTS_KEY]
  if (!Array.isArray(raw)) return []
  const out: AutomationToast[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    const message = typeof row.message === 'string' ? row.message.trim() : ''
    if (!message) continue
    out.push({
      severity: row.severity === 'warn' ? 'warn' : 'info',
      message,
    })
  }
  return out
}

export async function restoreRecord(
  entity: string,
  id: string,
  visited: Set<string> = new Set(),
  access: RecordAccess = SYSTEM_RECORD_ACCESS,
): Promise<Record<string, unknown>> {
  if (isUsersAssetCollection(entity)) {
    throw new Error(
      'Reactivate users via Setup → Users (records API cannot restore login users)',
    )
  }
  if (isLocationsAssetCollection(entity)) {
    throw new Error(
      'Reactivate regions via Setup → Regions (records API cannot restore regions)',
    )
  }
  const apiName = await resolveEntity(entity)
  const recordId = String(id)
  const visitKey = `${apiName}:${recordId}`
  if (visited.has(visitKey)) {
    const store = await resolveRecordsStore(apiName)
    try {
      return asObject(await store.findOne(apiName, recordId, null))
    } catch {
      return {}
    }
  }
  visited.add(visitKey)

  const store = await resolveRecordsStore(apiName)
  let existing: Record<string, unknown> | null = null
  try {
    existing = await store.findOne(apiName, recordId, null)
  } catch {
    existing = null
  }
  // Cascade children use SYSTEM_RECORD_ACCESS; user-facing restores pass `{ me }`.
  if (existing) {
    await assertOwnerAccessIfNeeded(apiName, access, existing, 'update')
  } else if (!isSystemRecordAccess(access)) {
    await assertOwnerAccessIfNeeded(
      apiName,
      access,
      { user_created: null },
      'update',
    )
  }
  const restored = await store.restore(apiName, recordId)
  await recomputeRollupsForChildChange(apiName, {
    before: existing,
    after: restored,
  })

  // After parent is live again, restore archived CASCADE children (depth-first).
  await enforceCascadeRestore(apiName, recordId, async (childEntity, childId) => {
    await restoreRecord(childEntity, childId, visited, SYSTEM_RECORD_ACCESS)
  })

  return restored
}

export async function hardDeleteRecord(
  entity: string,
  id: string,
  access: RecordAccess = SYSTEM_RECORD_ACCESS,
): Promise<boolean> {
  if (isUsersAssetCollection(entity)) {
    throw new Error(
      'Delete users via Setup → Users (records API cannot hard-delete login users)',
    )
  }
  if (isLocationsAssetCollection(entity)) {
    throw new Error(
      'Delete regions via Setup → Regions (records API cannot hard-delete regions)',
    )
  }
  const apiName = await resolveEntity(entity)
  const store = await resolveRecordsStore(apiName)
  let existing: Record<string, unknown> | null = null
  try {
    existing = await store.findOne(apiName, String(id), null)
  } catch {
    existing = null
  }
  if (existing) {
    await assertOwnerAccessIfNeeded(apiName, access, existing, 'delete')
  } else if (!isSystemRecordAccess(access)) {
    await assertOwnerAccessIfNeeded(
      apiName,
      access,
      { user_created: null },
      'delete',
    )
  }
  const ok = await store.hardDelete(apiName, id)
  if (ok && existing) {
    await recomputeRollupsForChildChange(apiName, {
      before: existing,
      after: null,
    })
  }
  return ok
}

export async function aggregateRecords(
  entity: string,
  options: {
    aggregate: Record<string, unknown>
    groupBy?: string[] | null
    filter?: Record<string, unknown> | null
    limit?: number
  },
  access: RecordAccess,
): Promise<Record<string, unknown>[]> {
  const apiName = await resolveEntity(entity)
  if (access.me) {
    await assertReadableQuery(access.me, apiName, {
      filter: options.filter,
      groupBy: options.groupBy,
      aggregate: options.aggregate,
    })
  }
  const securedFilter = await applyOwnerFilterIfNeeded(
    apiName,
    access,
    options.filter,
  )
  const store = await resolveRecordsStore(apiName)
  return store.aggregate(apiName, {
    ...options,
    filter: securedFilter,
    access,
  })
}
