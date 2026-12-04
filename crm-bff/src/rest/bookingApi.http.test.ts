import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../booking/bookingAuth.js', () => ({
  resolveMeFromBookingApiKey: vi.fn(),
}))

vi.mock('../booking/bookingAuthRateLimit.js', () => ({
  peekBookingAuthRateLimit: vi.fn(),
  consumeBookingAuthRateLimit: vi.fn(),
  resetBookingAuthRateLimit: vi.fn(),
}))

vi.mock('../booking/bookingTime.js', () => ({
  resolveOrgTimeZone: vi.fn(async () => 'Europe/Rome'),
  bookingAppointmentName: vi.fn(),
  parseScheduleInstant: vi.fn(),
}))

vi.mock('../adapters/recordsAdapter.js', () => ({
  createRecord: vi.fn(),
  findManyRecords: vi.fn(),
  findOneRecord: vi.fn(),
  softDeleteRecord: vi.fn(),
  updateRecord: vi.fn(),
}))

vi.mock('../booking/bookingLock.js', () => ({
  withBookingPractitionerLock: vi.fn(async (_id: string, fn: () => unknown) =>
    fn(),
  ),
}))

vi.mock('../booking/bookingMatch.js', () => ({
  idempotencyPayloadMatches: vi.fn(),
  isAppointmentOverlapConstraintError: vi.fn(() => false),
  patientMatchLocationSql: vi.fn(),
}))

vi.mock('../booking/bookingLocations.js', () => ({
  locationAllowedForRegion: vi.fn(),
  resolveRegionContactsByIds: vi.fn(),
  resolveRegionContactsByLocationIds: vi.fn(),
  resolveRegionIdForLocation: vi.fn(),
}))

vi.mock('../adapters/records/relations.js', () => ({
  fkIdFromValue: vi.fn((v: unknown) => String(v ?? '')),
}))

vi.mock('../auth/locationContext.js', () => ({
  resolveLocationScope: vi.fn(async () => ({ mode: 'all' })),
}))

vi.mock('../db/pool.js', () => ({
  query: vi.fn(),
}))

import { resolveMeFromBookingApiKey } from '../booking/bookingAuth.js'
import {
  consumeBookingAuthRateLimit,
  peekBookingAuthRateLimit,
  resetBookingAuthRateLimit,
} from '../booking/bookingAuthRateLimit.js'
import { resolveOrgTimeZone } from '../booking/bookingTime.js'
import { registerBookingRestApi } from './bookingApi.js'

describe('booking HTTP path', () => {
  beforeEach(() => {
    vi.mocked(peekBookingAuthRateLimit).mockReset()
    vi.mocked(consumeBookingAuthRateLimit).mockReset()
    vi.mocked(resetBookingAuthRateLimit).mockReset()
    vi.mocked(resolveMeFromBookingApiKey).mockReset()
    vi.mocked(resolveOrgTimeZone).mockReset()
    vi.mocked(peekBookingAuthRateLimit).mockResolvedValue({ ok: true })
    vi.mocked(consumeBookingAuthRateLimit).mockResolvedValue({ ok: true })
    vi.mocked(resetBookingAuthRateLimit).mockResolvedValue(undefined)
    vi.mocked(resolveOrgTimeZone).mockResolvedValue('Europe/Rome')
  })

  afterEach(async () => {
    vi.clearAllMocks()
  })

  async function buildApp() {
    const app = Fastify()
    await registerBookingRestApi(app)
    await app.ready()
    return app
  }

  it('GET /api/v1/booking/meta → 401 without a valid key', async () => {
    vi.mocked(resolveMeFromBookingApiKey).mockResolvedValueOnce(null)
    const app = await buildApp()
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/booking/meta',
      })
      expect(res.statusCode).toBe(401)
      expect(res.json()).toEqual({ error: 'Booking API key required' })
      expect(consumeBookingAuthRateLimit).toHaveBeenCalled()
      expect(resetBookingAuthRateLimit).not.toHaveBeenCalled()
    } finally {
      await app.close()
    }
  })

  it('GET /api/v1/booking/meta → 429 when failed-key limit is locked', async () => {
    vi.mocked(peekBookingAuthRateLimit).mockResolvedValueOnce({
      ok: false,
      retryAfterSec: 42,
    })
    const app = await buildApp()
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/booking/meta',
        headers: { authorization: 'Bearer bad' },
      })
      expect(res.statusCode).toBe(429)
      expect(res.headers['retry-after']).toBe('42')
      expect(res.json()).toEqual({ error: 'Too many booking auth attempts' })
      expect(resolveMeFromBookingApiKey).not.toHaveBeenCalled()
    } finally {
      await app.close()
    }
  })

  it('GET /api/v1/booking/meta → 200 with timeZone when key resolves', async () => {
    vi.mocked(resolveMeFromBookingApiKey).mockResolvedValueOnce({
      id: 'svc-1',
      email: 'booking@example.com',
      isAdmin: false,
    } as never)
    const app = await buildApp()
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/booking/meta',
        headers: { authorization: 'Bearer ce_book_ok' },
      })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ timeZone: 'Europe/Rome' })
      expect(resetBookingAuthRateLimit).toHaveBeenCalled()
      expect(consumeBookingAuthRateLimit).not.toHaveBeenCalled()
    } finally {
      await app.close()
    }
  })
})
