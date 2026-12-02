import { randomUUID } from 'node:crypto'
import { query } from '../db/pool.js'
import {
  hashPasswordForUser,
  invalidateAccessTokensForUser,
  revokeAllRefreshTokensForUser,
} from '../auth/localAuth.js'
import { seedFullPermissionsForRole } from './rolePermissions.js'
import { assertRegionExists } from './regionAdminService.js'
import { listActiveRegionIds } from '../auth/regionContext.js'
import { clearRowLevelSecurityCache } from './rowLevelSecurity.js'

export interface AppRoleAdmin {
  id: string
  name: string
  isAdmin: boolean
  canAuthorReports: boolean
  backendRoleId: string | null
  userCount: number
}

export interface AppUserAdmin {
  id: string
  backendUserId: string | null
  email: string | null
  firstName: string | null
  lastName: string | null
  roleId: string | null
  roleName: string | null
  regionId: string | null
  regionName: string | null
  accessAllRegions: boolean
  isActive: boolean
  hasPassword: boolean
}

export interface CreateAppRoleInput {
  name: string
  isAdmin?: boolean | null
  canAuthorReports?: boolean | null
}

export interface UpdateAppRoleInput {
  name?: string | null
  isAdmin?: boolean | null
  canAuthorReports?: boolean | null
}

export interface CreateAppUserInput {
  email: string
  firstName?: string | null
  lastName?: string | null
  roleId?: string | null
  regionId?: string | null
  accessAllRegions?: boolean | null
  password?: string | null
  isActive?: boolean | null
}

export interface UpdateAppUserInput {
  email?: string | null
  firstName?: string | null
  lastName?: string | null
  roleId?: string | null
  regionId?: string | null
  accessAllRegions?: boolean | null
  isActive?: boolean | null
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function normalizeName(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  const trimmed = String(value).trim()
  return trimmed || null
}

export async function listAppRolesAdmin(): Promise<AppRoleAdmin[]> {
  const rows = await query<{
    id: string
    name: string
    is_admin: boolean
    can_author_reports: boolean
    backend_role_id: string | null
    user_count: string
  }>(
    `SELECT
       r.id::text AS id,
       r.name,
       COALESCE(r.is_admin, false) AS is_admin,
       COALESCE(r.can_author_reports, false) AS can_author_reports,
       r.backend_role_id,
       COUNT(u.id)::text AS user_count
     FROM public.app_roles r
     LEFT JOIN public.app_users u ON u.role_id = r.id
     GROUP BY r.id
     ORDER BY r.name ASC`,
  )
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    isAdmin: Boolean(row.is_admin),
    canAuthorReports: Boolean(row.is_admin || row.can_author_reports),
    backendRoleId: row.backend_role_id,
    userCount: Number(row.user_count || 0),
  }))
}

export async function createAppRole(input: CreateAppRoleInput): Promise<AppRoleAdmin> {
  const name = String(input.name || '').trim()
  if (!name) throw new Error('Role name is required')
  const isAdmin = Boolean(input.isAdmin)
  const canAuthorReports = isAdmin ? false : Boolean(input.canAuthorReports)
  const id = randomUUID()

  await query(
    `INSERT INTO public.app_roles (id, name, is_admin, can_author_reports, backend_role_id)
     VALUES ($1::uuid, $2, $3, $4, $5)`,
    [id, name, isAdmin, canAuthorReports, id],
  )
  await seedFullPermissionsForRole(id)

  const roles = await listAppRolesAdmin()
  const created = roles.find((role) => role.id === id)
  if (!created) throw new Error('Failed to create role')
  return created
}

export async function updateAppRole(
  id: string,
  input: UpdateAppRoleInput,
): Promise<AppRoleAdmin> {
  const roleId = String(id || '').trim()
  if (!roleId) throw new Error('Role id is required')

  const existing = await query<{
    id: string
    name: string
    is_admin: boolean
    can_author_reports: boolean
  }>(
    `SELECT id::text AS id,
            name,
            COALESCE(is_admin, false) AS is_admin,
            COALESCE(can_author_reports, false) AS can_author_reports
     FROM public.app_roles WHERE id = $1::uuid LIMIT 1`,
    [roleId],
  )
  if (!existing[0]) throw new Error(`Role not found: ${roleId}`)

  const nextName =
    input.name !== undefined && input.name !== null
      ? String(input.name).trim()
      : existing[0].name
  if (!nextName) throw new Error('Role name is required')
  const nextAdmin =
    input.isAdmin !== undefined && input.isAdmin !== null
      ? Boolean(input.isAdmin)
      : Boolean(existing[0].is_admin)
  const nextCanAuthor =
    nextAdmin
      ? false
      : input.canAuthorReports !== undefined && input.canAuthorReports !== null
        ? Boolean(input.canAuthorReports)
        : Boolean(existing[0].can_author_reports)

  await query(
    `UPDATE public.app_roles
     SET name = $2,
         is_admin = $3,
         can_author_reports = $4,
         backend_role_id = COALESCE(backend_role_id, id::text),
         updated_at = now()
     WHERE id = $1::uuid`,
    [roleId, nextName, nextAdmin, nextCanAuthor],
  )

  const roles = await listAppRolesAdmin()
  const updated = roles.find((role) => role.id === roleId)
  if (!updated) throw new Error(`Role not found after update: ${roleId}`)
  return updated
}

export async function deleteAppRole(id: string): Promise<boolean> {
  const roleId = String(id || '').trim()
  if (!roleId) throw new Error('Role id is required')

  const [{ count } = { count: '0' }] = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM public.app_users WHERE role_id = $1::uuid`,
    [roleId],
  )
  if (Number(count) > 0) {
    throw new Error('Cannot delete a role that still has users assigned')
  }

  const rows = await query<{ id: string }>(
    `DELETE FROM public.app_roles WHERE id = $1::uuid RETURNING id::text AS id`,
    [roleId],
  )
  return rows.length > 0
}

export async function listAppUsersAdmin(options?: {
  search?: string | null
  includeInactive?: boolean | null
}): Promise<AppUserAdmin[]> {
  const search = options?.search?.trim() || ''
  const includeInactive = options?.includeInactive !== false
  const where: string[] = ['TRUE']
  const params: unknown[] = []
  let next = 1

  if (!includeInactive) {
    where.push('u.is_active = true')
  }
  if (search) {
    where.push(
      `(u.first_name ILIKE $${next} OR u.last_name ILIKE $${next} OR u.email ILIKE $${next})`,
    )
    params.push(`%${search}%`)
    next += 1
  }

  const rows = await query<{
    id: string
    backend_user_id: string | null
    email: string | null
    first_name: string | null
    last_name: string | null
    role_id: string | null
    role_name: string | null
    region_id: string | null
    region_name: string | null
    access_all_regions: boolean
    is_active: boolean
    has_password: boolean
  }>(
    `SELECT
       u.id::text AS id,
       u.backend_user_id,
       u.email,
       u.first_name,
       u.last_name,
       u.role_id::text AS role_id,
       r.name AS role_name,
       u.region_id::text AS region_id,
       rg.name AS region_name,
       COALESCE(u.access_all_regions, false) AS access_all_regions,
       u.is_active,
       (c.user_id IS NOT NULL) AS has_password
     FROM public.app_users u
     LEFT JOIN public.app_roles r ON r.id = u.role_id
     LEFT JOIN public.app_regions rg ON rg.id = u.region_id
     LEFT JOIN public.app_user_credentials c ON c.user_id = u.id
     WHERE ${where.join(' AND ')}
     ORDER BY u.first_name NULLS LAST, u.last_name NULLS LAST, u.email NULLS LAST`,
    params,
  )

  return rows.map((row) => ({
    id: row.id,
    backendUserId: row.backend_user_id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    roleId: row.role_id,
    roleName: row.role_name,
    regionId: row.region_id,
    regionName: row.region_name,
    accessAllRegions: Boolean(row.access_all_regions),
    isActive: Boolean(row.is_active),
    hasPassword: Boolean(row.has_password),
  }))
}

async function assertRoleExists(roleId: string | null): Promise<void> {
  if (!roleId) return
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id FROM public.app_roles WHERE id = $1::uuid LIMIT 1`,
    [roleId],
  )
  if (!rows[0]) throw new Error(`Role not found: ${roleId}`)
}

async function assertEmailAvailable(
  email: string,
  exceptUserId?: string,
): Promise<void> {
  const rows = await query<{ id: string }>(
    exceptUserId
      ? `SELECT id::text AS id FROM public.app_users
         WHERE lower(email) = lower($1) AND id <> $2::uuid LIMIT 1`
      : `SELECT id::text AS id FROM public.app_users
         WHERE lower(email) = lower($1) LIMIT 1`,
    exceptUserId ? [email, exceptUserId] : [email],
  )
  if (rows[0]) throw new Error(`Email already in use: ${email}`)
}

export async function createAppUser(input: CreateAppUserInput): Promise<AppUserAdmin> {
  const email = normalizeEmail(String(input.email || ''))
  if (!email) throw new Error('Email is required')
  await assertEmailAvailable(email)

  const roleId = input.roleId ? String(input.roleId).trim() : null
  await assertRoleExists(roleId)
  const accessAllRegions = input.accessAllRegions === true
  // All-regions grant clears home region; otherwise assign home region (admins included).
  let regionId = accessAllRegions
    ? null
    : input.regionId
      ? String(input.regionId).trim()
      : null
  await assertRegionExists(regionId)

  const id = randomUUID()
  const backendUserId = id
  const firstName = normalizeName(input.firstName)
  const lastName = normalizeName(input.lastName)
  const isActive = input.isActive !== false

  await query(
    `INSERT INTO public.app_users (
       id, auth_user_id, email, first_name, last_name, role_id, region_id,
       access_all_regions, backend_user_id, is_active
     ) VALUES ($1::uuid, NULL, $2, $3, $4, $5::uuid, $6::uuid, $7, $8, $9)`,
    [
      id,
      email,
      firstName,
      lastName,
      roleId,
      regionId,
      accessAllRegions,
      backendUserId,
      isActive,
    ],
  )
  clearRowLevelSecurityCache()

  const password = input.password?.trim()
  if (password) {
    // Admin-chosen password is known to the admin — user must replace it at first login.
    await hashPasswordForUser(id, password, { mustChangePassword: true })
  }

  const users = await listAppUsersAdmin({ includeInactive: true })
  const created = users.find((user) => user.id === id)
  if (!created) throw new Error('Failed to create user')
  return created
}

export async function updateAppUser(
  id: string,
  input: UpdateAppUserInput,
): Promise<AppUserAdmin> {
  const userId = String(id || '').trim()
  if (!userId) throw new Error('User id is required')

  const existing = await query<{
    id: string
    email: string | null
    first_name: string | null
    last_name: string | null
    role_id: string | null
    region_id: string | null
    access_all_regions: boolean
    is_active: boolean
  }>(
    `SELECT id::text AS id, email, first_name, last_name, role_id::text AS role_id,
            region_id::text AS region_id,
            COALESCE(access_all_regions, false) AS access_all_regions,
            is_active
     FROM public.app_users WHERE id = $1::uuid LIMIT 1`,
    [userId],
  )
  if (!existing[0]) throw new Error(`User not found: ${userId}`)

  const nextEmail =
    input.email !== undefined && input.email !== null
      ? normalizeEmail(String(input.email))
      : existing[0].email
  if (!nextEmail) throw new Error('Email is required')
  await assertEmailAvailable(nextEmail, userId)

  const nextRoleId =
    input.roleId === undefined
      ? existing[0].role_id
      : input.roleId === null || String(input.roleId).trim() === ''
        ? null
        : String(input.roleId).trim()
  await assertRoleExists(nextRoleId)

  const nextAccessAll =
    input.accessAllRegions !== undefined && input.accessAllRegions !== null
      ? Boolean(input.accessAllRegions)
      : Boolean(existing[0].access_all_regions)

  let nextRegionId =
    input.regionId === undefined
      ? existing[0].region_id
      : input.regionId === null || String(input.regionId).trim() === ''
        ? null
        : String(input.regionId).trim()
  if (nextAccessAll) nextRegionId = null
  await assertRegionExists(nextRegionId)

  const nextFirst =
    input.firstName !== undefined
      ? normalizeName(input.firstName)
      : existing[0].first_name
  const nextLast =
    input.lastName !== undefined
      ? normalizeName(input.lastName)
      : existing[0].last_name
  const nextActive =
    input.isActive !== undefined && input.isActive !== null
      ? Boolean(input.isActive)
      : Boolean(existing[0].is_active)

  await query(
    `UPDATE public.app_users
     SET email = $2,
         first_name = $3,
         last_name = $4,
         role_id = $5::uuid,
         region_id = $6::uuid,
         access_all_regions = $7,
         is_active = $8,
         updated_at = now()
     WHERE id = $1::uuid`,
    [
      userId,
      nextEmail,
      nextFirst,
      nextLast,
      nextRoleId,
      nextRegionId,
      nextAccessAll,
      nextActive,
    ],
  )
  if (
    existing[0].region_id !== nextRegionId ||
    Boolean(existing[0].access_all_regions) !== nextAccessAll
  ) {
    clearRowLevelSecurityCache()
  }

  // Deactivation must kill sessions immediately (JWT may still be unexpired).
  if (Boolean(existing[0].is_active) && !nextActive) {
    await revokeAllRefreshTokensForUser(userId)
    await invalidateAccessTokensForUser(userId)
    const { revokeAllMcpCredentialsForUser } = await import(
      '../mcp/credentials.js'
    )
    await revokeAllMcpCredentialsForUser(userId)
  }

  const users = await listAppUsersAdmin({ includeInactive: true })
  const updated = users.find((user) => user.id === userId)
  if (!updated) throw new Error(`User not found after update: ${userId}`)
  return updated
}

/**
 * Self-service home region update for the signed-in user profile.
 * - Concrete regionId → sets region_id and clears access_all_regions.
 * - null regionId → All regions; only when allowAllRegions (already had grant or admin).
 * - Concrete region must be in allowedRegionIds unless allowAllRegions
 *   (admin or existing access_all_regions). Prevents cross-region self-move.
 */
export async function updateMyRegion(
  userId: string,
  regionId: string | null,
  options: {
    allowAllRegions: boolean
    /** Regions the caller may pick when not allowAllRegions (from listAvailableRegionIdsForMe). */
    allowedRegionIds?: string[]
  },
): Promise<AppUserAdmin> {
  const id = String(userId || '').trim()
  if (!id) throw new Error('User id is required')

  const existing = await query<{
    id: string
    region_id: string | null
    access_all_regions: boolean
  }>(
    `SELECT id::text AS id,
            region_id::text AS region_id,
            COALESCE(access_all_regions, false) AS access_all_regions
     FROM public.app_users WHERE id = $1::uuid LIMIT 1`,
    [id],
  )
  if (!existing[0]) throw new Error(`User not found: ${id}`)

  const requested =
    regionId === null || String(regionId).trim() === ''
      ? null
      : String(regionId).trim()

  let nextAccessAll = false
  let nextRegionId: string | null = requested
  if (!requested) {
    if (!options.allowAllRegions) {
      throw new Error('Home region is required')
    }
    nextAccessAll = true
    nextRegionId = null
  } else {
    await assertRegionExists(requested)
    const activeIds = await listActiveRegionIds()
    if (!activeIds.includes(requested)) {
      throw new Error(`Region is not active: ${requested}`)
    }
    if (!options.allowAllRegions) {
      const allowed = (options.allowedRegionIds ?? [])
        .map((value) => String(value || '').trim())
        .filter(Boolean)
      if (!allowed.includes(requested)) {
        throw new Error(`Region is not available: ${requested}`)
      }
    }
    nextRegionId = requested
  }

  if (
    existing[0].region_id === nextRegionId &&
    Boolean(existing[0].access_all_regions) === nextAccessAll
  ) {
    const users = await listAppUsersAdmin({ includeInactive: true })
    const current = users.find((user) => user.id === id)
    if (!current) throw new Error(`User not found: ${id}`)
    return current
  }

  await query(
    `UPDATE public.app_users
     SET region_id = $2::uuid,
         access_all_regions = $3,
         updated_at = now()
     WHERE id = $1::uuid`,
    [id, nextRegionId, nextAccessAll],
  )
  clearRowLevelSecurityCache()

  const users = await listAppUsersAdmin({ includeInactive: true })
  const updated = users.find((user) => user.id === id)
  if (!updated) throw new Error(`User not found after update: ${id}`)
  return updated
}

export async function setAppUserPassword(
  id: string,
  password: string,
): Promise<boolean> {
  const userId = String(id || '').trim()
  const nextPassword = String(password || '').trim()
  if (!userId) throw new Error('User id is required')

  const existing = await query<{ id: string }>(
    `SELECT id::text AS id FROM public.app_users WHERE id = $1::uuid LIMIT 1`,
    [userId],
  )
  if (!existing[0]) throw new Error(`User not found: ${userId}`)

  await hashPasswordForUser(userId, nextPassword, { mustChangePassword: true })
  return true
}
