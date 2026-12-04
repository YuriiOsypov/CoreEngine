import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
const assertLocationExists = vi.fn()
const listActiveLocationIds = vi.fn()
const clearRowLevelSecurityCache = vi.fn()

vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))

vi.mock('./locationAdminService.js', () => ({
  assertLocationExists: (...args: unknown[]) => assertLocationExists(...args),
}))

vi.mock('../auth/locationContext.js', () => ({
  listActiveLocationIds: (...args: unknown[]) => listActiveLocationIds(...args),
}))

vi.mock('./rowLevelSecurity.js', () => ({
  clearRowLevelSecurityCache: (...args: unknown[]) =>
    clearRowLevelSecurityCache(...args),
}))

vi.mock('../auth/localAuth.js', () => ({
  hashPasswordForUser: vi.fn(),
  invalidateAccessTokensForUser: vi.fn(),
  revokeAllRefreshTokensForUser: vi.fn(),
}))

vi.mock('./rolePermissions.js', () => ({
  seedFullPermissionsForRole: vi.fn(),
}))

import { updateMyLocation } from './userAdminService.js'

const COMO = '11111111-1111-4111-8111-111111111111'
const MILAN = '22222222-2222-4222-8222-222222222222'
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

describe('updateMyLocation allowlist', () => {
  beforeEach(() => {
    query.mockReset()
    assertLocationExists.mockReset()
    listActiveLocationIds.mockReset()
    clearRowLevelSecurityCache.mockReset()
    assertLocationExists.mockResolvedValue(undefined)
    listActiveLocationIds.mockResolvedValue([COMO, MILAN])
  })

  it('rejects scoped user moving into another location (Como → Milan)', async () => {
    query.mockResolvedValueOnce([
      {
        id: USER,
        location_id: COMO,
        access_all_locations: false,
      },
    ])

    await expect(
      updateMyLocation(USER, MILAN, {
        allowAllLocations: false,
        allowedLocationIds: [COMO],
      }),
    ).rejects.toThrow(`Location is not available: ${MILAN}`)

    expect(clearRowLevelSecurityCache).not.toHaveBeenCalled()
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('allows scoped user to keep their home location', async () => {
    query
      .mockResolvedValueOnce([
        {
          id: USER,
          location_id: COMO,
          access_all_locations: false,
        },
      ])
      // listAppUsersAdmin path after no-op early return
      .mockResolvedValueOnce([
        {
          id: USER,
          backend_user_id: null,
          email: 'como@example.com',
          first_name: 'Como',
          last_name: 'User',
          role_id: null,
          role_name: null,
          location_id: COMO,
          location_name: 'Como',
          access_all_locations: false,
          is_active: true,
          has_password: true,
        },
      ])

    const updated = await updateMyLocation(USER, COMO, {
      allowAllLocations: false,
      allowedLocationIds: [COMO],
    })
    expect(updated.locationId).toBe(COMO)
    expect(updated.accessAllLocations).toBe(false)
    expect(clearRowLevelSecurityCache).not.toHaveBeenCalled()
  })

  it('allows admin / all-locations to pick any active location (clears all-locations)', async () => {
    query
      .mockResolvedValueOnce([
        {
          id: USER,
          location_id: null,
          access_all_locations: true,
        },
      ])
      .mockResolvedValueOnce([]) // UPDATE
      .mockResolvedValueOnce([
        {
          id: USER,
          backend_user_id: null,
          email: 'admin@example.com',
          first_name: 'Admin',
          last_name: 'User',
          role_id: null,
          role_name: null,
          location_id: MILAN,
          location_name: 'Milan',
          access_all_locations: false,
          is_active: true,
          has_password: true,
        },
      ])

    const updated = await updateMyLocation(USER, MILAN, {
      allowAllLocations: true,
    })
    expect(updated.locationId).toBe(MILAN)
    expect(updated.accessAllLocations).toBe(false)
    expect(clearRowLevelSecurityCache).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[1]?.[1]).toEqual([USER, MILAN, false])
  })
})
