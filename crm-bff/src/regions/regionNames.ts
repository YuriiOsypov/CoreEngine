/**
 * Shared region-collection naming.
 * Live regions live in `app_regions`; GraphQL/records use collection id `regions`.
 */
export const REGIONS_ASSET_COLLECTION = 'regions' as const

export function isRegionsAssetCollection(relatedCollection: string): boolean {
  return relatedCollection === REGIONS_ASSET_COLLECTION
}
