/**
 * Region scope from verified identity (`app_users`), never from the request.
 *
 * - access_all_regions: explicit audited grant — no region filter; create requires region_id.
 * - else region_id (active): stamp/filter to that region.
 * - else: deny on region-scoped entities (fail closed).
 * Admins are not implicitly all-regions.
 */
import { query } from '../db/pool.js'
import type { MeUser } from '../adapters/usersAdapter.js'

export type RegionScopeMode = 'deny' | 'scoped' | 'all'

export type RegionScope = {
  mode: RegionScopeMode
  /** Present only when mode === 'scoped'. */
  regionId: string | null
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
 * Resolve region scope from DB-backed me fields only.
 */
export async function resolveRegionScope(
  me: MeUser | null | undefined,
): Promise<RegionScope> {
  if (!me) return { mode: 'deny', regionId: null }
  if (me.accessAllRegions === true) {
    return { mode: 'all', regionId: null }
  }
  const assigned =
    typeof me.regionId === 'string' ? me.regionId.trim() : ''
  if (!assigned) return { mode: 'deny', regionId: null }
  if (!(await regionIsActive(assigned))) {
    return { mode: 'deny', regionId: null }
  }
  return { mode: 'scoped', regionId: assigned }
}

/**
 * Attach currentRegionId from DB home region (scoped only).
 * Does not accept request-supplied region ids.
 */
export async function applyRegionContext(me: MeUser): Promise<MeUser> {
  const scope = await resolveRegionScope(me)
  return {
    ...me,
    currentRegionId: scope.mode === 'scoped' ? scope.regionId : null,
  }
}

/** Regions the caller may use when setting region_id (all-regions grant). */
export async function listActiveRegionIds(): Promise<string[]> {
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

/** @deprecated Prefer listActiveRegionIds + accessAllRegions; kept for Setup pickers. */
export async function listAvailableRegionIdsForMe(
  me: MeUser,
): Promise<string[]> {
  if (me.accessAllRegions) return listActiveRegionIds()
  const assigned =
    typeof me.regionId === 'string' ? me.regionId.trim() : ''
  if (!assigned) return []
  if (await regionIsActive(assigned)) return [assigned]
  return []
}
