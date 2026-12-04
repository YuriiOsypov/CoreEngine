import { featureFlags } from '@/core/graphql/featureFlags'
import { clearCurrentUserCache } from '@/core/currentUser'
import { clearCurrentRegion } from '@/core/locationContext'
import { clearEntityPermissionsCache } from '@/core/entityPermissions'
import { clearRolePreviewOverride } from '@/core/rolePreview'

const ACCESS_TOKEN_KEY = 'crm.auth.access_token'
const REFRESH_TOKEN_KEY = 'crm.auth.refresh_token'
const EXPIRES_AT_KEY = 'crm.auth.expires_at'
const MUST_CHANGE_PASSWORD_KEY = 'crm.auth.must_change_password'

function bffBaseUrl(): string {
  const graphqlUrl =
    (import.meta.env.VITE_GRAPHQL_URL as string | undefined)?.replace(/\/$/, '') ||
    'http://localhost:4000/graphql'
  const stripped = graphqlUrl.replace(/\/graphql\/?$/i, '')
  // Relative `/graphql` (Docker nginx) → same-origin; do not fall back to :4000.
  if (!stripped || stripped === '/') return ''
  return stripped
}

export interface AuthSession {
  accessToken: string
  refreshToken: string
  expiresAt: number
}

export interface AuthSessionResponse {
  access_token: string
  refresh_token: string
  expires: number
  must_change_password?: boolean
}

function browserStores(): { session: Storage; local: Storage } | null {
  if (typeof window === 'undefined') return null
  return { session: window.sessionStorage, local: window.localStorage }
}

function clearTokenKeys(store: Storage): void {
  store.removeItem(ACCESS_TOKEN_KEY)
  store.removeItem(REFRESH_TOKEN_KEY)
  store.removeItem(EXPIRES_AT_KEY)
}

function readFromStore(store: Storage): AuthSession | null {
  const accessToken = store.getItem(ACCESS_TOKEN_KEY)?.trim() || ''
  const refreshToken = store.getItem(REFRESH_TOKEN_KEY)?.trim() || ''
  const expiresAt = Number(store.getItem(EXPIRES_AT_KEY) || 0)
  if (!accessToken || !refreshToken) return null
  return { accessToken, refreshToken, expiresAt }
}

function writeToStore(store: Storage, session: AuthSession): void {
  store.setItem(ACCESS_TOKEN_KEY, session.accessToken)
  store.setItem(REFRESH_TOKEN_KEY, session.refreshToken)
  store.setItem(EXPIRES_AT_KEY, String(session.expiresAt))
}

export function canUseBffAuth(): boolean {
  const mode = import.meta.env.VITE_AUTH_MODE
  if (mode === 'bff') return true
  // Legacy `directus` auth mode is retired — treat like `none`.
  if (mode === 'directus' || mode === 'none') return false
  // Default: BFF session when GraphQL layouts are on.
  return featureFlags.layoutsFromGraphQL
}

export function readAuthSession(): AuthSession | null {
  const stores = browserStores()
  if (!stores) return null
  const local = readFromStore(stores.local)
  if (local) return local
  // Promote legacy tab-only sessions into localStorage (30-day persistence).
  const session = readFromStore(stores.session)
  if (session) {
    writeToStore(stores.local, session)
    clearTokenKeys(stores.session)
  }
  return session
}

export function hasAuthSession(): boolean {
  return Boolean(readAuthSession()?.accessToken)
}

if (typeof window !== 'undefined') {
  readAuthSession()
}

export function clearAuthSession(): void {
  const stores = browserStores()
  if (stores) {
    clearTokenKeys(stores.session)
    clearTokenKeys(stores.local)
    stores.local.removeItem('crm.auth.persistent')
    stores.local.removeItem(MUST_CHANGE_PASSWORD_KEY)
    stores.session.removeItem(MUST_CHANGE_PASSWORD_KEY)
  }
  clearRolePreviewOverride()
  clearCurrentRegion()
  clearCurrentUserCache()
  clearEntityPermissionsCache()
}

export function mustChangePasswordPending(): boolean {
  const stores = browserStores()
  if (!stores) return false
  return (
    stores.local.getItem(MUST_CHANGE_PASSWORD_KEY) === '1' ||
    stores.session.getItem(MUST_CHANGE_PASSWORD_KEY) === '1'
  )
}

export function clearMustChangePasswordPending(): void {
  const stores = browserStores()
  if (!stores) return
  stores.local.removeItem(MUST_CHANGE_PASSWORD_KEY)
  stores.session.removeItem(MUST_CHANGE_PASSWORD_KEY)
}

function writeMustChangePasswordFlag(required: boolean): void {
  const stores = browserStores()
  if (!stores) return
  if (required) {
    stores.local.setItem(MUST_CHANGE_PASSWORD_KEY, '1')
  } else {
    stores.local.removeItem(MUST_CHANGE_PASSWORD_KEY)
    stores.session.removeItem(MUST_CHANGE_PASSWORD_KEY)
  }
}

export function writeAuthSession(session: AuthSessionResponse): AuthSession {
  const expiresMs =
    typeof session.expires === 'number' && Number.isFinite(session.expires)
      ? session.expires * 1000
      : 15 * 60 * 1000
  const next: AuthSession = {
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    expiresAt: Date.now() + expiresMs,
  }
  const stores = browserStores()
  if (stores) {
    writeToStore(stores.local, next)
    clearTokenKeys(stores.session)
  }
  writeMustChangePasswordFlag(session.must_change_password === true)
  // New login must not inherit another user's "View as role" / region override.
  clearRolePreviewOverride()
  clearCurrentRegion()
  clearCurrentUserCache()
  clearEntityPermissionsCache()
  return next
}

const ACCESS_SKEW_MS = 30_000

/** In-tab single-flight; cross-tab uses `navigator.locks` when available. */
let refreshInFlight: Promise<AuthSession> | null = null

class AuthRequestError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'AuthRequestError'
    this.status = status
  }
}

function sessionStillFresh(session: AuthSession, skewMs = ACCESS_SKEW_MS): boolean {
  return session.expiresAt > Date.now() + skewMs
}

/**
 * Refresh access JWT. Survives BFF restarts: refresh rows live in Postgres and
 * signing uses JWT_SECRET from env — neither is process memory.
 */
async function runRefresh(session: AuthSession): Promise<AuthSession> {
  const attempt = async (): Promise<AuthSession> => {
    // Another tab may have already rotated while we waited for the lock.
    const current = readAuthSession()
    if (current && current.refreshToken !== session.refreshToken) {
      if (sessionStillFresh(current) || current.expiresAt > Date.now()) {
        return current
      }
    }
    const refreshToken = current?.refreshToken || session.refreshToken
    return refreshAuthSession(refreshToken)
  }

  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('crm-auth-refresh', attempt)
  }
  return attempt()
}

export async function getSessionAccessToken(): Promise<string | null> {
  const session = readAuthSession()
  if (!session) return null

  if (sessionStillFresh(session)) {
    return session.accessToken
  }

  try {
    if (!refreshInFlight) {
      refreshInFlight = runRefresh(session).finally(() => {
        refreshInFlight = null
      })
    }
    const refreshed = await refreshInFlight
    return refreshed.accessToken
  } catch (err) {
    const latest = readAuthSession()
    // Losing refresh race: peer already wrote a newer session — keep it.
    if (latest && latest.refreshToken !== session.refreshToken) {
      if (sessionStillFresh(latest) || latest.expiresAt > Date.now()) {
        return latest.accessToken
      }
    }

    const status = err instanceof AuthRequestError ? err.status : 0
    // BFF restart / network blip: keep localStorage so the next call can retry.
    if (status === 0 || status >= 500) {
      return session.expiresAt > Date.now() ? session.accessToken : null
    }

    // Definitive auth rejection for the same refresh token still in storage.
    if (!latest || latest.refreshToken === session.refreshToken) {
      clearAuthSession()
    }
    return null
  }
}

/**
 * Token for BFF Authorization — session JWT only (with refresh).
 * Directus static tokens stay server-side (`DIRECTUS_TOKEN` in the BFF adapter).
 */
export async function getAccessToken(): Promise<string | null> {
  return getSessionAccessToken()
}

async function authRequest<T>(
  path: string,
  body: Record<string, unknown>,
): Promise<T> {
  const response = await fetch(`${bffBaseUrl()}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    credentials: 'include',
    body: JSON.stringify(body),
  })
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: string })
    | { error?: string }
    | null
  if (!response.ok) {
    throw new AuthRequestError(
      (payload && typeof payload === 'object' && 'error' in payload
        ? payload.error
        : null) || `Auth HTTP ${response.status}`,
      response.status,
    )
  }
  return payload as T
}

export async function loginWithBff(input: {
  email: string
  password: string
}): Promise<AuthSession & { mustChangePassword: boolean }> {
  const session = await authRequest<AuthSessionResponse>('/auth/login', {
    email: input.email,
    password: input.password,
  })
  clearOidcBrowserSessionFlag()
  const written = writeAuthSession(session)
  return {
    ...written,
    mustChangePassword: session.must_change_password === true,
  }
}

export async function changePasswordWithBff(input: {
  currentPassword: string
  newPassword: string
}): Promise<void> {
  const accessToken = await getAccessToken()
  if (!accessToken) {
    throw new AuthRequestError('Authentication required', 401)
  }
  const response = await fetch(`${bffBaseUrl()}/auth/change-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    credentials: 'include',
    body: JSON.stringify({
      current_password: input.currentPassword,
      new_password: input.newPassword,
    }),
  })
  const payload = (await response.json().catch(() => null)) as {
    error?: string
  } | null
  if (!response.ok) {
    throw new AuthRequestError(
      (payload && typeof payload === 'object' && payload.error) ||
        `Auth HTTP ${response.status}`,
      response.status,
    )
  }
  clearMustChangePasswordPending()
  // Password change revokes refresh tokens server-side — clear local session.
  clearAuthSession()
}

export async function refreshAuthSession(
  refreshToken: string,
): Promise<AuthSession> {
  const session = await authRequest<AuthSessionResponse>('/auth/refresh', {
    refresh_token: refreshToken,
  })
  return writeAuthSession(session)
}

const OIDC_SESSION_FLAG_KEY = 'coreengine.auth.viaOidc'

export function markOidcBrowserSession(): void {
  try {
    localStorage.setItem(OIDC_SESSION_FLAG_KEY, '1')
  } catch {
    /* ignore quota / private mode */
  }
}

function clearOidcBrowserSessionFlag(): void {
  try {
    localStorage.removeItem(OIDC_SESSION_FLAG_KEY)
  } catch {
    /* ignore */
  }
}

function hadOidcBrowserSession(): boolean {
  try {
    return localStorage.getItem(OIDC_SESSION_FLAG_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Revoke BFF session. When the browser signed in via OIDC, also POSTs to
 * `/auth/oidc/logout` so the IdP session ends (`id_token_hint` cookie).
 * Callers must not navigate away when `idpLogout` is true.
 */
export async function logoutWithBff(): Promise<{ idpLogout: boolean }> {
  const session = readAuthSession()
  const endIdp = hadOidcBrowserSession()
  try {
    if (session?.refreshToken) {
      await authRequest<{ ok: boolean }>('/auth/logout', {
        refresh_token: session.refreshToken,
        access_token: session.accessToken,
      })
    }
  } finally {
    clearAuthSession()
    clearOidcBrowserSessionFlag()
  }
  if (endIdp) {
    const status = await fetchOidcStatus()
    if (status.enabled) {
      // POST (not GET) so a simple img/link cannot trigger IdP cookie clear.
      const form = document.createElement('form')
      form.method = 'POST'
      form.action = `${bffBaseUrl()}/auth/oidc/logout?redirect=${encodeURIComponent('/login')}`
      form.style.display = 'none'
      document.body.appendChild(form)
      form.submit()
      return { idpLogout: true }
    }
  }
  return { idpLogout: false }
}

export interface OidcStatus {
  enabled: boolean
  displayName: string
  /** False when AUTH_LOCAL_LOGIN_ENABLED=false (SSO-only). Defaults true. */
  localLoginEnabled: boolean
}

export async function fetchOidcStatus(): Promise<OidcStatus> {
  try {
    const response = await fetch(`${bffBaseUrl()}/auth/oidc/status`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'include',
    })
    if (!response.ok) {
      return { enabled: false, displayName: 'SSO', localLoginEnabled: true }
    }
    const payload = (await response.json().catch(() => null)) as {
      enabled?: unknown
      displayName?: unknown
      localLoginEnabled?: unknown
    } | null
    return {
      enabled: payload?.enabled === true,
      displayName:
        typeof payload?.displayName === 'string' && payload.displayName.trim()
          ? payload.displayName.trim()
          : 'SSO',
      localLoginEnabled: payload?.localLoginEnabled !== false,
    }
  } catch {
    return { enabled: false, displayName: 'SSO', localLoginEnabled: true }
  }
}

/** Browser navigates to BFF → IdP; do not fetch() — full redirect required. */
export function startOidcLogin(redirectPath = '/'): void {
  const redirect =
    redirectPath.startsWith('/') && !redirectPath.startsWith('//')
      ? redirectPath
      : '/'
  const url = new URL(`${bffBaseUrl()}/auth/oidc/login`)
  url.searchParams.set('redirect', redirect)
  window.location.assign(url.toString())
}

export async function completeOidcTicket(
  ticket: string,
): Promise<AuthSession> {
  const session = await authRequest<AuthSessionResponse>('/auth/oidc/session', {
    ticket,
  })
  markOidcBrowserSession()
  return writeAuthSession(session)
}
