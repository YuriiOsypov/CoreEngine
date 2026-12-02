import { describe, expect, it } from 'vitest'
import {
  parseDefaultFieldSensitivity,
  parseShareAcrossRegions,
  readDefaultFieldSensitivity,
  readShareAcrossRegions,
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

describe('shareAcrossRegions', () => {
  it('defaults to false when unset', () => {
    expect(parseShareAcrossRegions(undefined)).toBe(false)
    expect(parseShareAcrossRegions(null)).toBe(false)
    expect(readShareAcrossRegions({})).toBe(false)
  })

  it('reads pack / Setup truthy values', () => {
    expect(readShareAcrossRegions({ shareAcrossRegions: true })).toBe(true)
    expect(readShareAcrossRegions({ share_across_regions: true })).toBe(true)
    expect(parseShareAcrossRegions('true')).toBe(true)
    expect(parseShareAcrossRegions(1)).toBe(true)
    expect(parseShareAcrossRegions(false)).toBe(false)
  })
})
