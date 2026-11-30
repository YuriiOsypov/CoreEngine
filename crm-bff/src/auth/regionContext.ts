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

function cacheRegionScope(me: MeUser, scope: RegionScope): RegionScope {
  me.regionScope = scope
  return scope
}

/**
 * Resolve region scope from DB-backed me fields only.
 * Caches on `me.regionScope` for the request (expand/list/rollup reuse).
 */
export async function resolveRegionScope(
  me: MeUser | null | undefined,
): Promise<RegionScope> {
  if (!me) return { mode: 'deny', regionId: null }
  if (me.regionScope) return me.regionScope
  if (me.accessAllRegions === true) {
    return cacheRegionScope(me, { mode: 'all', regionId: null })
  }
  const assigned =
    typeof me.regionId === 'string' ? me.regionId.trim() : ''
  if (!assigned) {
    return cacheRegionScope(me, { mode: 'deny', regionId: null })
  }
  if (!(await regionIsActive(assigned))) {
    return cacheRegionScope(me, { mode: 'deny', regionId: null })
  }
  return cacheRegionScope(me, { mode: 'scoped', regionId: assigned })
}

/**
 * Attach currentRegionId from DB home region (scoped only).
 * Does not accept request-supplied region ids.
 * Also warms `me.regionScope` so later helpers skip the active-region query.
 */
export async function applyRegionContext(me: MeUser): Promise<MeUser> {
  // Drop any stale cache if callers clone me without clearing regionScope.
  const next: MeUser = { ...me, regionScope: null }
  const scope = await resolveRegionScope(next)
  return {
    ...next,
    currentRegionId: scope.mode === 'scoped' ? scope.regionId : null,
    regionScope: scope,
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
