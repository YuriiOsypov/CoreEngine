import type { RouteLocationNormalized, RouteLocationRaw } from 'vue-router'
import {
  clearMetadataCache,
  getCachedCollections,
} from '@/modules/entities/services/collectionSchema'

export type ObjectCollectionMatch =
  | { kind: 'exact' }
  | { kind: 'redirect'; collection: string }
  | { kind: 'missing' }

/** Match a URL collection against registry api_names (exact, then case-insensitive). */
export function matchObjectCollection(
  requested: string,
  registered: readonly string[],
): ObjectCollectionMatch {
  const name = requested.trim()
  if (registered.includes(name)) return { kind: 'exact' }
  const lower = name.toLowerCase()
  const canonical = registered.find((item) => item.toLowerCase() === lower)
  return canonical ? { kind: 'redirect', collection: canonical } : { kind: 'missing' }
}

/**
 * `/object/:collection/...` guard: wrong casing redirects to the registry api_name,
 * unknown collections render the not-found page (URL kept).
 */
export async function guardObjectCollectionRoute(
  to: RouteLocationNormalized,
): Promise<true | RouteLocationRaw> {
  if (!to.path.startsWith('/object/')) return true
  const requested = to.params.collection
  if (typeof requested !== 'string' || !requested) return true

  const loadRegistered = async () =>
    (await getCachedCollections()).map((row) => row.collection)

  let match: ObjectCollectionMatch
  try {
    match = matchObjectCollection(requested, await loadRegistered())
    if (match.kind === 'missing') {
      // Registry cache may predate an object created elsewhere (other tab, pack apply).
      clearMetadataCache()
      match = matchObjectCollection(requested, await loadRegistered())
    }
  } catch {
    return true
  }

  if (match.kind === 'exact') return true
  if (match.kind === 'redirect') {
    if (!to.name) return true
    return {
      name: to.name,
      params: { ...to.params, collection: match.collection },
      query: to.query,
      hash: to.hash,
      replace: true,
    }
  }
  return {
    name: 'not-found',
    params: { pathMatch: to.path.replace(/^\//, '').split('/') },
    query: to.query,
    hash: to.hash,
    replace: true,
  }
}
