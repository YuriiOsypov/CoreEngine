import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))

import {
  locationAllowedForRegion,
  pickRegionContact,
  resolveRegionContactById,
  resolveRegionContactForLocation,
  resolveRegionContactsByIds,
  resolveRegionContactsByLocationIds,
  resolveRegionIdForLocation,
  resolveRegionIdsForLocation,
  type RegionContact,
} from './bookingRegions.js'

function contact(partial: Partial<RegionContact> & Pick<RegionContact, 'regionId' | 'regionName'>): RegionContact {
  return {
    phone: null,
    email: null,
    address: null,
    ...partial,
  }
}

describe('resolveRegionIdForLocation', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('returns first active region for a location', async () => {
    query.mockResolvedValueOnce([{ id: 'reg-como' }, { id: 'reg-milan' }])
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

describe('locationAllowedForRegion', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('allows when home region is one of several linked regions', async () => {
    query.mockResolvedValueOnce([{ id: 'reg-como' }, { id: 'reg-milan' }])
    await expect(locationAllowedForRegion('loc-1', 'reg-milan')).resolves.toBe(
      true,
    )
  })

  it('allows unmapped locations for scoped users', async () => {
    query.mockResolvedValueOnce([])
    await expect(locationAllowedForRegion('loc-1', 'reg-como')).resolves.toBe(
      true,
    )
  })

  it('rejects when linked regions exclude home region', async () => {
    query.mockResolvedValueOnce([{ id: 'reg-como' }])
    await expect(locationAllowedForRegion('loc-1', 'reg-milan')).resolves.toBe(
      false,
    )
  })

  it('lists all linked region ids', async () => {
    query.mockResolvedValueOnce([{ id: 'reg-como' }, { id: 'reg-milan' }])
    await expect(resolveRegionIdsForLocation('loc-1')).resolves.toEqual([
      'reg-como',
      'reg-milan',
    ])
  })
})

describe('pickRegionContact', () => {
  it('prefers preferredRegionId even when another region has richer contact', () => {
    const picked = pickRegionContact(
      [
        contact({
          regionId: 'reg-como',
          regionName: 'Como',
          phone: null,
        }),
        contact({
          regionId: 'reg-milan',
          regionName: 'Milan',
          phone: '123',
          address: 'Grundstrasse 13, Milan, 6343, Italy',
        }),
      ],
      'reg-como',
    )
    expect(picked?.regionId).toBe('reg-como')
  })

  it('prefers the region with contact data over empty alphabetical first', () => {
    const picked = pickRegionContact([
      contact({ regionId: 'reg-como', regionName: 'Como' }),
      contact({
        regionId: 'reg-milan',
        regionName: 'Milan',
        phone: '12345678',
        email: 'milan@gmail.com',
        address: 'Grundstrasse 13, Milan, 6343, Italy',
      }),
    ])
    expect(picked?.regionId).toBe('reg-milan')
    expect(picked?.phone).toBe('12345678')
  })
})

describe('resolveRegionContactsByLocationIds', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('does not let empty Como win over Milan contact on a shared location', async () => {
    query.mockResolvedValueOnce([
      {
        location_id: 'loc-lombardy',
        id: 'reg-como',
        name: 'Como',
        phone: null,
        email: null,
        address: null,
      },
      {
        location_id: 'loc-lombardy',
        id: 'reg-milan',
        name: 'Milan',
        phone: '12345678',
        email: 'milan@gmail.com',
        address: {
          address: 'Grundstrasse 13',
          city: 'Milan',
          postCode: '6343',
          country: 'Italy',
        },
      },
    ])
    const map = await resolveRegionContactsByLocationIds(['loc-lombardy'])
    const contact = map.get('loc-lombardy')
    expect(contact?.regionId).toBe('reg-milan')
    expect(contact?.phone).toBe('12345678')
    expect(contact?.address).toContain('Grundstrasse 13')
  })
})

describe('resolveRegionContactForLocation', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('honors preferredRegionId', async () => {
    query.mockResolvedValueOnce([
      {
        id: 'reg-como',
        name: 'Como',
        phone: null,
        email: null,
        address: null,
      },
      {
        id: 'reg-milan',
        name: 'Milan',
        phone: '12345678',
        email: null,
        address: null,
      },
    ])
    await expect(
      resolveRegionContactForLocation('loc-1', 'reg-como'),
    ).resolves.toMatchObject({ regionId: 'reg-como' })
  })
})

describe('resolveRegionContactById', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('loads Milan contact for the practitioner region id', async () => {
    query.mockResolvedValueOnce([
      {
        id: 'reg-milan',
        name: 'Milan',
        phone: '12345678',
        email: 'milan@gmail.com',
        address: { address: 'Grundstrasse 13', city: 'Milan', postCode: '6343', country: 'Italy' },
      },
    ])
    await expect(resolveRegionContactById('reg-milan')).resolves.toMatchObject({
      regionId: 'reg-milan',
      phone: '12345678',
      address: expect.stringContaining('Grundstrasse 13'),
    })
  })

  it('batch-resolves practitioner region contacts', async () => {
    query.mockResolvedValueOnce([
      {
        id: 'reg-milan',
        name: 'Milan',
        phone: '12345678',
        email: null,
        address: null,
      },
    ])
    const map = await resolveRegionContactsByIds(['reg-milan', 'reg-milan'])
    expect(map.get('reg-milan')?.phone).toBe('12345678')
  })
})
