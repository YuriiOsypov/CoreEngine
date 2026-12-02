import { graphqlRequest } from './client'
import { featureFlags, refuseLegacyFallback } from './featureFlags'

/** Collection id of the PLATFORM regions entity (record page: `/object/regions/:id`). */
export const REGIONS_COLLECTION = 'regions'

export interface AppRegionProfileDto {
  address: Record<string, string> | null
  /** `files` id of the logo image. */
  logo: string | null
  phone: string | null
  email: string | null
  note: string | null
}

export interface AppRegionAdminDto extends AppRegionProfileDto {
  id: string
  name: string
  isActive: boolean
  userCount: number
}

export interface CreateAppRegionInput extends Partial<AppRegionProfileDto> {
  name: string
  isActive?: boolean | null
}

export interface UpdateAppRegionInput extends Partial<AppRegionProfileDto> {
  name?: string | null
  isActive?: boolean | null
}

const APP_REGION_FIELDS = /* GraphQL */ `
  id
  name
  isActive
  userCount
  address
  logo
  phone
  email
  note
`

const APP_REGIONS_ADMIN_QUERY = /* GraphQL */ `
  query AppRegionsAdmin {
    appRegionsAdmin {
      ${APP_REGION_FIELDS}
    }
  }
`

const CREATE_APP_REGION = /* GraphQL */ `
  mutation CreateAppRegion($input: CreateAppRegionInput!) {
    createAppRegion(input: $input) {
      ${APP_REGION_FIELDS}
    }
  }
`

const UPDATE_APP_REGION = /* GraphQL */ `
  mutation UpdateAppRegion($id: ID!, $input: UpdateAppRegionInput!) {
    updateAppRegion(id: $id, input: $input) {
      ${APP_REGION_FIELDS}
    }
  }
`

const DELETE_APP_REGION = /* GraphQL */ `
  mutation DeleteAppRegion($id: ID!) {
    deleteAppRegion(id: $id)
  }
`

function ensureGraphQl(): void {
  if (!featureFlags.schemaFromGraphQL && !featureFlags.recordsFromGraphQL) {
    refuseLegacyFallback('regionAdminApi')
  }
}

export async function fetchAppRegionsAdmin(): Promise<AppRegionAdminDto[]> {
  ensureGraphQl()
  const data = await graphqlRequest<{ appRegionsAdmin: AppRegionAdminDto[] }>(
    APP_REGIONS_ADMIN_QUERY,
  )
  return data.appRegionsAdmin ?? []
}

export async function createAppRegion(
  input: CreateAppRegionInput,
): Promise<AppRegionAdminDto> {
  ensureGraphQl()
  const data = await graphqlRequest<{ createAppRegion: AppRegionAdminDto }>(
    CREATE_APP_REGION,
    { input },
  )
  return data.createAppRegion
}

export async function updateAppRegion(
  id: string,
  input: UpdateAppRegionInput,
): Promise<AppRegionAdminDto> {
  ensureGraphQl()
  const data = await graphqlRequest<{ updateAppRegion: AppRegionAdminDto }>(
    UPDATE_APP_REGION,
    { id, input },
  )
  return data.updateAppRegion
}

export async function deleteAppRegion(id: string): Promise<boolean> {
  ensureGraphQl()
  const data = await graphqlRequest<{ deleteAppRegion: boolean }>(
    DELETE_APP_REGION,
    { id },
  )
  return Boolean(data.deleteAppRegion)
}
