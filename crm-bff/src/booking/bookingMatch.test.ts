import { describe, expect, it } from 'vitest'
import {
  idempotencyPayloadMatches,
  isAppointmentOverlapConstraintError,
  normalizePhoneDigits,
  patientMatchLocationSql,
  patientNameMatchesBooking,
  phonesMatchNormalized,
} from './bookingMatch.js'

describe('bookingMatch', () => {
  it('adds location_id filter only when a stamp location exists', () => {
    expect(patientMatchLocationSql(null)).toEqual({ sql: '', params: [] })
    expect(patientMatchLocationSql('')).toEqual({ sql: '', params: [] })
    expect(patientMatchLocationSql('loc-a')).toEqual({
      sql: ' AND location_id = $2',
      params: ['loc-a'],
    })
    expect(patientMatchLocationSql('loc-a', 5)).toEqual({
      sql: ' AND location_id = $5',
      params: ['loc-a'],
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
      region_id: 'reg-1',
    }
    expect(
      idempotencyPayloadMatches(row, {
        practitionerId: 'p1',
        serviceId: 's1',
        startsAt: start,
        endsAt: end,
        regionId: 'reg-1',
      }),
    ).toBe(true)
    expect(
      idempotencyPayloadMatches(row, {
        practitionerId: 'p2',
        serviceId: 's1',
        startsAt: start,
        endsAt: end,
        regionId: 'reg-1',
      }),
    ).toBe(false)
  })

  it('recognizes only the appointment overlap constraint name', () => {
    expect(
      isAppointmentOverlapConstraintError(
        new Error('conflict on appointment_practitioner_no_overlap'),
      ),
    ).toBe(true)
    expect(
      isAppointmentOverlapConstraintError({
        constraint: 'appointment_practitioner_no_overlap',
      }),
    ).toBe(true)
    expect(isAppointmentOverlapConstraintError(new Error('unique'))).toBe(
      false,
    )
    expect(
      isAppointmentOverlapConstraintError(new Error('exclude overlap elsewhere')),
    ).toBe(false)
  })

  it('normalizes +39 and 0039 phone forms', () => {
    expect(normalizePhoneDigits('+39 02 1234 5678')).toBe('390212345678')
    expect(normalizePhoneDigits('0039 02 1234 5678')).toBe('390212345678')
    expect(
      phonesMatchNormalized('+39 02 12345678', '00390212345678'),
    ).toBe(true)
    expect(phonesMatchNormalized('0212345678', '+390212345678')).toBe(true)
  })

  it('requires name agreement for phone-only patient match', () => {
    expect(
      patientNameMatchesBooking(
        { first_name: 'Ada', last_name: 'Lovelace', name: '0002' },
        'Ada Lovelace',
      ),
    ).toBe(true)
    expect(
      patientNameMatchesBooking(
        { first_name: 'Ada', last_name: 'Lovelace', name: '0002' },
        'Charles Babbage',
      ),
    ).toBe(false)
    expect(
      patientNameMatchesBooking(
        { first_name: null, last_name: null, name: 'Ada Lovelace' },
        'Ada Lovelace',
      ),
    ).toBe(true)
  })
})
