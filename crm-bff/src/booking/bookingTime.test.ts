import { describe, expect, it } from 'vitest'
import {
  extractCivilDateTime,
  parseScheduleInstant,
  wallClockToUtc,
} from './bookingTime.js'

describe('parseScheduleInstant', () => {
  it('treats timezone-less walls as org local (Rome winter = UTC+1)', () => {
    const d = parseScheduleInstant('2027-01-01T10:30:00', 'Europe/Rome')
    expect(d.toISOString()).toBe('2027-01-01T09:30:00.000Z')
  })

  it('treats Z-suffixed schedule walls as clock face in org TZ (legacy UTC store)', () => {
    // Historically combineDateTime walls were stored as timestamptz in UTC.
    const d = parseScheduleInstant('2027-01-01T10:30:00.000Z', 'Europe/Rome')
    expect(d.toISOString()).toBe('2027-01-01T09:30:00.000Z')
  })

  it('treats Date UTC components as org wall (pg timestamp convention)', () => {
    const d = parseScheduleInstant(
      new Date(Date.UTC(2027, 0, 1, 10, 30, 0)),
      'Europe/Rome',
    )
    expect(d.toISOString()).toBe('2027-01-01T09:30:00.000Z')
  })

  it('keeps UTC when org TZ is UTC', () => {
    const d = parseScheduleInstant('2027-01-01T10:30:00.000Z', 'UTC')
    expect(d.toISOString()).toBe('2027-01-01T10:30:00.000Z')
  })
})

describe('extractCivilDateTime / wallClockToUtc', () => {
  it('round-trips Rome wall through UTC', () => {
    const parts = extractCivilDateTime('2027-01-01T10:30:00')
    expect(parts).toEqual({
      year: 2027,
      month: 1,
      day: 1,
      hour: 10,
      minute: 30,
      second: 0,
    })
    expect(wallClockToUtc(parts!, 'Europe/Rome').toISOString()).toBe(
      '2027-01-01T09:30:00.000Z',
    )
  })
})
