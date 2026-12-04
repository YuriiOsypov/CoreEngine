/**
 * Shared GraphQL / REST access guards.
 */
import { fetchMe, type MeUser } from '../adapters/usersAdapter.js'
import {
  applyRolePreview,
  type AuthContextWithPreview,
} from './rolePreview.js'
import { applyLocationContext } from './locationContext.js'

export type AuthContext = AuthContextWithPreview

export const PASSWORD_CHANGE_REQUIRED = 'Password change required'

export type AuthGuardOptions = {
  /**
   * Allow callers that still have must_change_password set
   * (change-password + GraphQL `me` only).
   */
  allowPasswordChange?: boolean
  /**
   * When true (default), admins with `X-Role-Preview` are treated as that role
   * for ACL, field security, and Owner RLS (sample user of the role). Keep
   * false for GraphQL `me` so the UI still knows the session is admin
   * (`rolePreviewActorId` exposes the effective RLS actor separately).
   */
  applyRolePreview?: boolean
  /**
   * Accept opaque `ce_mcp_…` credentials. Default false — GraphQL/REST/Setup
   * must not treat MCP tokens as session Bearers. Only `/api/v1/mcp` + tools.
   */
  allowMcpCredential?: boolean
}

function assertNoPendingPasswordChange(
  me: MeUser,
  options?: AuthGuardOptions,
): void {
  if (me.mustChangePassword && !options?.allowPasswordChange) {
    throw new Error(PASSWORD_CHANGE_REQUIRED)
  }
}

/** Any logged-in user — rejects missing/invalid Bearer JWT. */
export async function requireAuthenticatedUser(
  ctx: AuthContext | undefined,
  options?: AuthGuardOptions,
): Promise<MeUser> {
  if (!ctx?.authorization) {
    throw new Error('Authentication required')
  }
  const me = await fetchMe({
    authorization: ctx.authorization,
    allowMcpCredential: options?.allowMcpCredential === true,
  })
  if (!me?.id) {
    throw new Error('Authentication required')
  }
  assertNoPendingPasswordChange(me, options)
  let next = me
  if (options?.applyRolePreview !== false) {
    next = await applyRolePreview(next, ctx.rolePreview)
  }
  return applyLocationContext(next)
}

/** Setup / registry / admin ops — admin Bearer JWT required. */
export async function requireAdminAccess(
  ctx: AuthContext | undefined,
  options?: AuthGuardOptions,
): Promise<MeUser> {
  if (!ctx?.authorization) {
    throw new Error('Admin access required')
  }
  // Never apply role preview here — Setup must keep real admin privileges.
  const me = await fetchMe({
    authorization: ctx.authorization,
    allowMcpCredential: options?.allowMcpCredential === true,
  })
  if (!(me.adminAccess || me.roleAdminAccess)) {
    throw new Error('Admin access required')
  }
  assertNoPendingPasswordChange(me, options)
  return applyLocationContext(me)
}

/** Settings / recent views scoped to the caller (admins may act for any userId). */
export async function requireSelfOrAdmin(
  ctx: AuthContext | undefined,
  userId: string,
  options?: AuthGuardOptions,
): Promise<MeUser> {
  const me = await requireAuthenticatedUser(ctx, options)
  if (me.adminAccess || me.roleAdminAccess) return me
  if (String(me.id) !== String(userId)) {
    throw new Error('Permission denied')
  }
  return me
}
