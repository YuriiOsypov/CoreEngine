import { graphqlRequest } from './client'
import { featureFlags, refuseLegacyFallback } from './featureFlags'
import type { AppRegionAdminDto } from './regionAdminApi'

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

export async function fetchAvailableRegions(): Promise<AppRegionAdminDto[]> {
  if (!featureFlags.schemaFromGraphQL && !featureFlags.recordsFromGraphQL) {
    refuseLegacyFallback('fetchAvailableRegions')
  }
  const data = await graphqlRequest<{ availableRegions: AppRegionAdminDto[] }>(
    AVAILABLE_REGIONS_QUERY,
  )
  return data.availableRegions ?? []
}
