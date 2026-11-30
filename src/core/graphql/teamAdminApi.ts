import { graphqlRequest } from './client'
import { featureFlags, refuseLegacyFallback } from './featureFlags'

export interface AppTeamAdminDto {
  id: string
  name: string
  isActive: boolean
  memberCount: number
  memberUserIds: string[]
}

export interface CreateAppTeamInput {
  name: string
  isActive?: boolean | null
}

export interface UpdateAppTeamInput {
  name?: string | null
  isActive?: boolean | null
}

const APP_TEAMS_ADMIN_QUERY = /* GraphQL */ `
  query AppTeamsAdmin {
    appTeamsAdmin {
      id
      name
      isActive
      memberCount
      memberUserIds
    }
  }
`

const CREATE_APP_TEAM = /* GraphQL */ `
  mutation CreateAppTeam($input: CreateAppTeamInput!) {
    createAppTeam(input: $input) {
      id
      name
      isActive
      memberCount
      memberUserIds
    }
  }
`

const UPDATE_APP_TEAM = /* GraphQL */ `
  mutation UpdateAppTeam($id: ID!, $input: UpdateAppTeamInput!) {
    updateAppTeam(id: $id, input: $input) {
      id
      name
      isActive
      memberCount
      memberUserIds
    }
  }
`

const DELETE_APP_TEAM = /* GraphQL */ `
  mutation DeleteAppTeam($id: ID!) {
    deleteAppTeam(id: $id)
  }
`

const REPLACE_TEAM_MEMBERS = /* GraphQL */ `
  mutation ReplaceTeamMembers($teamId: ID!, $userIds: [ID!]!) {
    replaceTeamMembers(teamId: $teamId, userIds: $userIds) {
      id
      name
      isActive
      memberCount
      memberUserIds
    }
  }
`

function ensureGraphQl(): void {
  if (!featureFlags.schemaFromGraphQL && !featureFlags.recordsFromGraphQL) {
    refuseLegacyFallback('teamAdminApi')
  }
}

export async function fetchAppTeamsAdmin(): Promise<AppTeamAdminDto[]> {
  ensureGraphQl()
  const data = await graphqlRequest<{ appTeamsAdmin: AppTeamAdminDto[] }>(
    APP_TEAMS_ADMIN_QUERY,
  )
  return data.appTeamsAdmin ?? []
}

export async function createAppTeam(
  input: CreateAppTeamInput,
): Promise<AppTeamAdminDto> {
  ensureGraphQl()
  const data = await graphqlRequest<{ createAppTeam: AppTeamAdminDto }>(
    CREATE_APP_TEAM,
    { input },
  )
  return data.createAppTeam
}

export async function updateAppTeam(
  id: string,
  input: UpdateAppTeamInput,
): Promise<AppTeamAdminDto> {
  ensureGraphQl()
  const data = await graphqlRequest<{ updateAppTeam: AppTeamAdminDto }>(
    UPDATE_APP_TEAM,
    { id, input },
  )
  return data.updateAppTeam
}

export async function deleteAppTeam(id: string): Promise<boolean> {
  ensureGraphQl()
  const data = await graphqlRequest<{ deleteAppTeam: boolean }>(DELETE_APP_TEAM, {
    id,
  })
  return Boolean(data.deleteAppTeam)
}

export async function replaceTeamMembers(
  teamId: string,
  userIds: string[],
): Promise<AppTeamAdminDto> {
  ensureGraphQl()
  const data = await graphqlRequest<{ replaceTeamMembers: AppTeamAdminDto }>(
    REPLACE_TEAM_MEMBERS,
    { teamId, userIds },
  )
  return data.replaceTeamMembers
}
