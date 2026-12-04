import { query } from '../db/pool.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import type { RecordAccess } from '../adapters/records/types.js'
import { isSystemRecordAccess } from '../adapters/records/types.js'
import {
  loadM2ORelations,
  loadO2MRelations,
} from '../adapters/records/relations.js'
import { loadPromotedFields } from '../schema/crmStorage.js'
import { resolveLocationScope } from '../auth/locationContext.js'
import { resolveRoleOwnerBypass } from './rolePermissions.js'
import { bumpCacheEpoch, readCacheEpoch } from './cacheEpoch.js'

/**
 * Owner-based row-level security (MVP) + region isolation.
 *
 * Opt-in per entity via `backend_config.rowLevelSecurity = "owner"`.
 * Non-admin users may only list/read/update/delete rows where
 * `owner_id` equals `me.id`. That id is `app_users.backend_user_id`
 * (see `postgresFetchMe` / `actorIdFromMe`) — the same value stamped into
 * `owner_id` on create (and into `user_created` as the audit actor).
 * It is **not** the app_users UUID PK.
 * Legacy rows with null `owner_id` fall back to `user_created` for reads;
 * after migration backfill, filters use `owner_id` only.
 * Admins, `SYSTEM_RECORD_ACCESS`, and role **View All** / **Modify All** bypass
 * **owner** checks (read vs write).
 *
 * Peer read (list/get only; update/delete stay owner-only) goes through
 * {@link resolveReadPeerOwnerIds} → `owner_id IN peerOwnerIds`. Sources:
 * same-role (`rowLevelReadAlsoIfSameRole`) and/or Teams membership
 * (`rowLevelReadAlsoIfSameTeam`). Union peers in that resolver only —
 * do not add a second filter path in facades.
 *
 * Region (system `region_id` when present) is enforced in the same helpers
 * ({@link applyOwnerFilterIfNeeded}, {@link assertOwnerAccessIfNeeded},
 * {@link relatedOwnerFilterIfNeeded}, {@link relatedOwnerSqlIfNeeded}).
 * Scope comes from verified identity only (`resolveLocationScope`).
 * Admins are **not** an implicit all-regions bypass — only
 * `access_all_locations` or SYSTEM skips region filter/assert.
 *
 * Enforcement surface (keep in sync when adding loaders):
 * - Facade: `findManyRecords` / `findOneRecord` / update / delete / `aggregateRecords`
 *   (also covers REST `/api/v1/*`, SOQL `/api/v1/query`, M2O/O2M/M2A expand,
 *   reverse-child expand, and bulk actions that call the facade).
 * - GraphQL: `record` / `records` / mutations via facade; `recordActivities`,
 *   `recordRevisions`, `recordFiles`, and `bulkUpdateRelatedFromAction` assert
 *   parent readability via `findOneRecord` before side reads/writes.
 * - Files, rollups, related filter/search SQL (Supabase/Hasura).
 */

export type RowLevelSecurityMode = 'owner' | null

export type EntityOwnerSecurityConfig = {
  mode: RowLevelSecurityMode
  /**
   * M2O field on this entity whose related row's `owner_id` is copied
   * onto new children's `owner_id` (Salesforce-style master-detail ownership).
   * `user_created` stays the creating actor.
   */
  inheritOwnerFrom: string | null
  /**
   * Extra UUID fields that grant **read** access when equal to `me.id`
   * (OR with owner). Used for Message inbox (`to_user`). Update/delete stay owner-only.
   */
  readAlsoIf: string[]
  /**
   * When true, any user with the same app role as the row owner may **read**
   * (list/get). Update/delete stay owner-only.
   */
  readAlsoIfSameRole: boolean
  /**
   * When true, teammates of the row owner (via `app_team_members`) may **read**.
   * Update/delete stay owner-only. Additive with same-role.
   */
  readAlsoIfSameTeam: boolean
  /**
   * Legacy pack/config flag (`rowLevelFilterByUserRegion`). **Ignored at
   * runtime** — region stamp/filter runs whenever the entity has the system
   * `region_id` field (see {@link entityHasLocationField} / resolveLocationScope).
   * Kept so exported packs and Setup still round-trip the key.
   */
  filterByUserRegion: boolean
}

/** Partition field for region criteria (matches `app_users.location_id`). */
export const ROW_LOCATION_FIELD = 'location_id'

/**
 * Extra owner ids that may **read** a row (OR with self / readAlsoIf fields).
 * Neutral name so same-role and Teams peers share one filter shape.
 */
export type OwnerShareFilterOptions = {
  /** Backend user ids allowed as `owner_id` for peer read (typically includes me). */
  peerOwnerIds?: string[] | null
}

/** Normalize / dedupe peer owner ids for filters and asserts. */
export function normalizePeerOwnerIds(
  ids: string[] | null | undefined,
): string[] {
  if (!Array.isArray(ids) || ids.length === 0) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of ids) {
    const id = String(raw || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/** Row owner (sharing). Distinct from audit `user_created`. */
export const ROW_OWNER_FIELD = 'owner_id'

export const CACHE_TTL_MS = 5_000
/** Serve last-good after a failed refresh; avoids retrying the DB on every request. */
export const CACHE_NEGATIVE_TTL_MS = 2_000

let modeCache: {
  byEntity: Map<string, EntityOwnerSecurityConfig>
  expiresAt: number
  epoch: number
} | null = null
let modeLoad: Promise<Map<string, EntityOwnerSecurityConfig>> | null = null

/** roleKey / meId → peer backend_user_ids (short TTL). */
let peerIdsCache: {
  byRole: Map<string, { ids: string[]; expiresAt: number }>
  byTeamUser: Map<string, { ids: string[]; expiresAt: number }>
  epoch: number
} | null = null

export function clearRowLevelSecurityCache(): void {
  modeCache = null
  modeLoad = null
  peerIdsCache = null
  void bumpCacheEpoch('row_level_security')
}

export function parseRowLevelSecurity(raw: unknown): RowLevelSecurityMode {
  if (raw === 'owner') return 'owner'
  return null
}

export function parseInheritOwnerFrom(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed || !/^[a-z][a-z0-9_]*$/.test(trimmed)) return null
  return trimmed
}

export function readRowLevelSecurity(
  config: Record<string, unknown>,
): RowLevelSecurityMode {
  return parseRowLevelSecurity(config.rowLevelSecurity)
}

export function readInheritOwnerFrom(
  config: Record<string, unknown>,
): string | null {
  return parseInheritOwnerFrom(config.inheritOwnerFrom)
}

/** Safe field api_names for read-share OR clauses. */
export function parseReadAlsoIf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const field = entry.trim().toLowerCase()
    if (!field || !/^[a-z][a-z0-9_]*$/.test(field)) continue
    if (field === ROW_OWNER_FIELD || field === 'user_created') continue
    if (seen.has(field)) continue
    seen.add(field)
    out.push(field)
  }
  return out
}

export function readReadAlsoIf(config: Record<string, unknown>): string[] {
  return parseReadAlsoIf(
    config.rowLevelReadAlsoIf ?? config.readAlsoIf ?? config.read_also_if,
  )
}

export function parseReadAlsoIfSameRole(raw: unknown): boolean {
  return raw === true || raw === 'true' || raw === 1 || raw === '1'
}

export function readReadAlsoIfSameRole(config: Record<string, unknown>): boolean {
  return parseReadAlsoIfSameRole(
    config.rowLevelReadAlsoIfSameRole ??
      config.readAlsoIfSameRole ??
      config.read_also_if_same_role,
  )
}

export function parseReadAlsoIfSameTeam(raw: unknown): boolean {
  return raw === true || raw === 'true' || raw === 1 || raw === '1'
}

export function readReadAlsoIfSameTeam(config: Record<string, unknown>): boolean {
  return parseReadAlsoIfSameTeam(
    config.rowLevelReadAlsoIfSameTeam ??
      config.readAlsoIfSameTeam ??
      config.read_also_if_same_team,
  )
}

/** Parse legacy pack flag — stored only; does not gate runtime region filter. */
export function parseFilterByUserRegion(raw: unknown): boolean {
  return raw === true || raw === 'true' || raw === 1 || raw === '1'
}

/** Read legacy pack flag from backend_config (not used for enforcement). */
export function readFilterByUserRegion(config: Record<string, unknown>): boolean {
  return parseFilterByUserRegion(
    config.rowLevelFilterByUserRegion ??
      config.filterByUserRegion ??
      config.filter_by_user_region,
  )
}

function entityKey(entity: string): string {
  return String(entity || '')
    .trim()
    .toLowerCase()
}

async function loadOwnerConfigs(): Promise<Map<string, EntityOwnerSecurityConfig>> {
  const epoch = await readCacheEpoch('row_level_security')
  if (modeCache && modeCache.expiresAt > Date.now() && modeCache.epoch === epoch) {
    return modeCache.byEntity
  }
  if (modeLoad) return modeLoad

  // Shared so concurrent callers see the same deny-or-last-good result.
  // A failed first load must reject (fail closed). Caching an empty map
  // would treat every entity as unsecured for CACHE_TTL_MS.
  const load = (async (): Promise<Map<string, EntityOwnerSecurityConfig>> => {
    try {
      const rows = await query<{
        api_name: string
        backend_config: unknown
      }>(
        `SELECT api_name, backend_config
         FROM public.entities
         WHERE deleted_at IS NULL`,
      )
      const byEntity = new Map<string, EntityOwnerSecurityConfig>()
      for (const row of rows) {
        const config =
          row.backend_config &&
          typeof row.backend_config === 'object' &&
          !Array.isArray(row.backend_config)
            ? (row.backend_config as Record<string, unknown>)
            : {}
        byEntity.set(entityKey(row.api_name), {
          mode: readRowLevelSecurity(config),
          inheritOwnerFrom: readInheritOwnerFrom(config),
          readAlsoIf: readReadAlsoIf(config),
          readAlsoIfSameRole: readReadAlsoIfSameRole(config),
          readAlsoIfSameTeam: readReadAlsoIfSameTeam(config),
          filterByUserRegion: readFilterByUserRegion(config),
        })
      }
      modeCache = {
        byEntity,
        expiresAt: Date.now() + CACHE_TTL_MS,
        epoch: await readCacheEpoch('row_level_security'),
      }
      return byEntity
    } catch (error) {
      console.warn('[rowLevelSecurity] failed to load entity modes', error)
      if (modeCache) {
        // Negative cache: keep last-good briefly so every request does not
        // re-hit a failing entities query until the DB recovers.
        modeCache.expiresAt = Date.now() + CACHE_NEGATIVE_TTL_MS
        return modeCache.byEntity
      }
      throw error
    }
  })()

  modeLoad = load
  try {
    return await load
  } finally {
    if (modeLoad === load) modeLoad = null
  }
}

export async function resolveEntityOwnerSecurity(
  entityApiName: string,
): Promise<EntityOwnerSecurityConfig> {
  const configs = await loadOwnerConfigs()
  return (
    configs.get(entityKey(entityApiName)) ?? {
      mode: null,
      inheritOwnerFrom: null,
      readAlsoIf: [],
      readAlsoIfSameRole: false,
      readAlsoIfSameTeam: false,
      filterByUserRegion: false,
    }
  )
}

/** Entity api_names with `backend_config.rowLevelSecurity = "owner"`. */
export async function listOwnerSecuredEntityApiNames(): Promise<string[]> {
  const configs = await loadOwnerConfigs()
  const out: string[] = []
  for (const [apiName, config] of configs) {
    if (config.mode === 'owner') out.push(apiName)
  }
  out.sort()
  return out
}

/**
 * Backend user ids (`owner_id` values) for everyone on the given app role.
 * `roleKey` is `me.roleId` (backend_role_id or app_roles.id text).
 */
export async function listBackendUserIdsForRole(
  roleKey: string,
): Promise<string[]> {
  const key = String(roleKey || '').trim()
  if (!key) return []
  const epoch = await readCacheEpoch('row_level_security')
  if (
    peerIdsCache &&
    peerIdsCache.epoch === epoch &&
    peerIdsCache.byRole.has(key)
  ) {
    const hit = peerIdsCache.byRole.get(key)!
    if (hit.expiresAt > Date.now()) return hit.ids
  }
  try {
    const rows = await query<{ actor_id: string }>(
      `SELECT DISTINCT COALESCE(NULLIF(TRIM(u.backend_user_id), ''), u.id::text) AS actor_id
       FROM public.app_users u
       INNER JOIN public.app_roles r ON r.id = u.role_id
       WHERE (r.backend_role_id = $1 OR r.id::text = $1)
         AND u.is_active = true`,
      [key],
    )
    const ids = rows
      .map((row) => String(row.actor_id || '').trim())
      .filter(Boolean)
    if (!peerIdsCache || peerIdsCache.epoch !== epoch) {
      peerIdsCache = { byRole: new Map(), byTeamUser: new Map(), epoch }
    }
    peerIdsCache.byRole.set(key, {
      ids,
      expiresAt: Date.now() + CACHE_TTL_MS,
    })
    return ids
  } catch (error) {
    console.warn('[rowLevelSecurity] failed to load same-role peers', error)
    return []
  }
}

/**
 * Backend user ids for everyone on any active team that includes `meId`
 * (`me.id` = backend_user_id or app_users.id text).
 */
export async function listBackendUserIdsForMyTeams(
  meId: string,
): Promise<string[]> {
  const key = String(meId || '').trim()
  if (!key) return []
  const epoch = await readCacheEpoch('row_level_security')
  if (
    peerIdsCache &&
    peerIdsCache.epoch === epoch &&
    peerIdsCache.byTeamUser.has(key)
  ) {
    const hit = peerIdsCache.byTeamUser.get(key)!
    if (hit.expiresAt > Date.now()) return hit.ids
  }
  try {
    const rows = await query<{ actor_id: string }>(
      `SELECT DISTINCT COALESCE(NULLIF(TRIM(peer.backend_user_id), ''), peer.id::text) AS actor_id
       FROM public.app_users me_u
       INNER JOIN public.app_team_members my_m ON my_m.user_id = me_u.id
       INNER JOIN public.app_teams t ON t.id = my_m.team_id AND t.is_active = true
       INNER JOIN public.app_team_members peer_m ON peer_m.team_id = my_m.team_id
       INNER JOIN public.app_users peer ON peer.id = peer_m.user_id
       WHERE (me_u.backend_user_id = $1 OR me_u.id::text = $1)
         AND peer.is_active = true`,
      [key],
    )
    const ids = rows
      .map((row) => String(row.actor_id || '').trim())
      .filter(Boolean)
    if (!peerIdsCache || peerIdsCache.epoch !== epoch) {
      peerIdsCache = { byRole: new Map(), byTeamUser: new Map(), epoch }
    }
    peerIdsCache.byTeamUser.set(key, {
      ids,
      expiresAt: Date.now() + CACHE_TTL_MS,
    })
    return ids
  } catch (error) {
    console.warn('[rowLevelSecurity] failed to load team peers', error)
    return []
  }
}

/** Peer owner ids for Teams membership read, or null when the feature does not apply. */
export async function resolveSameTeamPeerIds(
  me: MeUser | null | undefined,
  sameTeamEnabled: boolean,
): Promise<string[] | null> {
  if (!sameTeamEnabled || !me) return null
  const myId = typeof me.id === 'string' ? me.id.trim() : ''
  if (!myId) return null
  const ids = await listBackendUserIdsForMyTeams(myId)
  if (myId && !ids.includes(myId)) return [...ids, myId]
  return ids.length > 0 ? ids : [myId]
}

/** Peer owner ids for same-role read, or null when the feature does not apply. */
export async function resolveSameRolePeerIds(
  me: MeUser | null | undefined,
  sameRoleEnabled: boolean,
): Promise<string[] | null> {
  if (!sameRoleEnabled || !me) return null
  const roleId = typeof me.roleId === 'string' ? me.roleId.trim() : ''
  if (!roleId) return null
  const ids = await listBackendUserIdsForRole(roleId)
  const myId = typeof me.id === 'string' ? me.id.trim() : ''
  if (myId && !ids.includes(myId)) return [...ids, myId]
  return ids
}

/**
 * Resolve backend user ids that may peer-read via `owner_id IN (…)`.
 *
 * Single seam for list/get/related filters. Unions same-role and/or Teams
 * membership when their entity flags are on (additive — do not fork facades).
 *
 * Returns null when no peer source applies (caller falls back to owner = me).
 */
export async function resolveReadPeerOwnerIds(
  me: MeUser | null | undefined,
  config: Pick<
    EntityOwnerSecurityConfig,
    'readAlsoIfSameRole' | 'readAlsoIfSameTeam'
  >,
): Promise<string[] | null> {
  if (!me) return null
  const buckets: string[][] = []
  const sameRole = await resolveSameRolePeerIds(me, config.readAlsoIfSameRole)
  if (sameRole && sameRole.length > 0) buckets.push(sameRole)
  const sameTeam = await resolveSameTeamPeerIds(me, config.readAlsoIfSameTeam)
  if (sameTeam && sameTeam.length > 0) buckets.push(sameTeam)
  if (buckets.length === 0) return null
  const merged = normalizePeerOwnerIds(buckets.flat())
  return merged.length > 0 ? merged : null
}

export async function resolveEntityRowLevelSecurity(
  entityApiName: string,
): Promise<RowLevelSecurityMode> {
  return (await resolveEntityOwnerSecurity(entityApiName)).mode
}

/**
 * Fields required on a loaded row for {@link assertOwnerAccessIfNeeded}.
 * Always fetch these for find-one even when the client omitted them (layout
 * field lists often exclude `owner_id` / read-share FKs).
 */
export async function ownerAccessCheckFields(
  entityApiName: string,
): Promise<string[]> {
  const config = await resolveEntityOwnerSecurity(entityApiName)
  if (config.mode !== 'owner') return [ROW_LOCATION_FIELD]
  const fields = [
    ROW_OWNER_FIELD,
    'user_created',
    ROW_LOCATION_FIELD,
    ...config.readAlsoIf,
  ]
  return Array.from(new Set(fields))
}

/** Parent M2O field used to inherit `owner_id` on create, or null. */
export async function resolveInheritOwnerFrom(
  entityApiName: string,
): Promise<string | null> {
  return (await resolveEntityOwnerSecurity(entityApiName)).inheritOwnerFrom
}

export function isAdminMe(me: MeUser | null | undefined): boolean {
  if (!me) return false
  return Boolean(me.adminAccess || me.roleAdminAccess)
}

/** System callers and admins skip owner filters / asserts. */
export function bypassesRowLevelSecurity(access: RecordAccess): boolean {
  if (isSystemRecordAccess(access)) return true
  return isAdminMe(access.me)
}

export function ownerEqFilter(userId: string): Record<string, unknown> {
  return { [ROW_OWNER_FIELD]: { _eq: userId } }
}

/** Owner OR any readAlsoIf field equals userId (inbox / share reads). */
export function ownerOrShareEqFilter(
  userId: string,
  readAlsoIf: string[] = [],
  options: OwnerShareFilterOptions = {},
): Record<string, unknown> {
  const peerIds = normalizePeerOwnerIds(options.peerOwnerIds)
  const clauses: Record<string, unknown>[] = []
  if (peerIds.length > 0) {
    clauses.push({ [ROW_OWNER_FIELD]: { _in: peerIds } })
  } else {
    clauses.push(ownerEqFilter(userId))
  }
  for (const field of readAlsoIf) {
    clauses.push({ [field]: { _eq: userId } })
  }
  if (clauses.length === 1) return clauses[0]!
  return { _or: clauses }
}

/**
 * AND the owner predicate into an existing Directus-style filter.
 * Empty / null filter → owner-only. Existing filter → `{ _and: [filter, owner] }`.
 */
export function mergeOwnerFilter(
  filter: Record<string, unknown> | null | undefined,
  userId: string,
  readAlsoIf: string[] = [],
  options: OwnerShareFilterOptions = {},
): Record<string, unknown> {
  const owner = ownerOrShareEqFilter(userId, readAlsoIf, options)
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    return owner
  }
  const keys = Object.keys(filter)
  if (!keys.length) return owner
  return { _and: [filter, owner] }
}

/** AND `region_id = regionId` into a filter (fail-closed when region is required). */
export function mergeLocationFilter(
  filter: Record<string, unknown> | null | undefined,
  locationId: string,
): Record<string, unknown> {
  const region = { [ROW_LOCATION_FIELD]: { _eq: locationId } }
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    return region
  }
  const keys = Object.keys(filter)
  if (!keys.length) return region
  return { _and: [filter, region] }
}

export async function entityHasLocationField(
  entityApiName: string,
): Promise<boolean> {
  const promoted = await loadPromotedFields(entityApiName)
  return promoted.some((field) => field.apiName === ROW_LOCATION_FIELD)
}

/**
 * Region filter from verified identity. Fail closed when deny.
 * Admin is not an implicit all-regions bypass.
 */
export async function applyLocationFilterIfNeeded(
  entityApiName: string,
  access: RecordAccess,
  filter: Record<string, unknown> | null | undefined,
): Promise<Record<string, unknown> | null | undefined> {
  if (isSystemRecordAccess(access)) return filter
  if (!(await entityHasLocationField(entityApiName))) return filter
  const me = access.me
  const scope = await resolveLocationScope(me)
  if (scope.mode === 'all') return filter
  if (scope.mode === 'deny' || !scope.locationId) {
    throw new Error(`Permission denied: read on ${entityApiName}`)
  }
  return mergeLocationFilter(filter, scope.locationId)
}

/**
 * After loading a row by id: enforce region scope for non-system callers.
 * No-op when entity has no region_id or caller has access_all_locations.
 */
export async function assertLocationAccessIfNeeded(
  entityApiName: string,
  access: RecordAccess,
  record: Record<string, unknown>,
  action: 'read' | 'update' | 'delete' = 'read',
): Promise<void> {
  if (isSystemRecordAccess(access)) return
  if (!(await entityHasLocationField(entityApiName))) return
  const me = access.me
  if (!me) {
    throw new Error(`Permission denied: ${action} on ${entityApiName}`)
  }
  const scope = await resolveLocationScope(me)
  if (scope.mode === 'all') return
  if (scope.mode === 'deny' || !scope.locationId) {
    throw new Error(`Permission denied: ${action} on ${entityApiName}`)
  }
  assertRecordLocation(me, entityApiName, record, action)
}

/**
 * Related-row region predicate (Directus/Hasura filter shape).
 * null = no region restriction; deny filter when scope is closed.
 */
export async function relatedLocationFilterIfNeeded(
  entityApiName: string,
  me: MeUser | null | undefined,
): Promise<Record<string, unknown> | null> {
  if (!me) return null
  if (!(await entityHasLocationField(entityApiName))) return null
  const scope = await resolveLocationScope(me)
  if (scope.mode === 'all') return null
  if (scope.mode === 'deny' || !scope.locationId) {
    return { [ROW_LOCATION_FIELD]: { _eq: '__rls_deny__' } }
  }
  return { [ROW_LOCATION_FIELD]: { _eq: scope.locationId } }
}

/**
 * Effective region for stamp/filter from verified identity only
 * (`currentLocationId` after applyLocationContext, else `regionId`).
 */
export function readMeLocationId(me: MeUser | null | undefined): string | null {
  if (!me) return null
  const current =
    typeof me.currentLocationId === 'string' ? me.currentLocationId.trim() : ''
  if (current) return current
  const assigned =
    typeof me.locationId === 'string' ? me.locationId.trim() : ''
  return assigned || null
}

export function readRecordLocationId(
  record: Record<string, unknown>,
): string | null {
  return scalarOwnerId(record[ROW_LOCATION_FIELD])
}

/**
 * Require record.region_id === identity region (scoped callers).
 */
export function assertRecordLocation(
  me: MeUser,
  entityApiName: string,
  record: Record<string, unknown>,
  action: 'read' | 'update' | 'delete' = 'read',
): void {
  const myRegion = readMeLocationId(me)
  if (!myRegion) {
    throw new Error(`Permission denied: ${action} on ${entityApiName}`)
  }
  const rowRegion = readRecordLocationId(record)
  if (rowRegion && rowRegion === myRegion) return
  throw new Error(`Permission denied: ${action} on ${entityApiName}`)
}

function scalarOwnerId(value: unknown): string | null {
  if (value == null) return null
  if (typeof value === 'string' || typeof value === 'number') {
    const s = String(value).trim()
    return s || null
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>
    if (obj.id != null) return scalarOwnerId(obj.id)
  }
  return null
}

export function readRecordOwnerId(record: Record<string, unknown>): string | null {
  return (
    scalarOwnerId(record[ROW_OWNER_FIELD]) ??
    // Pre-migration / un-backfilled rows used user_created as owner.
    scalarOwnerId(record.user_created)
  )
}

export function recordMatchesReadShare(
  record: Record<string, unknown>,
  userId: string,
  readAlsoIf: string[],
): boolean {
  for (const field of readAlsoIf) {
    const value = scalarOwnerId(record[field])
    if (value && value === userId) return true
  }
  return false
}

export type AssertRecordOwnerOptions = {
  /** When set, read is allowed if the row owner is in this peer set. */
  peerOwnerIds?: string[] | null
}

/**
 * Throw when a non-admin user does not own the row.
 * Missing / null `owner_id` (and no legacy `user_created`) → denied.
 * For **read**, `readAlsoIf` fields may also grant access (e.g. message.to_user).
 * Optional `peerOwnerIds` grants read when the owner is a resolved peer
 * (same-role / Teams via {@link resolveReadPeerOwnerIds}).
 */
export function assertRecordOwner(
  me: MeUser,
  entityApiName: string,
  record: Record<string, unknown>,
  action: 'read' | 'update' | 'delete' = 'read',
  readAlsoIf: string[] = [],
  options: AssertRecordOwnerOptions = {},
): void {
  if (isAdminMe(me)) return
  const myId = typeof me.id === 'string' ? me.id.trim() : ''
  if (!myId) {
    throw new Error(`Permission denied: ${action} on ${entityApiName}`)
  }
  const ownerId = readRecordOwnerId(record)
  if (ownerId && ownerId === myId) return
  if (action === 'read' && recordMatchesReadShare(record, myId, readAlsoIf)) {
    return
  }
  if (action === 'read' && ownerId) {
    const peers = normalizePeerOwnerIds(options.peerOwnerIds)
    if (peers.includes(ownerId)) return
  }
  throw new Error(`Permission denied: ${action} on ${entityApiName}`)
}

async function roleBypassesOwnerForAction(
  me: MeUser | null | undefined,
  entityApiName: string,
  action: 'read' | 'update' | 'delete',
): Promise<boolean> {
  if (!me) return false
  const scope = await resolveRoleOwnerBypass(me, entityApiName)
  if (action === 'read') return scope.viewAll
  return scope.modifyAll
}

/**
 * When entity is owner-secured and caller is a non-admin user without View All,
 * return a filter that restricts to their rows. Always applies region scope when
 * the entity has `region_id` (admins still need access_all_locations).
 */
export async function applyOwnerFilterIfNeeded(
  entityApiName: string,
  access: RecordAccess,
  filter: Record<string, unknown> | null | undefined,
): Promise<Record<string, unknown> | null | undefined> {
  let next = await applyLocationFilterIfNeeded(entityApiName, access, filter)
  if (bypassesRowLevelSecurity(access)) return next
  const mode = await resolveEntityRowLevelSecurity(entityApiName)
  if (mode !== 'owner') return next
  if (await roleBypassesOwnerForAction(access.me, entityApiName, 'read')) {
    return next
  }
  const me = access.me
  const myId = me && typeof me.id === 'string' ? me.id.trim() : ''
  if (!myId) {
    throw new Error(`Permission denied: read on ${entityApiName}`)
  }
  const config = await resolveEntityOwnerSecurity(entityApiName)
  const peerOwnerIds = await resolveReadPeerOwnerIds(me, config)
  return mergeOwnerFilter(next, myId, config.readAlsoIf, { peerOwnerIds })
}

/**
 * After loading a row by id: enforce region (always) then owner mode.
 * Region is checked before owner bypass so Modify-all / admin cannot cross regions.
 * Owner no-op when entity is not owner-secured, caller is admin/system, or role has
 * View All (read) / Modify All (update|delete).
 */
export async function assertOwnerAccessIfNeeded(
  entityApiName: string,
  access: RecordAccess,
  record: Record<string, unknown>,
  action: 'read' | 'update' | 'delete' = 'read',
): Promise<void> {
  if (isSystemRecordAccess(access)) return
  await assertLocationAccessIfNeeded(entityApiName, access, record, action)
  if (bypassesRowLevelSecurity(access)) return
  const mode = await resolveEntityRowLevelSecurity(entityApiName)
  if (mode !== 'owner') return
  if (await roleBypassesOwnerForAction(access.me, entityApiName, action)) {
    return
  }
  const me = access.me
  if (!me) {
    throw new Error(`Permission denied: ${action} on ${entityApiName}`)
  }
  const config = await resolveEntityOwnerSecurity(entityApiName)
  const readAlsoIf = action === 'read' ? config.readAlsoIf : []
  const peerOwnerIds =
    action === 'read' ? await resolveReadPeerOwnerIds(me, config) : null
  assertRecordOwner(me, entityApiName, record, action, readAlsoIf, {
    peerOwnerIds,
  })
}

/**
 * Owner + region predicate for nested/related queries (M2O EXISTS, Hasura search).
 * Returns null when no restriction applies (no me, RLS off + all-regions).
 * Returns an impossible filter when the caller has no usable id / region deny.
 */
export async function relatedOwnerFilterIfNeeded(
  entityApiName: string,
  me: MeUser | null | undefined,
): Promise<Record<string, unknown> | null> {
  let ownerPart: Record<string, unknown> | null = null
  if (me && !isAdminMe(me)) {
    const mode = await resolveEntityRowLevelSecurity(entityApiName)
    if (mode === 'owner' && !(await roleBypassesOwnerForAction(me, entityApiName, 'read'))) {
      const myId = typeof me.id === 'string' ? me.id.trim() : ''
      if (!myId) {
        ownerPart = { [ROW_OWNER_FIELD]: { _eq: '__rls_deny__' } }
      } else {
        const config = await resolveEntityOwnerSecurity(entityApiName)
        const peerOwnerIds = await resolveReadPeerOwnerIds(me, config)
        ownerPart = ownerOrShareEqFilter(myId, config.readAlsoIf, { peerOwnerIds })
      }
    }
  }
  const regionPart = await relatedLocationFilterIfNeeded(entityApiName, me)
  if (ownerPart && regionPart) return { _and: [ownerPart, regionPart] }
  return ownerPart ?? regionPart
}

const RELATED_OWNER_FILTER_MAX_DEPTH = 8

function isPlainFilterObject(
  value: unknown,
): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** Comparison ops (`_eq`, `_gt`, …) — not logical wrappers. */
function isComparisonFilterObject(value: unknown): boolean {
  if (!isPlainFilterObject(value)) return false
  const keys = Object.keys(value)
  if (!keys.length) return false
  return keys.every(
    (key) =>
      key.startsWith('_') &&
      key !== '_and' &&
      key !== '_or' &&
      key !== '_not' &&
      key !== '_some' &&
      key !== '_none',
  )
}

async function relatedEntityForFilterHop(
  entity: string,
  field: string,
): Promise<string | null> {
  const key = String(field || '')
    .trim()
    .toLowerCase()
  if (!key) return null
  const m2o = (await loadM2ORelations(entity)).find(
    (rel) => rel.fieldApiName.trim().toLowerCase() === key,
  )
  if (m2o?.relatedEntityApiName) return m2o.relatedEntityApiName
  const o2m = (await loadO2MRelations(entity)).find(
    (rel) => rel.fieldApiName.trim().toLowerCase() === key,
  )
  return o2m?.junctionEntityApiName ?? null
}

/**
 * Fail closed for backends that cannot AND a related-row owner predicate into
 * nested/dotted filters (Directus GraphQL). Throws when a hop targets an
 * owner-secured related entity that would need {@link relatedOwnerFilterIfNeeded}.
 * Admins / View all / RLS-off related entities are allowed.
 */
export async function assertRelatedOwnerFilterHopsSupported(
  entityApiName: string,
  filter: unknown,
  me: MeUser | null | undefined,
  depth = 0,
): Promise<void> {
  if (depth > RELATED_OWNER_FILTER_MAX_DEPTH) return
  if (Array.isArray(filter)) {
    for (const item of filter) {
      await assertRelatedOwnerFilterHopsSupported(
        entityApiName,
        item,
        me,
        depth + 1,
      )
    }
    return
  }
  if (!isPlainFilterObject(filter)) return

  for (const [key, value] of Object.entries(filter)) {
    if (key === '_and' || key === '_or' || key === '_not') {
      await assertRelatedOwnerFilterHopsSupported(
        entityApiName,
        value,
        me,
        depth + 1,
      )
      continue
    }
    if (key.startsWith('_')) continue

    if (key.includes('.')) {
      const [root, ...rest] = key
        .split('.')
        .map((part) => part.trim())
        .filter(Boolean)
      if (!root || !rest.length) continue
      const related = await relatedEntityForFilterHop(entityApiName, root)
      if (!related) continue
      const ownerFilter = await relatedOwnerFilterIfNeeded(related, me)
      if (ownerFilter) {
        throw new Error(
          `Permission denied: related owner row security cannot be applied on Directus filters for ${related}`,
        )
      }
      if (rest.length === 1 && isComparisonFilterObject(value)) continue
      await assertRelatedOwnerFilterHopsSupported(
        related,
        rest.length === 1 ? value : { [rest.join('.')]: value },
        me,
        depth + 1,
      )
      continue
    }

    if (!isPlainFilterObject(value) || isComparisonFilterObject(value)) continue

    const nested: Record<string, unknown> = {}
    for (const [childKey, childValue] of Object.entries(value)) {
      if (childKey === '_some' || childKey === '_none') {
        if (isPlainFilterObject(childValue)) Object.assign(nested, childValue)
      } else if (!childKey.startsWith('_')) {
        nested[childKey] = childValue
      }
    }
    if (!Object.keys(nested).length) continue
    const related = await relatedEntityForFilterHop(entityApiName, key)
    if (!related) continue
    const ownerFilter = await relatedOwnerFilterIfNeeded(related, me)
    if (ownerFilter) {
      throw new Error(
        `Permission denied: related owner row security cannot be applied on Directus filters for ${related}`,
      )
    }
    await assertRelatedOwnerFilterHopsSupported(
      related,
      nested,
      me,
      depth + 1,
    )
  }
}

/**
 * SQL AND-fragment for a related-table alias (`r.owner_id = $n` AND region).
 * `ownerColumnExpr` must already be a safe identifier/expression (not user input).
 * When `readAlsoIf` is set, OR those columns on the same alias (`r.to_user = $n`).
 * Peer read ORs `owner_id = ANY(peerOwnerIds)` (same-role / Teams).
 * Region is ANDed for scoped callers (admins still need access_all_locations).
 */
export async function relatedOwnerSqlIfNeeded(
  entityApiName: string,
  me: MeUser | null | undefined,
  ownerColumnExpr: string,
  paramIndex: number,
  tableAlias = 'r',
): Promise<{ sql: string; params: unknown[] } | null> {
  if (!me) return null

  const andParts: string[] = []
  const params: unknown[] = []
  let nextParam = paramIndex

  if (!isAdminMe(me)) {
    const config = await resolveEntityOwnerSecurity(entityApiName)
    if (
      config.mode === 'owner' &&
      !(await roleBypassesOwnerForAction(me, entityApiName, 'read'))
    ) {
      const myId = typeof me.id === 'string' ? me.id.trim() : ''
      if (!myId) return { sql: 'FALSE', params: [] }
      const peerOwnerIds = await resolveReadPeerOwnerIds(me, config)
      const ownerParts: string[] = []
      if (peerOwnerIds && peerOwnerIds.length > 0) {
        ownerParts.push(`(${ownerColumnExpr}) = ANY($${nextParam}::text[])`)
        params.push(peerOwnerIds)
        nextParam += 1
      } else {
        ownerParts.push(`(${ownerColumnExpr}) = $${nextParam}`)
        params.push(myId)
        nextParam += 1
      }
      if (config.readAlsoIf.length) {
        const shareParam = nextParam
        params.push(myId)
        nextParam += 1
        for (const field of config.readAlsoIf) {
          ownerParts.push(`(${tableAlias}.${field}) = $${shareParam}`)
        }
      }
      andParts.push(
        ownerParts.length === 1 ? ownerParts[0]! : `(${ownerParts.join(' OR ')})`,
      )
    }
  }

  if (await entityHasLocationField(entityApiName)) {
    const scope = await resolveLocationScope(me)
    if (scope.mode === 'deny' || (scope.mode === 'scoped' && !scope.locationId)) {
      return { sql: 'FALSE', params: [] }
    }
    if (scope.mode === 'scoped' && scope.locationId) {
      andParts.push(`(${tableAlias}.${ROW_LOCATION_FIELD})::text = $${nextParam}`)
      params.push(scope.locationId)
      nextParam += 1
    }
  }

  if (!andParts.length) return null
  return {
    sql: andParts.length === 1 ? andParts[0]! : `(${andParts.join(' AND ')})`,
    params,
  }
}

/**
 * AND related-row owner+region predicates into nested M2O/O2M filter hops
 * (Hasura GraphQL where). Prevents related-field filters from oracling across
 * regions or owners.
 */
export async function injectRelatedRowSecurityIntoFilter(
  entityApiName: string,
  filter: unknown,
  me: MeUser | null | undefined,
  depth = 0,
): Promise<unknown> {
  if (!me || depth > RELATED_OWNER_FILTER_MAX_DEPTH) return filter
  if (Array.isArray(filter)) {
    const out: unknown[] = []
    for (const item of filter) {
      out.push(
        await injectRelatedRowSecurityIntoFilter(
          entityApiName,
          item,
          me,
          depth + 1,
        ),
      )
    }
    return out
  }
  if (!isPlainFilterObject(filter)) return filter

  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(filter)) {
    if (key === '_and' || key === '_or' || key === '_not') {
      out[key] = await injectRelatedRowSecurityIntoFilter(
        entityApiName,
        value,
        me,
        depth + 1,
      )
      continue
    }
    if (key.startsWith('_')) {
      out[key] = value
      continue
    }

    if (key.includes('.')) {
      const [root, ...rest] = key
        .split('.')
        .map((part) => part.trim())
        .filter(Boolean)
      if (!root || !rest.length) {
        out[key] = value
        continue
      }
      const related = await relatedEntityForFilterHop(entityApiName, root)
      if (!related) {
        out[key] = value
        continue
      }
      const nestedRaw =
        rest.length === 1 ? { [rest[0]!]: value } : { [rest.join('.')]: value }
      const nestedSecured = await injectRelatedRowSecurityIntoFilter(
        related,
        nestedRaw,
        me,
        depth + 1,
      )
      const rowSec = await relatedOwnerFilterIfNeeded(related, me)
      const nestedWithSec =
        rowSec && isPlainFilterObject(nestedSecured)
          ? { _and: [nestedSecured, rowSec] }
          : nestedSecured
      out[root] = nestedWithSec
      continue
    }

    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      !isComparisonFilterObject(value)
    ) {
      const related = await relatedEntityForFilterHop(entityApiName, key)
      if (related) {
        const nestedSecured = await injectRelatedRowSecurityIntoFilter(
          related,
          value,
          me,
          depth + 1,
        )
        const rowSec = await relatedOwnerFilterIfNeeded(related, me)
        out[key] =
          rowSec && isPlainFilterObject(nestedSecured)
            ? { _and: [nestedSecured, rowSec] }
            : nestedSecured
        continue
      }
    }

    out[key] = value
  }
  return out
}
