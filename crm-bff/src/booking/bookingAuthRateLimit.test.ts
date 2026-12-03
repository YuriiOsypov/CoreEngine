import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../auth/pgRateLimit.js', () => ({
  pgRateLimitPeek: vi.fn(),
  pgRateLimitConsume: vi.fn(),
  pgRateLimitReset: vi.fn(),
  pgRateLimitPruneExpired: vi.fn(),
}))

import {
  clearRateLimitBuckets,
  rateLimitConsume,
  rateLimitPeek,
} from '../auth/rateLimit.js'
import {
  pgRateLimitConsume,
  pgRateLimitPeek,
  pgRateLimitReset,
} from '../auth/pgRateLimit.js'
import {
  BOOKING_AUTH_MAX_FAILURES,
  BOOKING_AUTH_WINDOW_MS,
  bookingAuthRateLimitKey,
} from './bookingGuards.js'
import {
  clearBookingAuthRateLimitMemory,
  consumeBookingAuthRateLimit,
  peekBookingAuthRateLimit,
  resetBookingAuthRateLimit,
  resetBookingAuthRateLimitFallbackFlag,
} from './bookingAuthRateLimit.js'

describe('bookingAuthRateLimit', () => {
  beforeEach(() => {
    vi.mocked(pgRateLimitPeek).mockReset()
    vi.mocked(pgRateLimitConsume).mockReset()
    vi.mocked(pgRateLimitReset).mockReset()
    clearBookingAuthRateLimitMemory()
    resetBookingAuthRateLimitFallbackFlag()
  })

  afterEach(() => {
    clearRateLimitBuckets()
  })

  it('uses Postgres when available', async () => {
    vi.mocked(pgRateLimitPeek).mockResolvedValueOnce({ ok: true })
    await expect(peekBookingAuthRateLimit('1.2.3.4')).resolves.toEqual({
      ok: true,
    })
    expect(pgRateLimitPeek).toHaveBeenCalledWith(
      bookingAuthRateLimitKey('1.2.3.4'),
      BOOKING_AUTH_MAX_FAILURES,
    )

    vi.mocked(pgRateLimitConsume).mockResolvedValueOnce({ ok: true })
    await consumeBookingAuthRateLimit('1.2.3.4')
    expect(pgRateLimitConsume).toHaveBeenCalledWith(
      bookingAuthRateLimitKey('1.2.3.4'),
      BOOKING_AUTH_MAX_FAILURES,
      BOOKING_AUTH_WINDOW_MS,
    )
  })

  it('falls back to in-process buckets when Postgres errors', async () => {
    vi.mocked(pgRateLimitPeek).mockRejectedValueOnce(new Error('relation missing'))
    await expect(peekBookingAuthRateLimit('10.0.0.1')).resolves.toEqual({
      ok: true,
    })

    vi.mocked(pgRateLimitConsume).mockRejectedValue(
      new Error('relation missing'),
    )
    for (let i = 0; i < BOOKING_AUTH_MAX_FAILURES; i += 1) {
      await consumeBookingAuthRateLimit('10.0.0.1')
    }
    const key = bookingAuthRateLimitKey('10.0.0.1')
    expect(rateLimitPeek(key, BOOKING_AUTH_MAX_FAILURES).ok).toBe(false)
    // Local consume still tracked when PG is down.
    expect(
      rateLimitConsume(key, BOOKING_AUTH_MAX_FAILURES, BOOKING_AUTH_WINDOW_MS)
        .ok,
    ).toBe(false)
  })

  it('reset clears Postgres and memory fallback', async () => {
    const key = bookingAuthRateLimitKey('8.8.8.8')
    rateLimitConsume(key, BOOKING_AUTH_MAX_FAILURES, BOOKING_AUTH_WINDOW_MS)
    vi.mocked(pgRateLimitReset).mockResolvedValueOnce(undefined)
    await resetBookingAuthRateLimit('8.8.8.8')
    expect(pgRateLimitReset).toHaveBeenCalledWith(key)
    expect(rateLimitPeek(key, BOOKING_AUTH_MAX_FAILURES).ok).toBe(true)
  })
})
