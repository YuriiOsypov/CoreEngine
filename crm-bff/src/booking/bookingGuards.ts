/**
 * Pure booking-slot guards (no DB). Used by /api/v1/booking/* create path.
 */

/** Allow tiny clock skew when rejecting past starts. */
export const BOOKING_PAST_SKEW_MS = 60_000

/** Max availability query window (31 days). */
export const AVAILABILITY_MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000

/** Cap schedule/appointment rows per availability query. */
export const AVAILABILITY_ROW_LIMIT = 1000

/**
 * `crm_schedule` walls are stored as timestamptz clock-face (08:00 → 08:00Z) and
 * reinterpreted in Company TZ on read (Rome → 07:00Z). Widen SQL filters so a
 * converted slot still finds its raw intake row (hold re-check uses a tight range).
 */
export const SCHEDULE_WALL_QUERY_PAD_MS = 36 * 60 * 60 * 1000

/** Failed booking-key attempts per IP. */
export const BOOKING_AUTH_MAX_FAILURES = 30
export const BOOKING_AUTH_WINDOW_MS = 15 * 60_000

export function bookingPractitionerLockKey(practitionerId: string): string {
  return `ce:booking:practitioner:${String(practitionerId || '').trim()}`
}

export function bookingAuthRateLimitKey(clientIp: string): string {
  const ip = String(clientIp || '').trim() || 'anon'
  return `booking-auth:${ip}`
}

export function assertNotInPast(
  startsAt: Date,
  nowMs: number = Date.now(),
): void {
  if (startsAt.getTime() < nowMs - BOOKING_PAST_SKEW_MS) {
    throw new Error('Appointment start is in the past')
  }
}

export function assertDurationMatches(
  startsAt: Date,
  endsAt: Date,
  durationMinutes: number,
): void {
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    throw new Error('Service duration_minutes invalid')
  }
  const expectedMs = Math.round(durationMinutes * 60_000)
  const actualMs = endsAt.getTime() - startsAt.getTime()
  if (actualMs !== expectedMs) {
    throw new Error(
      `endsAt must be startsAt + ${durationMinutes} minute(s)`,
    )
  }
}

export function assertAvailabilityRange(
  rangeStart: Date,
  rangeEnd: Date,
): void {
  if (
    Number.isNaN(rangeStart.getTime()) ||
    Number.isNaN(rangeEnd.getTime()) ||
    !(rangeEnd > rangeStart)
  ) {
    throw new Error('serviceId, rangeStart, rangeEnd required')
  }
  if (rangeEnd.getTime() - rangeStart.getTime() > AVAILABILITY_MAX_RANGE_MS) {
    throw new Error('availability range exceeds 31 days')
  }
}

export function intervalContained(
  outerStart: Date,
  outerEnd: Date,
  innerStart: Date,
  innerEnd: Date,
): boolean {
  return outerStart <= innerStart && outerEnd >= innerEnd
}
