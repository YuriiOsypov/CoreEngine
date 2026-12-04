import { describe, expect, it } from 'vitest'
import { locationInputFromRecordData } from './locationAdminService.js'

describe('locationInputFromRecordData catalog region', () => {
  it('maps region from record payload', () => {
    const input = locationInputFromRecordData({
      name: 'Como',
      region: '32454ac4-73b8-4ac8-af56-0e05505edc00',
    })
    expect(input.name).toBe('Como')
    expect(input.region).toBe('32454ac4-73b8-4ac8-af56-0e05505edc00')
  })

  it('maps region from nested id object', () => {
    const input = locationInputFromRecordData({
      region: { id: '32454ac4-73b8-4ac8-af56-0e05505edc00' },
    })
    expect(input.region).toEqual({ id: '32454ac4-73b8-4ac8-af56-0e05505edc00' })
  })
})