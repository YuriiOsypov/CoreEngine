import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))

import { resolveRegionIdForLocation } from './bookingRegions.js'

describe('resolveRegionIdForLocation', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('returns first active region for a location', async () => {
    query.mockResolvedValueOnce([{ id: 'reg-como' }])
    await expect(resolveRegionIdForLocation('loc-1')).resolves.toBe('reg-como')
    expect(String(query.mock.calls[0]?.[0])).toMatch(/app_regions/)
    expect(query.mock.calls[0]?.[1]).toEqual(['loc-1'])
  })

  it('returns null when unmapped or blank', async () => {
    query.mockResolvedValueOnce([])
    await expect(resolveRegionIdForLocation('missing')).resolves.toBeNull()
    await expect(resolveRegionIdForLocation('')).resolves.toBeNull()
    expect(query).toHaveBeenCalledTimes(1)
  })
})
