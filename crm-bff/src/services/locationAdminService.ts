import { randomUUID } from 'node:crypto'
import { query } from '../db/pool.js'
import { clearRowLevelSecurityCache } from './rowLevelSecurity.js'

export interface AppLocationProfile {
  address: Record<string, unknown> | null
  logo: string | null
  /** Catalog region id (crm_schema.region / record id). */
  region: string | null
  phone: string | null
  email: string | null
  note: string | null
}

export interface AppLocationAdmin extends AppLocationProfile {
  id: string
  name: string
  isActive: boolean
  userCount: number
}

export interface CreateAppLocationInput extends Partial<AppLocationProfile> {
  name: string
  isActive?: boolean | null
}

export interface UpdateAppLocationInput extends Partial<AppLocationProfile> {
  name?: string | null
  isActive?: boolean | null
}

interface AppLocationRow {
  id: string
  name: string
  is_active: boolean
  address: unknown
  logo: string | null
  region: string | null
  phone: string | null
  email: string | null
  note: string | null
}

const LOCATION_COLUMNS_SQL = `r.id::text AS id, r.name, r.is_active, r.address,
       r.logo::text AS logo, r.region::text AS region, r.phone, r.email, r.note`

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function normalizeName(value: string | null | undefined): string {
  return String(value || '').trim()
}

function normalizeText(value: unknown): string | null {
  if (value === undefined || value === null) return null
  const text = String(value).trim()
  return text || null
}

function normalizeEmail(value: unknown): string | null {
  const email = normalizeText(value)
  if (email && !EMAIL_PATTERN.test(email)) {
    throw new Error(`Invalid location email: ${email}`)
  }
  return email
}

function normalizeAddress(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null || value === '') return null
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      throw new Error('Location address must be an object')
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Location address must be an object')
  }
  const hasValue = Object.values(parsed as Record<string, unknown>).some(
    (part) => part !== null && part !== undefined && String(part).trim() !== '',
  )
  return hasValue ? (parsed as Record<string, unknown>) : null
}

/** Accepts a file id or a `{ id }` file object (Files field payloads). */
function normalizeFileId(value: unknown): string | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return normalizeText((value as Record<string, unknown>).id)
  }
  return normalizeText(value)
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Catalog region M2O: UUID or `{ id }`; rejects free-typed names. */
function normalizeCatalogRegionId(value: unknown): string | null {
  const id = normalizeFileId(value)
  if (!id) return null
  if (!UUID_RE.test(id)) {
    throw new Error(
      'Region must be selected from the list (not typed as free text)',
    )
  }
  return id
}

function asAddress(value: unknown): Record<string, unknown> | null {
  if (!value) return null
  if (typeof value === 'string') {
    try {
      return asAddress(JSON.parse(value))
    } catch {
      return null
    }
  }
  return typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function mapProfile(row: AppLocationRow): AppLocationProfile {
  return {
    address: asAddress(row.address),
    logo: row.logo || null,
    region: row.region || null,
    phone: row.phone || null,
    email: row.email || null,
    note: row.note || null,
  }
}

async function assertLocationNameAvailable(
  name: string,
  exceptLocationId?: string,
): Promise<void> {
  const rows = await query<{ id: string }>(
    exceptLocationId
      ? `SELECT id::text AS id FROM public.app_locations
         WHERE lower(name) = lower($1) AND id <> $2::uuid LIMIT 1`
      : `SELECT id::text AS id FROM public.app_locations
         WHERE lower(name) = lower($1) LIMIT 1`,
    exceptLocationId ? [name, exceptLocationId] : [name],
  )
  if (rows[0]) throw new Error(`Location name already in use: ${name}`)
}

export async function listAppLocationsAdmin(): Promise<AppLocationAdmin[]> {
  const rows = await query<AppLocationRow & { user_count: string }>(
    `SELECT
       ${LOCATION_COLUMNS_SQL},
       COUNT(u.id)::text AS user_count
     FROM public.app_locations r
     LEFT JOIN public.app_users u ON u.location_id = r.id
     GROUP BY r.id
     ORDER BY r.name ASC`,
  )
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    isActive: Boolean(row.is_active),
    userCount: Number(row.user_count || 0),
    ...mapProfile(row),
  }))
}

export async function createAppLocation(
  input: CreateAppLocationInput,
): Promise<AppLocationAdmin> {
  const name = normalizeName(input.name)
  if (!name) throw new Error('Location name is required')
  await assertLocationNameAvailable(name)
  const id = randomUUID()
  const isActive = input.isActive !== false
  const address = normalizeAddress(input.address)
  await query(
    `INSERT INTO public.app_locations
       (id, name, is_active, address, logo, region, phone, email, note)
     VALUES ($1::uuid, $2, $3, $4::jsonb, $5::uuid, $6::uuid, $7, $8, $9)`,
    [
      id,
      name,
      isActive,
      address ? JSON.stringify(address) : null,
      normalizeFileId(input.logo),
      normalizeCatalogRegionId(input.region),
      normalizeText(input.phone),
      normalizeEmail(input.email),
      normalizeText(input.note),
    ],
  )
  clearRowLevelSecurityCache()
  const locations = await listAppLocationsAdmin()
  const created = locations.find((loc) => loc.id === id)
  if (!created) throw new Error('Failed to create location')
  return created
}

export async function updateAppLocation(
  id: string,
  input: UpdateAppLocationInput,
): Promise<AppLocationAdmin> {
  const locationId = String(id || '').trim()
  if (!locationId) throw new Error('Location id is required')
  const existing = await query<AppLocationRow>(
    `SELECT ${LOCATION_COLUMNS_SQL}
     FROM public.app_locations r WHERE r.id = $1::uuid LIMIT 1`,
    [locationId],
  )
  const current = existing[0]
  if (!current) throw new Error(`Location not found: ${locationId}`)
  const currentProfile = mapProfile(current)

  const nextName =
    input.name !== undefined && input.name !== null
      ? normalizeName(input.name)
      : current.name
  if (!nextName) throw new Error('Location name is required')
  await assertLocationNameAvailable(nextName, locationId)

  const nextActive =
    input.isActive !== undefined && input.isActive !== null
      ? Boolean(input.isActive)
      : Boolean(current.is_active)

  const nextAddress =
    input.address !== undefined
      ? normalizeAddress(input.address)
      : currentProfile.address

  await query(
    `UPDATE public.app_locations
     SET name = $2, is_active = $3, address = $4::jsonb, logo = $5::uuid,
         region = $6::uuid, phone = $7, email = $8, note = $9, updated_at = now()
     WHERE id = $1::uuid`,
    [
      locationId,
      nextName,
      nextActive,
      nextAddress ? JSON.stringify(nextAddress) : null,
      input.logo !== undefined ? normalizeFileId(input.logo) : currentProfile.logo,
      input.region !== undefined
        ? normalizeCatalogRegionId(input.region)
        : currentProfile.region,
      input.phone !== undefined ? normalizeText(input.phone) : currentProfile.phone,
      input.email !== undefined ? normalizeEmail(input.email) : currentProfile.email,
      input.note !== undefined ? normalizeText(input.note) : currentProfile.note,
    ],
  )
  clearRowLevelSecurityCache()
  const locations = await listAppLocationsAdmin()
  const updated = locations.find((loc) => loc.id === locationId)
  if (!updated) throw new Error(`Location not found after update: ${locationId}`)
  return updated
}

export async function deleteAppLocation(id: string): Promise<boolean> {
  const locationId = String(id || '').trim()
  if (!locationId) throw new Error('Location id is required')
  const rows = await query<{ id: string }>(
    `DELETE FROM public.app_locations WHERE id = $1::uuid RETURNING id::text AS id`,
    [locationId],
  )
  if (!rows[0]) throw new Error(`Location not found: ${locationId}`)
  clearRowLevelSecurityCache()
  return true
}

export async function assertLocationExists(
  locationId: string | null,
): Promise<void> {
  if (!locationId) return
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id FROM public.app_locations WHERE id = $1::uuid LIMIT 1`,
    [locationId],
  )
  if (!rows[0]) throw new Error(`Location not found: ${locationId}`)
}

/**
 * Records-API payload (snake_case registry fields) → location service input.
 * Unknown keys are ignored; omitted keys keep their current value on update.
 */
export function locationInputFromRecordData(
  data: Record<string, unknown>,
): UpdateAppLocationInput {
  const input: UpdateAppLocationInput = {}
  if ('name' in data) input.name = data.name == null ? null : String(data.name)
  if ('is_active' in data) {
    input.isActive = data.is_active == null ? null : Boolean(data.is_active)
  }
  if ('address' in data) input.address = data.address as AppLocationProfile['address']
  if ('logo' in data) input.logo = data.logo as AppLocationProfile['logo']
  if ('region' in data) input.region = data.region as AppLocationProfile['region']
  if ('phone' in data) input.phone = data.phone as string | null
  if ('email' in data) input.email = data.email as string | null
  if ('note' in data) input.note = data.note as string | null
  return input
}

/** Asset rows for M2O label / picker resolution and the location record page. */
export async function listLocationAssets(options?: {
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

  const rows = await query<AppLocationRow & { updated_at: unknown }>(
    ids.length
      ? `SELECT ${LOCATION_COLUMNS_SQL}, r.updated_at
         FROM public.app_locations r
         WHERE r.id = ANY($1::uuid[])
           AND ($2::boolean OR r.is_active = true)
         ORDER BY r.name ASC
         LIMIT $3`
      : search
        ? `SELECT ${LOCATION_COLUMNS_SQL}, r.updated_at
           FROM public.app_locations r
           WHERE ($1::boolean OR r.is_active = true)
             AND r.name ILIKE '%' || $2 || '%'
           ORDER BY r.name ASC
           LIMIT $3`
        : `SELECT ${LOCATION_COLUMNS_SQL}, r.updated_at
           FROM public.app_locations r
           WHERE ($1::boolean OR r.is_active = true)
           ORDER BY r.name ASC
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
    ...mapProfile(row),
    updated_at: row.updated_at ?? null,
  }))
}