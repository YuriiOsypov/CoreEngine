import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))

import {
  catalogRegionAllowedForPartitionLocation,
  pickPartitionLocationContact,
  resolveLocationIdsForCatalogRegion,
  resolvePartitionLocationContactById,
  resolvePartitionLocationContactForCatalogRegion,
  resolvePartitionLocationContactsByCatalogRegionIds,
  resolvePartitionLocationContactsByIds,
  resolvePartitionLocationIdForCatalogRegion,
  type PartitionLocationContact,
} from './bookingLocations.js'

function contact(
  partial: Partial<PartitionLocationContact> &
    Pick<PartitionLocationContact, 'locationId' | 'locationName'>,
): PartitionLocationContact {
  return {
    phone: null,
    email: null,
    address: null,
    ...partial,
  }
}

describe('resolvePartitionLocationIdForCatalogRegion', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('returns first active partition location for a catalog region', async () => {
    query.mockResolvedValueOnce([{ id: 'loc-como' }, { id: 'loc-milan' }])
    await expect(
      resolvePartitionLocationIdForCatalogRegion('reg-lombardy'),
    ).resolves.toBe('loc-como')
    expect(String(query.mock.calls[0]?.[0])).toMatch(/app_locations/)
    expect(query.mock.calls[0]?.[1]).toEqual(['reg-lombardy'])
  })

  it('returns null when unmapped or blank', async () => {
    query.mockResolvedValueOnce([])
    await expect(
      resolvePartitionLocationIdForCatalogRegion('missing'),
    ).resolves.toBeNull()
    await expect(resolvePartitionLocationIdForCatalogRegion('')).resolves.toBeNull()
    expect(query).toHaveBeenCalledTimes(1)
  })
})

describe('catalogRegionAllowedForPartitionLocation', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('allows when home location is one of several linked locations', async () => {
    query.mockResolvedValueOnce([{ id: 'loc-como' }, { id: 'loc-milan' }])
    await expect(
      catalogRegionAllowedForPartitionLocation('reg-1', 'loc-milan'),
    ).resolves.toBe(true)
  })

  it('allows unmapped catalog regions for scoped users', async () => {
    query.mockResolvedValueOnce([])
    await expect(
      catalogRegionAllowedForPartitionLocation('reg-1', 'loc-como'),
    ).resolves.toBe(true)
  })

  it('rejects when linked locations exclude home location', async () => {
    query.mockResolvedValueOnce([{ id: 'loc-como' }])
    await expect(
      catalogRegionAllowedForPartitionLocation('reg-1', 'loc-milan'),
    ).resolves.toBe(false)
  })

  it('lists all linked location ids', async () => {
    query.mockResolvedValueOnce([{ id: 'loc-como' }, { id: 'loc-milan' }])
    await expect(resolveLocationIdsForCatalogRegion('reg-1')).resolves.toEqual([
      'loc-como',
      'loc-milan',
    ])
  })
})

describe('pickPartitionLocationContact', () => {
  it('prefers preferredLocationId even when another location has richer contact', () => {
    const picked = pickPartitionLocationContact(
      [
        contact({
          locationId: 'loc-como',
          locationName: 'Como',
          phone: null,
        }),
        contact({
          locationId: 'loc-milan',
          locationName: 'Milan',
          phone: '123',
          address: 'Grundstrasse 13, Milan, 6343, Italy',
        }),
      ],
      'loc-como',
    )
    expect(picked?.locationId).toBe('loc-como')
  })

  it('prefers the location with contact data over empty alphabetical first', () => {
    const picked = pickPartitionLocationContact([
      contact({ locationId: 'loc-como', locationName: 'Como' }),
      contact({
        locationId: 'loc-milan',
        locationName: 'Milan',
        phone: '12345678',
        email: 'milan@gmail.com',
        address: 'Grundstrasse 13, Milan, 6343, Italy',
      }),
    ])
    expect(picked?.locationId).toBe('loc-milan')
    expect(picked?.phone).toBe('12345678')
  })
})

describe('resolvePartitionLocationContactsByCatalogRegionIds', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('does not let empty Como win over Milan contact on a shared catalog region', async () => {
    query.mockResolvedValueOnce([
      {
        catalog_region_id: 'reg-lombardy',
        id: 'loc-como',
        name: 'Como',
        phone: null,
        email: null,
        address: null,
      },
      {
        catalog_region_id: 'reg-lombardy',
        id: 'loc-milan',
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
    const map = await resolvePartitionLocationContactsByCatalogRegionIds([
      'reg-lombardy',
    ])
    const picked = map.get('reg-lombardy')
    expect(picked?.locationId).toBe('loc-milan')
    expect(picked?.phone).toBe('12345678')
    expect(picked?.address).toContain('Grundstrasse 13')
  })
})

describe('resolvePartitionLocationContactForCatalogRegion', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('honors preferredLocationId', async () => {
    query.mockResolvedValueOnce([
      {
        id: 'loc-como',
        name: 'Como',
        phone: null,
        email: null,
        address: null,
      },
      {
        id: 'loc-milan',
        name: 'Milan',
        phone: '12345678',
        email: null,
        address: null,
      },
    ])
    await expect(
      resolvePartitionLocationContactForCatalogRegion('reg-1', 'loc-como'),
    ).resolves.toMatchObject({ locationId: 'loc-como' })
  })
})

describe('resolvePartitionLocationContactById', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('loads Milan contact for the practitioner location id', async () => {
    query.mockResolvedValueOnce([
      {
        id: 'loc-milan',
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
    await expect(
      resolvePartitionLocationContactById('loc-milan'),
    ).resolves.toMatchObject({
      locationId: 'loc-milan',
      phone: '12345678',
      address: expect.stringContaining('Grundstrasse 13'),
    })
  })

  it('batch-resolves practitioner location contacts', async () => {
    query.mockResolvedValueOnce([
      {
        id: 'loc-milan',
        name: 'Milan',
        phone: '12345678',
        email: null,
        address: null,
      },
    ])
    const map = await resolvePartitionLocationContactsByIds([
      'loc-milan',
      'loc-milan',
    ])
    expect(map.get('loc-milan')?.phone).toBe('12345678')
  })
})
