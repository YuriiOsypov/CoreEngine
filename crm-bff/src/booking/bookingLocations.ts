import { query } from '../db/pool.js'

export type PartitionLocationContact = {
  locationId: string
  locationName: string
  phone: string | null
  email: string | null
  /** Single-line address for booking emails / confirm UI. */
  address: string | null
}

function formatLocationAddress(value: unknown): string | null {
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

/** Active partition locations linked to a catalog region (app_locations.region M2O). */
export async function resolveLocationIdsForCatalogRegion(
  catalogRegionId: string,
): Promise<string[]> {
  const id = String(catalogRegionId || '').trim()
  if (!id) return []
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_locations
     WHERE region = $1::uuid AND is_active = true
     ORDER BY name ASC`,
    [id],
  )
  return rows.map((row) => String(row.id || '').trim()).filter(Boolean)
}

type LocationContactRow = {
  catalog_region_id?: string
  id: string
  name: string
  phone: string | null
  email: string | null
  address: unknown
}

function mapLocationContactRow(row: LocationContactRow): PartitionLocationContact {
  const phone =
    row.phone != null && String(row.phone).trim() ? String(row.phone).trim() : null
  const email =
    row.email != null && String(row.email).trim() ? String(row.email).trim() : null
  return {
    locationId: String(row.id),
    locationName: String(row.name || '').trim() || String(row.id),
    phone,
    email,
    address: formatLocationAddress(row.address),
  }
}

function contactScore(contact: PartitionLocationContact): number {
  return (
    (contact.phone ? 1 : 0) + (contact.email ? 1 : 0) + (contact.address ? 1 : 0)
  )
}

export function pickPartitionLocationContact(
  contacts: PartitionLocationContact[],
  preferredLocationId?: string | null,
): PartitionLocationContact | null {
  if (!contacts.length) return null
  const preferred = String(preferredLocationId || '').trim()
  if (preferred) {
    const match = contacts.find((c) => c.locationId === preferred)
    if (match) return match
  }
  return [...contacts].sort((a, b) => {
    const scoreDiff = contactScore(b) - contactScore(a)
    if (scoreDiff !== 0) return scoreDiff
    return a.locationName.localeCompare(b.locationName)
  })[0]
}

/** Contact profile from partition locations under a catalog region. */
export async function resolvePartitionLocationContactForCatalogRegion(
  catalogRegionId: string,
  preferredLocationId?: string | null,
): Promise<PartitionLocationContact | null> {
  const id = String(catalogRegionId || '').trim()
  if (!id) return null
  const rows = await query<LocationContactRow>(
    `SELECT id::text AS id, name, phone, email, address
     FROM public.app_locations
     WHERE region = $1::uuid AND is_active = true
     ORDER BY name ASC`,
    [id],
  )
  return pickPartitionLocationContact(
    rows.map(mapLocationContactRow),
    preferredLocationId,
  )
}

/** Contact profile for a specific partition location id. */
export async function resolvePartitionLocationContactById(
  locationId: string,
): Promise<PartitionLocationContact | null> {
  const id = String(locationId || '').trim()
  if (!id) return null
  const rows = await query<LocationContactRow>(
    `SELECT id::text AS id, name, phone, email, address
     FROM public.app_locations
     WHERE id = $1::uuid AND is_active = true
     LIMIT 1`,
    [id],
  )
  const row = rows[0]
  return row ? mapLocationContactRow(row) : null
}

export async function resolvePartitionLocationContactsByIds(
  locationIds: string[],
): Promise<Map<string, PartitionLocationContact>> {
  const ids = [...new Set(locationIds.map((id) => String(id || '').trim()).filter(Boolean))]
  const out = new Map<string, PartitionLocationContact>()
  if (!ids.length) return out
  const rows = await query<LocationContactRow>(
    `SELECT id::text AS id, name, phone, email, address
     FROM public.app_locations
     WHERE id = ANY($1::uuid[])
       AND is_active = true`,
    [ids],
  )
  for (const row of rows) {
    const contact = mapLocationContactRow(row)
    out.set(contact.locationId, contact)
  }
  return out
}

/** Batch contact lookup keyed by catalog region id. */
export async function resolvePartitionLocationContactsByCatalogRegionIds(
  catalogRegionIds: string[],
  preferredLocationId?: string | null,
): Promise<Map<string, PartitionLocationContact>> {
  const ids = [...new Set(catalogRegionIds.map((id) => String(id || '').trim()).filter(Boolean))]
  const out = new Map<string, PartitionLocationContact>()
  if (!ids.length) return out
  const rows = await query<LocationContactRow & { catalog_region_id: string }>(
    `SELECT l.region::text AS catalog_region_id,
            l.id::text AS id,
            l.name,
            l.phone,
            l.email,
            l.address
     FROM public.app_locations l
     WHERE l.region = ANY($1::uuid[])
       AND l.is_active = true
     ORDER BY l.region, l.name ASC`,
    [ids],
  )
  const byCatalog = new Map<string, PartitionLocationContact[]>()
  for (const row of rows) {
    const catalogId = String(row.catalog_region_id || '').trim()
    if (!catalogId) continue
    const list = byCatalog.get(catalogId) ?? []
    list.push(mapLocationContactRow(row))
    byCatalog.set(catalogId, list)
  }
  for (const [catalogId, contacts] of byCatalog) {
    const picked = pickPartitionLocationContact(contacts, preferredLocationId)
    if (picked) out.set(catalogId, picked)
  }
  return out
}

/** First active partition location for a catalog region (booking stamp for all-locations users). */
export async function resolvePartitionLocationIdForCatalogRegion(
  catalogRegionId: string,
): Promise<string | null> {
  const ids = await resolveLocationIdsForCatalogRegion(catalogRegionId)
  return ids[0] ?? null
}

/**
 * Scoped booking: catalog regionId must map to the caller's partition location,
 * or be unmapped (no active Location→Region links) so legacy/open regions still book.
 */
export async function catalogRegionAllowedForPartitionLocation(
  catalogRegionId: string,
  partitionLocationId: string,
): Promise<boolean> {
  const catalog = String(catalogRegionId || '').trim()
  const location = String(partitionLocationId || '').trim()
  if (!catalog || !location) return false
  const linked = await resolveLocationIdsForCatalogRegion(catalog)
  if (!linked.length) return true
  return linked.includes(location)
}

/** Aliases used by bookingApi (catalog region ↔ partition location). */
export const resolveRegionContactsByIds = resolvePartitionLocationContactsByIds
export const resolveRegionContactsByLocationIds =
  resolvePartitionLocationContactsByCatalogRegionIds
export const resolveRegionIdForLocation = resolvePartitionLocationIdForCatalogRegion
export const locationAllowedForRegion = catalogRegionAllowedForPartitionLocation