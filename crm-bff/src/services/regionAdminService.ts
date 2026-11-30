import { randomUUID } from 'node:crypto'
import { query } from '../db/pool.js'
import { clearRowLevelSecurityCache } from './rowLevelSecurity.js'

export interface AppRegionAdmin {
  id: string
  name: string
  isActive: boolean
  userCount: number
}

export interface CreateAppRegionInput {
  name: string
  isActive?: boolean | null
}

export interface UpdateAppRegionInput {
  name?: string | null
  isActive?: boolean | null
}

function normalizeName(value: string | null | undefined): string {
  return String(value || '').trim()
}

async function assertRegionNameAvailable(
  name: string,
  exceptRegionId?: string,
): Promise<void> {
  const rows = await query<{ id: string }>(
    exceptRegionId
      ? `SELECT id::text AS id FROM public.app_regions
         WHERE lower(name) = lower($1) AND id <> $2::uuid LIMIT 1`
      : `SELECT id::text AS id FROM public.app_regions
         WHERE lower(name) = lower($1) LIMIT 1`,
    exceptRegionId ? [name, exceptRegionId] : [name],
  )
  if (rows[0]) throw new Error(`Region name already in use: ${name}`)
}

export async function listAppRegionsAdmin(): Promise<AppRegionAdmin[]> {
  const rows = await query<{
    id: string
    name: string
    is_active: boolean
    user_count: string
  }>(
    `SELECT
       r.id::text AS id,
       r.name,
       r.is_active,
       COUNT(u.id)::text AS user_count
     FROM public.app_regions r
     LEFT JOIN public.app_users u ON u.region_id = r.id
     GROUP BY r.id
     ORDER BY r.name ASC`,
  )
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    isActive: Boolean(row.is_active),
    userCount: Number(row.user_count || 0),
  }))
}

export async function createAppRegion(
  input: CreateAppRegionInput,
): Promise<AppRegionAdmin> {
  const name = normalizeName(input.name)
  if (!name) throw new Error('Region name is required')
  await assertRegionNameAvailable(name)
  const id = randomUUID()
  const isActive = input.isActive !== false
  await query(
    `INSERT INTO public.app_regions (id, name, is_active)
     VALUES ($1::uuid, $2, $3)`,
    [id, name, isActive],
  )
  clearRowLevelSecurityCache()
  const regions = await listAppRegionsAdmin()
  const created = regions.find((region) => region.id === id)
  if (!created) throw new Error('Failed to create region')
  return created
}

export async function updateAppRegion(
  id: string,
  input: UpdateAppRegionInput,
): Promise<AppRegionAdmin> {
  const regionId = String(id || '').trim()
  if (!regionId) throw new Error('Region id is required')
  const existing = await query<{
    id: string
    name: string
    is_active: boolean
  }>(
    `SELECT id::text AS id, name, is_active
     FROM public.app_regions WHERE id = $1::uuid LIMIT 1`,
    [regionId],
  )
  if (!existing[0]) throw new Error(`Region not found: ${regionId}`)

  const nextName =
    input.name !== undefined && input.name !== null
      ? normalizeName(input.name)
      : existing[0].name
  if (!nextName) throw new Error('Region name is required')
  await assertRegionNameAvailable(nextName, regionId)

  const nextActive =
    input.isActive !== undefined && input.isActive !== null
      ? Boolean(input.isActive)
      : Boolean(existing[0].is_active)

  await query(
    `UPDATE public.app_regions
     SET name = $2, is_active = $3, updated_at = now()
     WHERE id = $1::uuid`,
    [regionId, nextName, nextActive],
  )
  clearRowLevelSecurityCache()
  const regions = await listAppRegionsAdmin()
  const updated = regions.find((region) => region.id === regionId)
  if (!updated) throw new Error(`Region not found after update: ${regionId}`)
  return updated
}

export async function deleteAppRegion(id: string): Promise<boolean> {
  const regionId = String(id || '').trim()
  if (!regionId) throw new Error('Region id is required')
  const rows = await query<{ id: string }>(
    `DELETE FROM public.app_regions WHERE id = $1::uuid RETURNING id::text AS id`,
    [regionId],
  )
  if (!rows[0]) throw new Error(`Region not found: ${regionId}`)
  clearRowLevelSecurityCache()
  return true
}

export async function assertRegionExists(
  regionId: string | null,
): Promise<void> {
  if (!regionId) return
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id FROM public.app_regions WHERE id = $1::uuid LIMIT 1`,
    [regionId],
  )
  if (!rows[0]) throw new Error(`Region not found: ${regionId}`)
}

/** Asset rows for M2O label / picker resolution (collection id `regions`). */
export async function listRegionAssets(options?: {
  ids?: string[] | null
  search?: string | null
  includeInactive?: boolean
  limit?: number | null
}): Promise<Record<string, unknown>[]> {
  const ids = (options?.ids ?? [])
    .map((id) => String(id || '').trim())
    .filter(Boolean)
  const search = String(options?.search || '').trim()
  const includeInactive = Boolean(options?.includeInactive)
  const limit =
    options?.limit != null && options.limit >= 0
      ? options.limit
      : ids.length
        ? Math.max(ids.length, 1)
        : 100

  const rows = await query<{
    id: string
    name: string
    is_active: boolean
  }>(
    ids.length
      ? `SELECT id::text AS id, name, is_active
         FROM public.app_regions
         WHERE id = ANY($1::uuid[])
           AND ($2::boolean OR is_active = true)
         ORDER BY name ASC
         LIMIT $3`
      : search
        ? `SELECT id::text AS id, name, is_active
           FROM public.app_regions
           WHERE ($1::boolean OR is_active = true)
             AND name ILIKE '%' || $2 || '%'
           ORDER BY name ASC
           LIMIT $3`
        : `SELECT id::text AS id, name, is_active
           FROM public.app_regions
           WHERE ($1::boolean OR is_active = true)
           ORDER BY name ASC
           LIMIT $2`,
    ids.length
      ? [ids, includeInactive, limit]
      : search
        ? [includeInactive, search, limit]
        : [includeInactive, limit],
  )
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    is_active: Boolean(row.is_active),
  }))
}
