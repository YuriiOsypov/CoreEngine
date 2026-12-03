import { query } from '../db/pool.js'

export type RegionContact = {
  regionId: string
  regionName: string
  phone: string | null
  email: string | null
  /** Single-line address for booking emails / confirm UI. */
  address: string | null
}

function formatRegionAddress(value: unknown): string | null {
  let raw: unknown = value
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return null
    if (trimmed.startsWith('{')) {
      try {
        raw = JSON.parse(trimmed)
      } catch {
        return trimmed
      }
    } else {
      return trimmed
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const row = raw as Record<string, unknown>
  const street = String(row.address ?? row.street ?? '').trim()
  const city = String(row.city ?? '').trim()
  const state = String(row.state ?? '').trim()
  const postCode = String(
    row.postCode ?? row.postalCode ?? row.post_code ?? row.zip ?? '',
  ).trim()
  const country = String(row.country ?? '').trim()
  const cityStateZip = [city, [state, postCode].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ')
  const parts = [street, cityStateZip, country].filter(Boolean)
  return parts.length ? parts.join(', ') : null
}

/** All active regions linked to a catalog Location (Region.location M2O). */
export async function resolveRegionIdsForLocation(
  locationId: string,
): Promise<string[]> {
  const id = String(locationId || '').trim()
  if (!id) return []
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_regions
     WHERE location = $1::uuid AND is_active = true
     ORDER BY name ASC`,
    [id],
  )
  return rows.map((row) => String(row.id || '').trim()).filter(Boolean)
}

type RegionContactRow = {
  location_id?: string
  id: string
  name: string
  phone: string | null
  email: string | null
  address: unknown
}

function mapRegionContactRow(row: RegionContactRow): RegionContact {
  const phone =
    row.phone != null && String(row.phone).trim() ? String(row.phone).trim() : null
  const email =
    row.email != null && String(row.email).trim() ? String(row.email).trim() : null
  return {
    regionId: String(row.id),
    regionName: String(row.name || '').trim() || String(row.id),
    phone,
    email,
    address: formatRegionAddress(row.address),
  }
}

function contactScore(contact: RegionContact): number {
  return (
    (contact.phone ? 1 : 0) + (contact.email ? 1 : 0) + (contact.address ? 1 : 0)
  )
}

/**
 * When several regions share one catalog Location, prefer:
 * 1) preferredRegionId (scoped / filtered booking),
 * 2) the region with the richest Contact profile,
 * 3) name ASC as a stable fallback.
 */
export function pickRegionContact(
  contacts: RegionContact[],
  preferredRegionId?: string | null,
): RegionContact | null {
  if (!contacts.length) return null
  const preferred = String(preferredRegionId || '').trim()
  if (preferred) {
    const match = contacts.find((c) => c.regionId === preferred)
    if (match) return match
  }
  return [...contacts].sort((a, b) => {
    const scoreDiff = contactScore(b) - contactScore(a)
    if (scoreDiff !== 0) return scoreDiff
    return a.regionName.localeCompare(b.regionName)
  })[0]
}

/**
 * Contact profile from an active region linked to a Location
 * (Setup → Regions → Contact: phone / email / address).
 */
export async function resolveRegionContactForLocation(
  locationId: string,
  preferredRegionId?: string | null,
): Promise<RegionContact | null> {
  const id = String(locationId || '').trim()
  if (!id) return null
  const rows = await query<RegionContactRow>(
    `SELECT id::text AS id, name, phone, email, address
     FROM public.app_regions
     WHERE location = $1::uuid AND is_active = true
     ORDER BY name ASC`,
    [id],
  )
  return pickRegionContact(
    rows.map(mapRegionContactRow),
    preferredRegionId,
  )
}

/** Contact profile for a specific region id (e.g. practitioner.region_id). */
export async function resolveRegionContactById(
  regionId: string,
): Promise<RegionContact | null> {
  const id = String(regionId || '').trim()
  if (!id) return null
  const rows = await query<RegionContactRow>(
    `SELECT id::text AS id, name, phone, email, address
     FROM public.app_regions
     WHERE id = $1::uuid AND is_active = true
     LIMIT 1`,
    [id],
  )
  const row = rows[0]
  return row ? mapRegionContactRow(row) : null
}

/** Batch contact lookup by region ids (practitioners / preferred region). */
export async function resolveRegionContactsByIds(
  regionIds: string[],
): Promise<Map<string, RegionContact>> {
  const ids = [...new Set(regionIds.map((id) => String(id || '').trim()).filter(Boolean))]
  const out = new Map<string, RegionContact>()
  if (!ids.length) return out
  const rows = await query<RegionContactRow>(
    `SELECT id::text AS id, name, phone, email, address
     FROM public.app_regions
     WHERE id = ANY($1::uuid[])
       AND is_active = true`,
    [ids],
  )
  for (const row of rows) {
    const contact = mapRegionContactRow(row)
    out.set(contact.regionId, contact)
  }
  return out
}

/** Batch contact lookup for location catalog enrichment. */
export async function resolveRegionContactsByLocationIds(
  locationIds: string[],
  preferredRegionId?: string | null,
): Promise<Map<string, RegionContact>> {
  const ids = [...new Set(locationIds.map((id) => String(id || '').trim()).filter(Boolean))]
  const out = new Map<string, RegionContact>()
  if (!ids.length) return out
  const rows = await query<RegionContactRow & { location_id: string }>(
    `SELECT r.location::text AS location_id,
            r.id::text AS id,
            r.name,
            r.phone,
            r.email,
            r.address
     FROM public.app_regions r
     WHERE r.location = ANY($1::uuid[])
       AND r.is_active = true
     ORDER BY r.location, r.name ASC`,
    [ids],
  )
  const byLocation = new Map<string, RegionContact[]>()
  for (const row of rows) {
    const locationId = String(row.location_id || '').trim()
    if (!locationId) continue
    const list = byLocation.get(locationId) ?? []
    list.push(mapRegionContactRow(row))
    byLocation.set(locationId, list)
  }
  for (const [locationId, contacts] of byLocation) {
    const picked = pickRegionContact(contacts, preferredRegionId)
    if (picked) out.set(locationId, picked)
  }
  return out
}

/** First active region linked to a catalog Location (Region.location M2O). */
export async function resolveRegionIdForLocation(
  locationId: string,
): Promise<string | null> {
  const ids = await resolveRegionIdsForLocation(locationId)
  return ids[0] ?? null
}

/**
 * Scoped booking users may use a location when it is unmapped, or when their
 * home region is among the regions linked to that location.
 */
export async function locationAllowedForRegion(
  locationId: string,
  regionId: string,
): Promise<boolean> {
  const want = String(regionId || '').trim()
  if (!want) return false
  const ids = await resolveRegionIdsForLocation(locationId)
  if (!ids.length) return true
  return ids.includes(want)
}
