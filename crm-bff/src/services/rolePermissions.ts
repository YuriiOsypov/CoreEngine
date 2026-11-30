import { query, withTransaction } from '../db/pool.js'
import { PASSWORD_CHANGE_REQUIRED } from '../auth/accessGuards.js'
import { applyRolePreview } from '../auth/rolePreview.js'
import { applyRegionContext } from '../auth/regionContext.js'
import { fetchMe, type MeUser } from '../adapters/usersAdapter.js'
import { REGISTRY_PLATFORM_ENTITIES } from '../schema/platformEntities.js'
import { isUsersAssetCollection } from '../users/userNames.js'
import {
  clampSensitivity,
  clearFieldSecurityCache,
  MAX_SENSITIVITY,
} from './fieldSecurity.js'

// Entity checks resolve the role and the matrix row in one statement.
// `me.roleId` is either app_roles.backend_role_id or app_roles.id::text.

export type PermissionAction = 'create' | 'read' | 'update' | 'delete' | 'import' | 'export'

/**
 * Objects hidden from the role permission matrix (platform + internal app
 * collections that are not day-to-day CRM CRUD targets).
 */
export const ROLE_PERMISSION_EXCLUDED_ENTITIES = new Set<string>([
  ...REGISTRY_PLATFORM_ENTITIES,
  'doc_template',
  'doc_template_snapshot',
  'doc_value',
  'doc_value_set',
  'languages',
])

function excludedEntityNames(): string[] {
  return [...ROLE_PERMISSION_EXCLUDED_ENTITIES]
}

export interface RolePermissionRow {
  entityApiName: string
  canCreate: boolean
  canRead: boolean
  canUpdate: boolean
  canDelete: boolean
  canImport: boolean
  canExport: boolean
  /**
   * Bypass owner row security for reads (list/get/aggregate).
   * Still requires can_read. Modify All implies View All.
   */
  canViewAll: boolean
  /**
   * Bypass owner row security for update/delete/restore.
   * Still requires can_update / can_delete. Implies canViewAll for RLS.
   */
  canModifyAll: boolean
  /** Highest fields.sensitivity tier this role may read (0 = none). */
  maxReadSensitivity: number
  /** Highest fields.sensitivity tier this role may edit; never above read. */
  maxEditSensitivity: number
}

export interface RolePermissionInput {
  entityApiName: string
  canCreate: boolean
  canRead: boolean
  canUpdate: boolean
  canDelete: boolean
  canImport: boolean
  canExport: boolean
  canViewAll?: boolean | null
  canModifyAll?: boolean | null
  maxReadSensitivity?: number | null
  maxEditSensitivity?: number | null
}

/** Owner-RLS bypass flags for a role on one entity. */
export type RoleOwnerBypass = {
  viewAll: boolean
  modifyAll: boolean
}

const OWNER_BYPASS_CACHE_TTL_MS = 30_000
const ownerBypassCache = new Map<
  string,
  { byEntity: Map<string, RoleOwnerBypass>; expiresAt: number }
>()

export function clearRoleOwnerBypassCache(): void {
  ownerBypassCache.clear()
}

/** Admin-equivalent matrix row (full CRUD, every sensitivity tier). */
export function fullAccessPermissionRow(entityApiName: string): RolePermissionRow {
  return {
    entityApiName,
    canCreate: true,
    canRead: true,
    canUpdate: true,
    canDelete: true,
    canImport: true,
    canExport: true,
    canViewAll: true,
    canModifyAll: true,
    maxReadSensitivity: MAX_SENSITIVITY,
    maxEditSensitivity: MAX_SENSITIVITY,
  }
}

/** Resolve app_roles.id from me.roleId (backend_role_id or uuid). */
export async function resolveAppRoleId(
  roleRef: string | null | undefined,
): Promise<string | null> {
  const raw = String(roleRef || '').trim()
  if (!raw) return null
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_roles
     WHERE backend_role_id = $1 OR id::text = $1
     LIMIT 1`,
    [raw],
  )
  return rows[0]?.id ?? null
}

export async function listRolePermissions(
  roleId: string,
): Promise<RolePermissionRow[]> {
  const appRoleId = await resolveAppRoleId(roleId)
  if (!appRoleId) return []

  const rows = await query<{
    entity_api_name: string
    can_create: boolean
    can_read: boolean
    can_update: boolean
    can_delete: boolean
    can_import: boolean
    can_export: boolean
    can_view_all: boolean
    can_modify_all: boolean
    max_read_sensitivity: number | null
    max_edit_sensitivity: number | null
  }>(
    `SELECT entity_api_name, can_create, can_read, can_update, can_delete,
            can_import, can_export, can_view_all, can_modify_all,
            max_read_sensitivity, max_edit_sensitivity
     FROM public.role_permissions
     WHERE role_id = $1::uuid
     ORDER BY entity_api_name ASC`,
    [appRoleId],
  )

  return rows.map((row) => {
    const canModifyAll = Boolean(row.can_modify_all)
    return {
      entityApiName: row.entity_api_name,
      canCreate: Boolean(row.can_create),
      canRead: Boolean(row.can_read),
      canUpdate: Boolean(row.can_update),
      canDelete: Boolean(row.can_delete),
      canImport: Boolean(row.can_import),
      canExport: Boolean(row.can_export),
      canViewAll: canModifyAll || Boolean(row.can_view_all),
      canModifyAll,
      maxReadSensitivity: clampSensitivity(row.max_read_sensitivity),
      maxEditSensitivity: clampSensitivity(row.max_edit_sensitivity),
    }
  })
}

/** Replace all permissions for a role (full matrix upsert). */
export async function replaceRolePermissions(
  roleId: string,
  permissions: RolePermissionInput[],
): Promise<RolePermissionRow[]> {
  const appRoleId = await resolveAppRoleId(roleId)
  if (!appRoleId) throw new Error(`Role not found: ${roleId}`)

  const cleaned = permissions
    .map((row) => {
      const maxRead = clampSensitivity(row.maxReadSensitivity)
      const canModifyAll = Boolean(row.canModifyAll)
      return {
        entityApiName: String(row.entityApiName || '').trim(),
        canCreate: Boolean(row.canCreate),
        canRead: Boolean(row.canRead),
        canUpdate: Boolean(row.canUpdate),
        canDelete: Boolean(row.canDelete),
        canImport: Boolean(row.canImport),
        canExport: Boolean(row.canExport),
        canModifyAll,
        canViewAll: canModifyAll || Boolean(row.canViewAll),
        maxReadSensitivity: maxRead,
        maxEditSensitivity: Math.min(clampSensitivity(row.maxEditSensitivity), maxRead),
      }
    })
    .filter(
      (row) =>
        row.entityApiName && !ROLE_PERMISSION_EXCLUDED_ENTITIES.has(row.entityApiName),
    )

  const excluded = excludedEntityNames()
  await withTransaction(async (tx) => {
    await tx(
      `DELETE FROM public.role_permissions
       WHERE role_id = $1::uuid
         AND NOT (entity_api_name = ANY($2::text[]))`,
      [appRoleId, excluded],
    )

    for (const row of cleaned) {
      // Skip empty rows (no access) — absence means deny.
      if (
        !row.canCreate &&
        !row.canRead &&
        !row.canUpdate &&
        !row.canDelete &&
        !row.canImport &&
        !row.canExport &&
        !row.canViewAll &&
        !row.canModifyAll
      ) {
        continue
      }
      await tx(
        `INSERT INTO public.role_permissions (
           role_id, entity_api_name, can_create, can_read, can_update, can_delete,
           can_import, can_export, can_view_all, can_modify_all,
           max_read_sensitivity, max_edit_sensitivity
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          appRoleId,
          row.entityApiName,
          row.canCreate,
          row.canRead,
          row.canUpdate,
          row.canDelete,
          row.canImport,
          row.canExport,
          row.canViewAll,
          row.canModifyAll,
          row.maxReadSensitivity,
          row.maxEditSensitivity,
        ],
      )
    }
  })
  clearFieldSecurityCache()
  clearRoleOwnerBypassCache()

  return listRolePermissions(appRoleId)
}

/** Seed full CRUD for every non-platform entity (used when creating a role). */
export async function seedFullPermissionsForRole(roleId: string): Promise<void> {
  const appRoleId = await resolveAppRoleId(roleId)
  if (!appRoleId) return
  const excluded = excludedEntityNames()
  await query(
    `INSERT INTO public.role_permissions (
       role_id, entity_api_name, can_create, can_read, can_update, can_delete,
       can_import, can_export
     )
     SELECT $1::uuid, e.api_name, true, true, true, true, true, true
     FROM public.entities e
     WHERE e.deleted_at IS NULL
       AND upper(COALESCE(e.backend_target, '')) <> 'PLATFORM'
       AND NOT (e.api_name = ANY($2::text[]))
       AND COALESCE((e.backend_config->>'internal')::boolean, false) = false
     ON CONFLICT (role_id, entity_api_name) DO NOTHING`,
    [appRoleId, excluded],
  )
}

/**
 * After full_pack seed, set View all / Modify all on selected entities
 * (domain packs: Sales Manager sees every rep’s owned rows).
 */
export async function setRoleOwnerBypassOnEntities(
  roleId: string,
  options: {
    canViewAllOn?: string[] | null
    canModifyAllOn?: string[] | null
  },
): Promise<void> {
  const appRoleId = await resolveAppRoleId(roleId)
  if (!appRoleId) return

  const modifyAll = [
    ...new Set(
      (options.canModifyAllOn ?? [])
        .map((name) => String(name || '').trim().toLowerCase())
        .filter(Boolean),
    ),
  ]
  const viewAll = [
    ...new Set([
      ...modifyAll,
      ...(options.canViewAllOn ?? [])
        .map((name) => String(name || '').trim().toLowerCase())
        .filter(Boolean),
    ]),
  ]
  if (!viewAll.length && !modifyAll.length) return

  for (const entityApiName of viewAll) {
    const canModifyAll = modifyAll.includes(entityApiName)
    await query(
      `UPDATE public.role_permissions
       SET can_view_all = true,
           can_modify_all = $3,
           updated_at = now()
       WHERE role_id = $1::uuid
         AND entity_api_name = $2`,
      [appRoleId, entityApiName, canModifyAll],
    )
  }
  clearRoleOwnerBypassCache()
}

export async function isRoleAdmin(roleRef: string | null | undefined): Promise<boolean> {
  const raw = String(roleRef || '').trim()
  if (!raw) return false
  const rows = await query<{ is_admin: boolean }>(
    `SELECT COALESCE(is_admin, false) AS is_admin
     FROM public.app_roles
     WHERE backend_role_id = $1 OR id::text = $1
     LIMIT 1`,
    [raw],
  )
  return Boolean(rows[0]?.is_admin)
}

type PermissionFlags = {
  canCreate: boolean
  canRead: boolean
  canUpdate: boolean
  canDelete: boolean
  canImport: boolean
  canExport: boolean
}

export type EntityPermissionOptions = {
  /** Required for non-admin self-update on `users`. */
  recordId?: string | null
}

/** True when `recordId` is this caller's app_users row (id or backend_user_id). */
export async function userRecordMatchesMe(
  me: MeUser,
  recordId: string,
): Promise<boolean> {
  const meId = String(me.id || '').trim()
  const target = String(recordId || '').trim()
  if (!meId || !target) return false
  if (meId === target) return true
  const rows = await query<{ ok: number }>(
    `SELECT 1 AS ok
     FROM public.app_users
     WHERE (backend_user_id = $1 OR id::text = $1)
       AND (backend_user_id = $2 OR id::text = $2)
     LIMIT 1`,
    [meId, target],
  )
  return Boolean(rows[0])
}

/**
 * One round trip: match app_roles by backend_role_id or id, then the matrix row.
 * Missing role and missing row both return null (deny).
 */
async function loadPermissionFlags(
  roleRef: string | null | undefined,
  entityApiName: string,
): Promise<PermissionFlags | null> {
  const raw = String(roleRef || '').trim()
  if (!raw) return null
  const rows = await query<{
    can_create: boolean
    can_read: boolean
    can_update: boolean
    can_delete: boolean
    can_import: boolean
    can_export: boolean
  }>(
    `SELECT p.can_create, p.can_read, p.can_update, p.can_delete,
            p.can_import, p.can_export
     FROM public.app_roles r
     JOIN public.role_permissions p ON p.role_id = r.id
     WHERE (r.backend_role_id = $1 OR r.id::text = $1)
       AND p.entity_api_name = $2
     LIMIT 1`,
    [raw, entityApiName],
  )
  const row = rows[0]
  if (!row) return null
  return {
    canCreate: Boolean(row.can_create),
    canRead: Boolean(row.can_read),
    canUpdate: Boolean(row.can_update),
    canDelete: Boolean(row.can_delete),
    canImport: Boolean(row.can_import),
    canExport: Boolean(row.can_export),
  }
}

function entityScopeKey(entity: string): string {
  return String(entity || '')
    .trim()
    .toLowerCase()
}

/**
 * View All / Modify All for owner RLS. Admins are handled by callers.
 * Cached briefly per role; cleared when the matrix is saved.
 */
export async function resolveRoleOwnerBypass(
  me: MeUser | null | undefined,
  entityApiName: string,
): Promise<RoleOwnerBypass> {
  const none: RoleOwnerBypass = { viewAll: false, modifyAll: false }
  if (!me?.id || me.adminAccess || me.roleAdminAccess) {
    return { viewAll: true, modifyAll: true }
  }
  const roleRef = String(me.roleId || '').trim()
  const entity = String(entityApiName || '').trim()
  if (!roleRef || !entity) return none

  const cached = ownerBypassCache.get(roleRef)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.byEntity.get(entityScopeKey(entity)) ?? none
  }

  try {
    const rows = await query<{
      entity_api_name: string
      can_view_all: boolean
      can_modify_all: boolean
    }>(
      `SELECT p.entity_api_name, p.can_view_all, p.can_modify_all
       FROM public.app_roles r
       JOIN public.role_permissions p ON p.role_id = r.id
       WHERE r.backend_role_id = $1 OR r.id::text = $1`,
      [roleRef],
    )
    const byEntity = new Map<string, RoleOwnerBypass>()
    for (const row of rows) {
      const modifyAll = Boolean(row.can_modify_all)
      byEntity.set(entityScopeKey(row.entity_api_name), {
        modifyAll,
        viewAll: modifyAll || Boolean(row.can_view_all),
      })
    }
    ownerBypassCache.set(roleRef, {
      byEntity,
      expiresAt: Date.now() + OWNER_BYPASS_CACHE_TTL_MS,
    })
    return byEntity.get(entityScopeKey(entity)) ?? none
  } catch (error) {
    // Pre-migration DBs lack the columns — treat as no bypass.
    if ((error as { code?: string } | null)?.code === '42703') return none
    throw error
  }
}

/**
 * Enforce collection CRUD for an already-verified user (no JWT re-fetch).
 * Admins bypass. Matrix-excluded collections (docs, Setting, user_setting, …)
 * are **admin-only** — no authenticated read bypass (avoids leaking generated
 * document payloads / org settings). users/roles remain authenticated-read for
 * pickers. File bytes / metadata use parent ACL (`fileAccess.ts`) or an
 * explicit matrix row — never a blanket authenticated `files` browse.
 * Missing permission row = deny. Admin flags must come from `fetchMe` / DB.
 */
export async function assertMeEntityPermission(
  me: MeUser | null | undefined,
  entityApiName: string,
  action: PermissionAction,
  options?: EntityPermissionOptions,
): Promise<MeUser> {
  const entity = String(entityApiName || '').trim()
  if (!entity) throw new Error('entity is required')
  if (!me?.id) {
    throw new Error(`Permission denied: ${action} on ${entity}`)
  }
  // Forced password change applies to everyone (including admins) until cleared.
  if (me.mustChangePassword) {
    throw new Error(PASSWORD_CHANGE_REQUIRED)
  }
  // roleAdminAccess is loaded from app_roles.is_admin in postgresFetchMe —
  // no second isRoleAdmin query needed here.
  if (me.adminAccess || me.roleAdminAccess) return me

  // Platform / document / settings objects: admin only (all actions).
  if (ROLE_PERMISSION_EXCLUDED_ENTITIES.has(entity)) {
    throw new Error(`Permission denied: ${action} on ${entity}`)
  }

  // Picker assets: authenticated read only for users/roles/regions (writes need matrix).
  // `files` is intentionally excluded — list/browse needs matrix can_read or
  // dedicated assertFileReadable / recordFiles (parent) paths.
  if (
    action === 'read' &&
    (entity === 'users' || entity === 'roles' || entity === 'regions')
  ) {
    return me
  }

  // User profile: any authenticated user may update their own record.
  if (action === 'update' && isUsersAssetCollection(entity)) {
    const recordId = String(options?.recordId || '').trim()
    if (recordId && (await userRecordMatchesMe(me, recordId))) return me
    throw new Error(`Permission denied: ${action} on ${entity}`)
  }

  const flags = await loadPermissionFlags(me.roleId, entity)
  const allowed = flags
    ? action === 'create'
      ? flags.canCreate
      : action === 'read'
        ? flags.canRead
        : action === 'update'
          ? flags.canUpdate
          : action === 'delete'
            ? flags.canDelete
            : action === 'import'
              ? flags.canImport
              : flags.canExport
    : false

  if (!allowed) {
    throw new Error(`Permission denied: ${action} on ${entity}`)
  }
  return me
}

/**
 * Entities whose records `me` may read, or null when unrestricted (admin).
 * Mirrors assertMeEntityPermission: matrix can_read rows + picker assets.
 */
export async function readableEntityNames(me: MeUser): Promise<Set<string> | null> {
  if (me.adminAccess || me.roleAdminAccess) return null
  const out = new Set<string>(['users', 'roles', 'regions'])
  const roleRef = String(me.roleId || '').trim()
  if (!roleRef) return out
  const rows = await query<{ entity_api_name: string }>(
    `SELECT p.entity_api_name
     FROM public.app_roles r
     JOIN public.role_permissions p ON p.role_id = r.id
     WHERE (r.backend_role_id = $1 OR r.id::text = $1)
       AND p.can_read = true`,
    [roleRef],
  )
  for (const row of rows) {
    if (!ROLE_PERMISSION_EXCLUDED_ENTITIES.has(row.entity_api_name)) {
      out.add(row.entity_api_name)
    }
  }
  return out
}

/**
 * Schema visibility for non-admins: readable entities plus the metadata of
 * entities they reference (M2O targets need display templates / pickers).
 * Returns null when unrestricted (admin).
 */
export async function visibleSchemaEntityNames(me: MeUser): Promise<Set<string> | null> {
  const readable = await readableEntityNames(me)
  if (!readable) return null
  const related = await query<{ api_name: string }>(
    `SELECT DISTINCT target.api_name
     FROM public.relations r
     JOIN public.entities src ON src.id = r.entity_id
     JOIN public.entities target
       ON target.id = r.related_entity_id OR target.id = r.junction_entity_id
       OR target.id = ANY(COALESCE(r.allowed_entity_ids, '{}'::uuid[]))
     WHERE src.api_name = ANY($1::text[])
       AND src.deleted_at IS NULL
       AND target.deleted_at IS NULL
       AND upper(COALESCE(target.backend_target, '')) <> 'PLATFORM'
       AND COALESCE((target.backend_config->>'internal')::boolean, false) = false
       AND NOT (target.api_name = ANY($2::text[]))`,
    [[...readable], excludedEntityNames()],
  )
  const visible = new Set(readable)
  for (const row of related) visible.add(row.api_name)
  return visible
}

/**
 * Enforce collection CRUD for the authenticated user.
 * Admins bypass. Missing permission row = deny.
 */
export async function assertEntityPermission(
  ctx:
    | {
        authorization: string | null
        rolePreview?: string | null
        regionId?: string | null
      }
    | undefined,
  entityApiName: string,
  action: PermissionAction,
  options?: EntityPermissionOptions,
): Promise<MeUser> {
  const me = await fetchMe({ authorization: ctx?.authorization ?? null })
  const effective = await applyRolePreview(me, ctx?.rolePreview)
  const withRegion = await applyRegionContext(effective, ctx?.regionId)
  return assertMeEntityPermission(withRegion, entityApiName, action, options)
}

/** Entities list for permission matrix UI (excludes PLATFORM / system objects). */
export async function listPermissionEntities(): Promise<
  Array<{ apiName: string; label: string; hidden: boolean }>
> {
  const excluded = excludedEntityNames()
  const rows = await query<{
    api_name: string
    label: string
    hidden: boolean
  }>(
    `SELECT api_name, label, hidden
     FROM public.entities
     WHERE deleted_at IS NULL
       AND upper(COALESCE(backend_target, '')) <> 'PLATFORM'
       AND NOT (api_name = ANY($1::text[]))
       AND COALESCE((backend_config->>'internal')::boolean, false) = false
     ORDER BY label ASC, api_name ASC`,
    [excluded],
  )
  return rows.map((row) => ({
    apiName: row.api_name,
    label: row.label,
    hidden: Boolean(row.hidden),
  }))
}
