/**
 * Session current region (`X-Region-Id`), independent of Owner RLS.
 *
 * - Admins: any active region (not assigned on the user row).
 * - Non-admins (MVP): the single `app_users.region_id` when set.
 * - Multi-region membership (Teams-like) comes later.
 */
import { query } from '../db/pool.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import { isAdminMe } from '../services/rowLevelSecurity.js'

export const REGION_CONTEXT_HEADER = 'x-region-id'

export function readRegionContextHeader(
  headers: Record<string, unknown> | null | undefined,
): string | null {
  if (!headers) return null
  const raw =
    headers[REGION_CONTEXT_HEADER] ??
    headers['X-Region-Id'] ??
    headers['x-region-id']
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed || null
}

async function listActiveRegionIds(): Promise<string[]> {
  try {
    const rows = await query<{ id: string }>(
      `SELECT id::text AS id
       FROM public.app_regions
       WHERE is_active = true
       ORDER BY name ASC`,
    )
    return rows.map((row) => String(row.id || '').trim()).filter(Boolean)
  } catch {
    return []
  }
}

async function regionIsActive(regionId: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_regions
     WHERE id = $1::uuid AND is_active = true
     LIMIT 1`,
    [regionId],
  )
  return Boolean(rows[0]?.id)
}

/**
 * Regions the caller may select as current context.
 * Admins: all active. Others: assigned region only (MVP).
 */
export async function listAvailableRegionIdsForMe(
  me: MeUser,
): Promise<string[]> {
  if (isAdminMe(me)) return listActiveRegionIds()
  const assigned =
    typeof me.regionId === 'string' ? me.regionId.trim() : ''
  if (!assigned) return []
  if (await regionIsActive(assigned)) return [assigned]
  return []
}

/**
 * Resolve effective current region for stamp / filter.
 * Invalid / unauthorized header values are ignored (fall back to assigned).
 */
export async function resolveCurrentRegionId(
  me: MeUser,
  requestedRegionId: string | null | undefined,
): Promise<string | null> {
  const available = await listAvailableRegionIdsForMe(me)
  if (!available.length) return null

  const requested =
    typeof requestedRegionId === 'string' ? requestedRegionId.trim() : ''
  if (requested && available.includes(requested)) return requested

  // Non-admin: default to their assigned region.
  if (!isAdminMe(me)) return available[0] ?? null

  // Admin: no default — must pick a context (or work without region filter).
  return null
}

/** Attach resolved currentRegionId onto me for the request. */
export async function applyRegionContext(
  me: MeUser,
  requestedRegionId: string | null | undefined,
): Promise<MeUser> {
  const currentRegionId = await resolveCurrentRegionId(me, requestedRegionId)
  return { ...me, currentRegionId }
}
