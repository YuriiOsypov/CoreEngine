import { bearerToken } from '../auth/tokenClaims.js'
import { verifyAccessToken } from '../auth/jwt.js'
import {
  hasAppUsers,
  postgresFetchMe,
  postgresListUsers,
  postgresUpdateUserProfile,
} from './postgresUsers.js'
import {
  isMcpCredentialToken,
  resolveMeFromMcpToken,
  type McpCredentialScope,
} from '../mcp/credentials.js'

export interface MeUser {
  /**
   * Effective id for Owner RLS / share reads: `app_users.backend_user_id`
   * (not the UUID PK). Under role preview this becomes a sample user of that
   * role; audit stamps use `auditActorId` instead.
   */
  id: string | null
  /**
   * Real session actor when role-previewing (audit `user_created` / `user_updated`).
   * Absent when not previewing — callers fall back to `id`.
   */
  auditActorId?: string | null
  firstName: string | null
  lastName: string | null
  email: string | null
  adminAccess: boolean
  roleId: string | null
  roleName: string | null
  roleAdminAccess: boolean
  /** Admin or role.can_author_reports — may author own-role report settings. */
  canAuthorReports: boolean
  /**
   * Assigned home region on `app_users` (verified identity).
   * Used for stamp/filter when accessAllLocations is false.
   */
  locationId?: string | null
  /**
   * Explicit grant to skip region filter (not implied by admin).
   * Audited when changed in Setup → Users.
   */
  accessAllLocations?: boolean
  /**
   * Effective region for stamp/filter (= regionId when scoped).
   * Never taken from the request.
   */
  currentLocationId?: string | null
  /**
   * Request-scoped cache of {@link resolveLocationScope} (deny|scoped|all).
   * Attached mutably so relation expand / rollups / related filters do not
   * re-query `app_locations` per row.
   */
  locationScope?: {
    mode: 'deny' | 'scoped' | 'all'
    locationId: string | null
  } | null
  /** From app_user_credentials — blocks API until changed (except change-password / me). */
  mustChangePassword: boolean
  /**
   * When set, auth came from a dedicated MCP credential (not a web session JWT).
   * Tool access is limited to these scopes (`read` | `write` | `schema`).
   */
  mcpScopes?: McpCredentialScope[] | null
  mcpCredentialId?: string | null
}

interface ListUsersOptions {
  ids?: string[] | null
  search?: string | null
  /** Exact email match (case-insensitive) for unique `email:value` lookups. */
  emailEq?: string | null
  fields?: string[] | null
  limit?: number | null
  sort?: string[] | null
  /** Admins only — non-admins never receive email in list projections. */
  includeEmail?: boolean
  /** Detail-by-id may include inactive users. */
  includeInactive?: boolean
}

/**
 * `app_users` only (legacy users fallback retired in the live BFF).
 */
export async function listUsers(
  options: ListUsersOptions,
): Promise<Record<string, unknown>[]> {
  if (!(await hasAppUsers())) return []
  return postgresListUsers(options)
}

/** Profile/layout fields only — role / is_active / passwords stay on Setup → Users. */
export async function updateUserProfile(
  id: string,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!(await hasAppUsers())) throw new Error(`User not found: ${id}`)
  return postgresUpdateUserProfile(id, data)
}

function emptyMe(): MeUser {
  return {
    id: null,
    firstName: null,
    lastName: null,
    email: null,
    adminAccess: false,
    roleId: null,
    roleName: null,
    roleAdminAccess: false,
    canAuthorReports: false,
    locationId: null,
    accessAllLocations: false,
    currentLocationId: null,
    locationScope: null,
    mustChangePassword: false,
  }
}

/**
 * Resolve GraphQL `me` from a **verified** BFF JWT + `app_users` only.
 * No env / Directus static-token fallbacks — missing Authorization is anonymous.
 * Admin / role flags come from the database only (never JWT claims).
 * Deleted or inactive users → empty me even if the JWT is still unexpired.
 *
 * MCP credentials (`ce_mcp_…`) are refused unless `allowMcpCredential` is true
 * (MCP HTTP / tools only). They must not work as Bearer tokens on GraphQL/REST.
 */
export async function fetchMe(options?: {
  authorization?: string | null
  /** Accept opaque MCP credentials (default false — GraphQL/REST/Setup refuse them). */
  allowMcpCredential?: boolean
}): Promise<MeUser> {
  try {
    if (!(await hasAppUsers())) return emptyMe()

    const token = bearerToken(options?.authorization)
    if (!token) return emptyMe()

    if (isMcpCredentialToken(token)) {
      if (!options?.allowMcpCredential) return emptyMe()
      return (await resolveMeFromMcpToken(token)) ?? emptyMe()
    }

    const claims = verifyAccessToken(token)
    if (!claims?.id) return emptyMe()

    // No claim-built identity when the DB row is missing / inactive.
    return (await postgresFetchMe(claims.id, { iat: claims.iat, jti: claims.jti })) ?? emptyMe()
  } catch (error) {
    console.warn('[me] app_users lookup failed', error)
  }
  return emptyMe()
}
