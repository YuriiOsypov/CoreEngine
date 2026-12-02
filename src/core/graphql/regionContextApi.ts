import { graphqlRequest } from './client'
import { featureFlags, refuseLegacyFallback } from './featureFlags'
import type { AppRegionAdminDto } from './regionAdminApi'
import type { CurrentUserGql } from './currentUserApi'

const AVAILABLE_REGIONS_QUERY = /* GraphQL */ `
  query AvailableRegions {
    availableRegions {
      id
      name
      isActive
      userCount
    }
  }
`

const UPDATE_MY_REGION_MUTATION = /* GraphQL */ `
  mutation UpdateMyRegion($regionId: ID) {
    updateMyRegion(regionId: $regionId) {
      id
      regionId
      accessAllRegions
      currentRegionId
    }
  }
`

export async function fetchAvailableRegions(): Promise<AppRegionAdminDto[]> {
  if (!featureFlags.schemaFromGraphQL && !featureFlags.recordsFromGraphQL) {
    refuseLegacyFallback('fetchAvailableRegions')
  }
  const data = await graphqlRequest<{ availableRegions: AppRegionAdminDto[] }>(
    AVAILABLE_REGIONS_QUERY,
  )
  return data.availableRegions ?? []
}

/** Persist home region / all-regions on the signed-in user profile. */
export async function updateMyRegion(
  regionId: string | null,
): Promise<
  Pick<
    CurrentUserGql,
    'id' | 'regionId' | 'accessAllRegions' | 'currentRegionId'
  >
> {
  if (!featureFlags.schemaFromGraphQL && !featureFlags.recordsFromGraphQL) {
    refuseLegacyFallback('updateMyRegion')
  }
  const data = await graphqlRequest<{
    updateMyRegion: Pick<
      CurrentUserGql,
      'id' | 'regionId' | 'accessAllRegions' | 'currentRegionId'
    >
  }>(UPDATE_MY_REGION_MUTATION, { regionId })
  return data.updateMyRegion
}
