import { describe, expect, it } from 'vitest'
import { regionInputFromRecordData } from './regionAdminService.js'

describe('regionInputFromRecordData location', () => {
  it('maps location from record payload', () => {
    const input = regionInputFromRecordData({
      name: 'Como',
      location: '32454ac4-73b8-4ac8-af56-0e05505edc00',
    })
    expect(input.name).toBe('Como')
    expect(input.location).toBe('32454ac4-73b8-4ac8-af56-0e05505edc00')
  })

  it('maps location from nested id object', () => {
    const input = regionInputFromRecordData({
      location: { id: '32454ac4-73b8-4ac8-af56-0e05505edc00' },
    })
    expect(input.location).toEqual({ id: '32454ac4-73b8-4ac8-af56-0e05505edc00' })
  })
})
