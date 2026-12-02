import { describe, expect, it } from 'vitest'
import {
  assertAvailabilityRange,
  assertDurationMatches,
  assertNotInPast,
  AVAILABILITY_MAX_RANGE_MS,
  bookingAuthRateLimitKey,
  bookingPractitionerLockKey,
  intervalContained,
} from './bookingGuards.js'

describe('bookingGuards', () => {
  it('namespaces practitioner locks and auth buckets', () => {
    expect(bookingPractitionerLockKey(' p1 ')).toBe(
      'ce:booking:practitioner:p1',
    )
    expect(bookingAuthRateLimitKey('1.2.3.4')).toBe('booking-auth:1.2.3.4')
    expect(bookingAuthRateLimitKey('')).toBe('booking-auth:anon')
  })

  it('rejects past starts beyond skew', () => {
    const now = Date.parse('2026-12-02T12:00:00.000Z')
    expect(() =>
      assertNotInPast(new Date('2026-12-02T11:58:00.000Z'), now),
    ).toThrow(/past/)
    expect(() =>
      assertNotInPast(new Date('2026-12-02T11:59:30.000Z'), now),
    ).not.toThrow()
  })

  it('requires endsAt to match service duration exactly', () => {
    const start = new Date('2026-12-02T10:00:00.000Z')
    const endOk = new Date('2026-12-02T10:15:00.000Z')
    const endBad = new Date('2026-12-02T10:30:00.000Z')
    expect(() => assertDurationMatches(start, endOk, 15)).not.toThrow()
    expect(() => assertDurationMatches(start, endBad, 15)).toThrow(/15/)
  })

  it('caps availability range at 31 days', () => {
    const start = new Date('2026-01-01T00:00:00.000Z')
    const ok = new Date(start.getTime() + AVAILABILITY_MAX_RANGE_MS)
    const over = new Date(start.getTime() + AVAILABILITY_MAX_RANGE_MS + 1)
    expect(() => assertAvailabilityRange(start, ok)).not.toThrow()
    expect(() => assertAvailabilityRange(start, over)).toThrow(/31 days/)
  })

  it('detects intake containment', () => {
    const winStart = new Date('2026-12-02T09:00:00.000Z')
    const winEnd = new Date('2026-12-02T12:00:00.000Z')
    expect(
      intervalContained(
        winStart,
        winEnd,
        new Date('2026-12-02T10:00:00.000Z'),
        new Date('2026-12-02T10:15:00.000Z'),
      ),
    ).toBe(true)
    expect(
      intervalContained(
        winStart,
        winEnd,
        new Date('2026-12-02T11:50:00.000Z'),
        new Date('2026-12-02T12:05:00.000Z'),
      ),
    ).toBe(false)
  })
})
