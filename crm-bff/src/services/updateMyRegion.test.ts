import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
const assertRegionExists = vi.fn()
const listActiveRegionIds = vi.fn()
const clearRowLevelSecurityCache = vi.fn()

vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))

vi.mock('./regionAdminService.js', () => ({
  assertRegionExists: (...args: unknown[]) => assertRegionExists(...args),
}))

vi.mock('../auth/regionContext.js', () => ({
  listActiveRegionIds: (...args: unknown[]) => listActiveRegionIds(...args),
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

import { updateMyRegion } from './userAdminService.js'

const COMO = '11111111-1111-4111-8111-111111111111'
const MILAN = '22222222-2222-4222-8222-222222222222'
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

describe('updateMyRegion allowlist', () => {
  beforeEach(() => {
    query.mockReset()
    assertRegionExists.mockReset()
    listActiveRegionIds.mockReset()
    clearRowLevelSecurityCache.mockReset()
    assertRegionExists.mockResolvedValue(undefined)
    listActiveRegionIds.mockResolvedValue([COMO, MILAN])
  })

  it('rejects scoped user moving into another region (Como → Milan)', async () => {
    query.mockResolvedValueOnce([
      {
        id: USER,
        region_id: COMO,
        access_all_regions: false,
      },
    ])

    await expect(
      updateMyRegion(USER, MILAN, {
        allowAllRegions: false,
        allowedRegionIds: [COMO],
      }),
    ).rejects.toThrow(`Region is not available: ${MILAN}`)

    expect(clearRowLevelSecurityCache).not.toHaveBeenCalled()
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('allows scoped user to keep their home region', async () => {
    query
      .mockResolvedValueOnce([
        {
          id: USER,
          region_id: COMO,
          access_all_regions: false,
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
          region_id: COMO,
          region_name: 'Como',
          access_all_regions: false,
          is_active: true,
          has_password: true,
        },
      ])

    const updated = await updateMyRegion(USER, COMO, {
      allowAllRegions: false,
      allowedRegionIds: [COMO],
    })
    expect(updated.regionId).toBe(COMO)
    expect(updated.accessAllRegions).toBe(false)
    expect(clearRowLevelSecurityCache).not.toHaveBeenCalled()
  })

  it('allows admin / all-regions to pick any active region (clears all-regions)', async () => {
    query
      .mockResolvedValueOnce([
        {
          id: USER,
          region_id: null,
          access_all_regions: true,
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
          region_id: MILAN,
          region_name: 'Milan',
          access_all_regions: false,
          is_active: true,
          has_password: true,
        },
      ])

    const updated = await updateMyRegion(USER, MILAN, {
      allowAllRegions: true,
    })
    expect(updated.regionId).toBe(MILAN)
    expect(updated.accessAllRegions).toBe(false)
    expect(clearRowLevelSecurityCache).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[1]?.[1]).toEqual([USER, MILAN, false])
  })
})
