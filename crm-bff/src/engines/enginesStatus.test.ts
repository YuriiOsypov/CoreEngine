import { describe, expect, it } from 'vitest'
import { scheduleEngineStatus } from './enginesStatus.js'

describe('scheduleEngineStatus', () => {
  it('requires both booking key and service user', () => {
    expect(scheduleEngineStatus({})).toEqual({
      bookingConfigured: false,
      bookingApiKeyConfigured: false,
      bookingServiceUserConfigured: false,
    })
    expect(
      scheduleEngineStatus({ BOOKING_API_KEY: 'ce_book_x' }),
    ).toEqual({
      bookingConfigured: false,
      bookingApiKeyConfigured: true,
      bookingServiceUserConfigured: false,
    })
    expect(
      scheduleEngineStatus({
        BOOKING_API_KEY: 'ce_book_x',
        BOOKING_SERVICE_USER_ID: 'user-1',
      }),
    ).toEqual({
      bookingConfigured: true,
      bookingApiKeyConfigured: true,
      bookingServiceUserConfigured: true,
    })
  })
})
