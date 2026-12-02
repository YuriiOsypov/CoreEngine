import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { configuredBookingApiKey } from './bookingAuth.js'

describe('configuredBookingApiKey', () => {
  const prev = process.env.BOOKING_API_KEY
  beforeEach(() => {
    delete process.env.BOOKING_API_KEY
  })
  afterEach(() => {
    if (prev == null) delete process.env.BOOKING_API_KEY
    else process.env.BOOKING_API_KEY = prev
  })
  it('returns null when unset', () => {
    expect(configuredBookingApiKey()).toBeNull()
  })
  it('returns trimmed key', () => {
    process.env.BOOKING_API_KEY = '  ce_book_test  '
    expect(configuredBookingApiKey()).toBe('ce_book_test')
  })
})
