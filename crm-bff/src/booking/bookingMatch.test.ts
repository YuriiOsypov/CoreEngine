import { describe, expect, it } from 'vitest'
import {
  idempotencyPayloadMatches,
  isAppointmentOverlapConstraintError,
  patientMatchRegionSql,
} from './bookingMatch.js'

describe('bookingMatch', () => {
  it('adds region_id filter only when a stamp region exists', () => {
    expect(patientMatchRegionSql(null)).toEqual({ sql: '', params: [] })
    expect(patientMatchRegionSql('')).toEqual({ sql: '', params: [] })
    expect(patientMatchRegionSql('reg-a')).toEqual({
      sql: ' AND region_id = $2',
      params: ['reg-a'],
    })
  })

  it('detects idempotency key reuse with a different payload', () => {
    const start = new Date('2026-12-02T10:00:00.000Z')
    const end = new Date('2026-12-02T10:15:00.000Z')
    const row = {
      practitioner_id: 'p1',
      service_id: 's1',
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      location_id: 'loc-1',
    }
    expect(
      idempotencyPayloadMatches(row, {
        practitionerId: 'p1',
        serviceId: 's1',
        startsAt: start,
        endsAt: end,
        locationId: 'loc-1',
      }),
    ).toBe(true)
    expect(
      idempotencyPayloadMatches(row, {
        practitionerId: 'p2',
        serviceId: 's1',
        startsAt: start,
        endsAt: end,
        locationId: 'loc-1',
      }),
    ).toBe(false)
  })

  it('recognizes exclusion constraint violations', () => {
    expect(
      isAppointmentOverlapConstraintError(
        new Error('conflict on appointment_practitioner_no_overlap'),
      ),
    ).toBe(true)
    expect(isAppointmentOverlapConstraintError(new Error('unique'))).toBe(
      false,
    )
  })
})
