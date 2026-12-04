/**
 * Opaque booking API key → MeUser for ScheduleEngine hub connector.
 *
 * Env:
 *   BOOKING_API_KEY          — secret bearer (prefix ce_book_ recommended)
 *   BOOKING_SERVICE_USER_ID  — app_users.backend_user_id of the service user
 */
import { timingSafeEqual } from 'node:crypto'
import { postgresFetchMe } from '../adapters/postgresUsers.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import { applyLocationContext } from '../auth/locationContext.js'

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

export function configuredBookingApiKey(): string | null {
  const key = String(process.env.BOOKING_API_KEY || '').trim()
  return key || null
}

export async function resolveMeFromBookingApiKey(
  authorization: string | null | undefined,
): Promise<MeUser | null> {
  const expected = configuredBookingApiKey()
  const serviceUserId = String(process.env.BOOKING_SERVICE_USER_ID || '').trim()
  if (!expected || !serviceUserId) return null

  const header = String(authorization || '').trim()
  const token = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim()
    : header
  if (!token || !safeEqual(token, expected)) return null

  const me = await postgresFetchMe(serviceUserId)
  if (!me?.id) return null
  return applyLocationContext({
    ...me,
    mustChangePassword: false,
  })
}
