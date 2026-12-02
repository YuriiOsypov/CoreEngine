import { query } from '../db/pool.js'

/** First active region linked to a catalog Location (Region.location M2O). */
export async function resolveRegionIdForLocation(
  locationId: string,
): Promise<string | null> {
  const id = String(locationId || '').trim()
  if (!id) return null
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_regions
     WHERE location = $1::uuid AND is_active = true
     ORDER BY name ASC
     LIMIT 1`,
    [id],
  )
  return rows[0]?.id ?? null
}
