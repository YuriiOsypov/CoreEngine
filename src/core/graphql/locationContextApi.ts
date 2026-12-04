import { graphqlRequest } from './client'
import { featureFlags, refuseLegacyFallback } from './featureFlags'
import type { AppLocationAdminDto } from './locationAdminApi'
import type { CurrentUserGql } from './currentUserApi'

const AVAILABLE_LOCATIONS_QUERY = /* GraphQL */ `
  query AvailableLocations {
    availableLocations {
      id
      name
      isActive
      userCount
    }
  }
`

const UPDATE_MY_LOCATION_MUTATION = /* GraphQL */ `
  mutation UpdateMyLocation($locationId: ID) {
    updateMyLocation(locationId: $locationId) {
      id
      locationId
      accessAllLocations
      currentLocationId
    }
  }
`

export async function fetchAvailableLocations(): Promise<AppLocationAdminDto[]> {
  if (!featureFlags.schemaFromGraphQL && !featureFlags.recordsFromGraphQL) {
    refuseLegacyFallback('fetchAvailableLocations')
  }
  const data = await graphqlRequest<{ availableLocations: AppLocationAdminDto[] }>(
    AVAILABLE_LOCATIONS_QUERY,
  )
  return data.availableLocations ?? []
}

/** Persist home location / all-locations on the signed-in user profile. */
export async function updateMyLocation(
  locationId: string | null,
): Promise<
  Pick<
    CurrentUserGql,
    'id' | 'locationId' | 'accessAllLocations' | 'currentLocationId'
  >
> {
  if (!featureFlags.schemaFromGraphQL && !featureFlags.recordsFromGraphQL) {
    refuseLegacyFallback('updateMyLocation')
  }
  const data = await graphqlRequest<{
    updateMyLocation: Pick<
      CurrentUserGql,
      'id' | 'locationId' | 'accessAllLocations' | 'currentLocationId'
    >
  }>(UPDATE_MY_LOCATION_MUTATION, { locationId })
  return data.updateMyLocation
}