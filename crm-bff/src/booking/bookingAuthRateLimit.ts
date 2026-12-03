/**
 * Booking failed-API-key rate limit: Postgres first (shared across replicas),
 * in-process fallback if the table/query is unavailable.
 */
import {
  clearRateLimitBuckets,
  rateLimitConsume,
  rateLimitPeek,
  rateLimitReset,
} from '../auth/rateLimit.js'
import {
  pgRateLimitConsume,
  pgRateLimitPeek,
  pgRateLimitPruneExpired,
  pgRateLimitReset,
  type RateLimitResult,
} from '../auth/pgRateLimit.js'
import {
  BOOKING_AUTH_MAX_FAILURES,
  BOOKING_AUTH_WINDOW_MS,
  bookingAuthRateLimitKey,
} from './bookingGuards.js'

let warnedPgFallback = false
let pruneCounter = 0

function warnFallback(err: unknown): void {
  if (warnedPgFallback) return
  warnedPgFallback = true
  const message = err instanceof Error ? err.message : String(err)
  console.warn(
    `[booking-auth] Postgres rate limit unavailable (${message}); falling back to in-process buckets (per instance only)`,
  )
}

/** Test helper. */
export function resetBookingAuthRateLimitFallbackFlag(): void {
  warnedPgFallback = false
  pruneCounter = 0
}

export async function peekBookingAuthRateLimit(
  clientIp: string,
): Promise<RateLimitResult> {
  const key = bookingAuthRateLimitKey(clientIp)
  try {
    return await pgRateLimitPeek(key, BOOKING_AUTH_MAX_FAILURES)
  } catch (err) {
    warnFallback(err)
    return rateLimitPeek(key, BOOKING_AUTH_MAX_FAILURES)
  }
}

export async function consumeBookingAuthRateLimit(
  clientIp: string,
): Promise<RateLimitResult> {
  const key = bookingAuthRateLimitKey(clientIp)
  try {
    const result = await pgRateLimitConsume(
      key,
      BOOKING_AUTH_MAX_FAILURES,
      BOOKING_AUTH_WINDOW_MS,
    )
    pruneCounter += 1
    if (pruneCounter % 50 === 0) {
      void pgRateLimitPruneExpired().catch(() => undefined)
    }
    return result
  } catch (err) {
    warnFallback(err)
    return rateLimitConsume(
      key,
      BOOKING_AUTH_MAX_FAILURES,
      BOOKING_AUTH_WINDOW_MS,
    )
  }
}

export async function resetBookingAuthRateLimit(
  clientIp: string,
): Promise<void> {
  const key = bookingAuthRateLimitKey(clientIp)
  try {
    await pgRateLimitReset(key)
  } catch (err) {
    warnFallback(err)
  }
  // Always clear local fallback bucket so a later PG outage cannot revive a lock.
  rateLimitReset(key)
}

/** Test helper — clear in-process fallback buckets. */
export function clearBookingAuthRateLimitMemory(): void {
  clearRateLimitBuckets()
}
