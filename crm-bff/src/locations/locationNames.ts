/**
 * Shared partition location collection naming.
 * Live rows live in `app_locations`; GraphQL/records use collection id `location`.
 */
export const LOCATIONS_ASSET_COLLECTION = 'location' as const

export function isLocationsAssetCollection(relatedCollection: string): boolean {
  return (
    relatedCollection === LOCATIONS_ASSET_COLLECTION ||
    relatedCollection === 'locations' // legacy api_name during upgrade
  )
}