import { graphqlRequest } from './client'
import { featureFlags, refuseLegacyFallback } from './featureFlags'

/** Collection id of the PLATFORM location entity (record page: `/object/location/:id`). */
export const LOCATIONS_COLLECTION = 'location'

export interface AppLocationProfileDto {
  address: Record<string, string> | null
  logo: string | null
  region: string | null
  phone: string | null
  email: string | null
  note: string | null
}

export interface AppLocationAdminDto extends AppLocationProfileDto {
  id: string
  name: string
  isActive: boolean
  userCount: number
}

export interface CreateAppLocationInput extends Partial<AppLocationProfileDto> {
  name: string
  isActive?: boolean | null
}

export interface UpdateAppLocationInput extends Partial<AppLocationProfileDto> {
  name?: string | null
  isActive?: boolean | null
}

const APP_LOCATION_FIELDS = /* GraphQL */ `
  id
  name
  isActive
  userCount
  address
  logo
  region
  phone
  email
  note
`

const APP_LOCATIONS_ADMIN_QUERY = /* GraphQL */ `
  query AppLocationsAdmin {
    appLocationsAdmin {
      ${APP_LOCATION_FIELDS}
    }
  }
`

const CREATE_APP_LOCATION = /* GraphQL */ `
  mutation CreateAppLocation($input: CreateAppLocationInput!) {
    createAppLocation(input: $input) {
      ${APP_LOCATION_FIELDS}
    }
  }
`

const UPDATE_APP_LOCATION = /* GraphQL */ `
  mutation UpdateAppLocation($id: ID!, $input: UpdateAppLocationInput!) {
    updateAppLocation(id: $id, input: $input) {
      ${APP_LOCATION_FIELDS}
    }
  }
`

const DELETE_APP_LOCATION = /* GraphQL */ `
  mutation DeleteAppLocation($id: ID!) {
    deleteAppLocation(id: $id)
  }
`

function ensureGraphQl(): void {
  if (!featureFlags.schemaFromGraphQL && !featureFlags.recordsFromGraphQL) {
    refuseLegacyFallback('locationAdminApi')
  }
}

export async function fetchAppLocationsAdmin(): Promise<AppLocationAdminDto[]> {
  ensureGraphQl()
  const data = await graphqlRequest<{ appLocationsAdmin: AppLocationAdminDto[] }>(
    APP_LOCATIONS_ADMIN_QUERY,
  )
  return data.appLocationsAdmin ?? []
}

export async function createAppLocation(
  input: CreateAppLocationInput,
): Promise<AppLocationAdminDto> {
  ensureGraphQl()
  const data = await graphqlRequest<{ createAppLocation: AppLocationAdminDto }>(
    CREATE_APP_LOCATION,
    { input },
  )
  return data.createAppLocation
}

export async function updateAppLocation(
  id: string,
  input: UpdateAppLocationInput,
): Promise<AppLocationAdminDto> {
  ensureGraphQl()
  const data = await graphqlRequest<{ updateAppLocation: AppLocationAdminDto }>(
    UPDATE_APP_LOCATION,
    { id, input },
  )
  return data.updateAppLocation
}

export async function deleteAppLocation(id: string): Promise<boolean> {
  ensureGraphQl()
  const data = await graphqlRequest<{ deleteAppLocation: boolean }>(
    DELETE_APP_LOCATION,
    { id },
  )
  return Boolean(data.deleteAppLocation)
}