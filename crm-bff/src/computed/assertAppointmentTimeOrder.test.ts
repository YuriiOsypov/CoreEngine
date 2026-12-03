import { describe, expect, it } from 'vitest'
import {
  assertAppointmentTimeOrder,
  formatAppointmentTimeOrderError,
} from './assertAppointmentTimeOrder.js'

describe('assertAppointmentTimeOrder', () => {
  it('ignores non-appointment entities', () => {
    expect(() =>
      assertAppointmentTimeOrder('visit', {
        starts_at: '2026-12-03T10:00:00.000Z',
        ends_at: '2026-12-03T09:00:00.000Z',
      }),
    ).not.toThrow()
  })

  it('rejects ends_at <= starts_at', () => {
    expect(() =>
      assertAppointmentTimeOrder('appointment', {
        starts_at: '2026-12-03T10:00:00.000Z',
        ends_at: '2026-12-03T10:00:00.000Z',
      }),
    ).toThrow(/end must be after start/i)
  })

  it('allows a forward range', () => {
    expect(() =>
      assertAppointmentTimeOrder('appointment', {
        starts_at: '2026-12-03T10:00:00.000Z',
        ends_at: '2026-12-03T10:30:00.000Z',
      }),
    ).not.toThrow()
  })
})

describe('formatAppointmentTimeOrderError', () => {
  it('maps CHECK and range data exceptions', () => {
    expect(
      formatAppointmentTimeOrderError({
        code: '23514',
        constraint: 'appointment_ends_after_starts',
      }),
    ).toMatch(/end must be after start/i)
    expect(
      formatAppointmentTimeOrderError({
        code: '22000',
        message: 'range lower bound must be less than or equal to range upper bound',
      }),
    ).toMatch(/end must be after start/i)
    expect(formatAppointmentTimeOrderError({ code: '23505' })).toBeNull()
  })
})
