import { describe, expect, it } from 'vitest'
import {
  parseDefaultFieldSensitivity,
  parseShareAcrossLocations,
  readDefaultFieldSensitivity,
  readShareAcrossLocations,
} from './entityMeta.js'

describe('defaultFieldSensitivity', () => {
  it('defaults to none when unset', () => {
    expect(parseDefaultFieldSensitivity(undefined)).toBe(0)
    expect(parseDefaultFieldSensitivity(null)).toBe(0)
    expect(readDefaultFieldSensitivity({})).toBe(0)
  })

  it('clamps entity / pack backend_config values', () => {
    expect(readDefaultFieldSensitivity({ defaultFieldSensitivity: 1 })).toBe(1)
    expect(readDefaultFieldSensitivity({ defaultFieldSensitivity: 2 })).toBe(2)
    expect(readDefaultFieldSensitivity({ defaultFieldSensitivity: 9 })).toBe(2)
    expect(readDefaultFieldSensitivity({ defaultFieldSensitivity: -1 })).toBe(0)
  })
})

describe('shareAcrossLocations', () => {
  it('defaults to false when unset', () => {
    expect(parseShareAcrossLocations(undefined)).toBe(false)
    expect(parseShareAcrossLocations(null)).toBe(false)
    expect(readShareAcrossLocations({})).toBe(false)
  })

  it('reads pack / Setup truthy values', () => {
    expect(readShareAcrossLocations({ shareAcrossLocations: true })).toBe(true)
    expect(readShareAcrossLocations({ share_across_regions: true })).toBe(true)
    expect(parseShareAcrossLocations('true')).toBe(true)
    expect(parseShareAcrossLocations(1)).toBe(true)
    expect(parseShareAcrossLocations(false)).toBe(false)
  })
})
