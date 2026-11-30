import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { MeUser } from '../adapters/usersAdapter.js'

vi.mock('../db/pool.js', () => ({
  query: vi.fn(),
}))

import { query } from '../db/pool.js'
import {
  listAvailableRegionIdsForMe,
  resolveCurrentRegionId,
  readRegionContextHeader,
} from './regionContext.js'

const queryMock = vi.mocked(query)

function me(partial: Partial<MeUser> & Pick<MeUser, 'id'>): MeUser {
  return {
    id: partial.id,
    email: partial.email ?? 'u@example.com',
    firstName: partial.firstName ?? null,
    lastName: partial.lastName ?? null,
    roleId: partial.roleId ?? null,
    roleName: partial.roleName ?? null,
    regionId: partial.regionId ?? null,
    adminAccess: partial.adminAccess ?? false,
    roleAdminAccess: partial.roleAdminAccess ?? false,
    canAuthorReports: partial.canAuthorReports ?? false,
    mustChangePassword: partial.mustChangePassword ?? false,
    currentRegionId: partial.currentRegionId ?? null,
  }
}

describe('regionContext', () => {
  beforeEach(() => {
    queryMock.mockReset()
  })

  it('reads X-Region-Id from headers case-insensitively', () => {
    expect(readRegionContextHeader({ 'X-Region-Id': ' reg-1 ' })).toBe('reg-1')
    expect(readRegionContextHeader({ 'x-region-id': 'reg-2' })).toBe('reg-2')
    expect(readRegionContextHeader({})).toBeNull()
  })

  it('lists all active regions for admins', async () => {
    queryMock.mockResolvedValueOnce([
      { id: 'r1' },
      { id: 'r2' },
    ] as never)
    const ids = await listAvailableRegionIdsForMe(
      me({ id: 'a1', adminAccess: true }),
    )
    expect(ids).toEqual(['r1', 'r2'])
  })

  it('lists only assigned home region for non-admins', async () => {
    queryMock.mockResolvedValueOnce([{ id: 'home' }] as never)
    const ids = await listAvailableRegionIdsForMe(
      me({ id: 'u1', regionId: 'home' }),
    )
    expect(ids).toEqual(['home'])
  })

  it('resolves requested region when allowed; admins default to null', async () => {
    queryMock.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }] as never)
    const admin = me({ id: 'a1', adminAccess: true })
    expect(await resolveCurrentRegionId(admin, 'r2')).toBe('r2')
    expect(await resolveCurrentRegionId(admin, null)).toBeNull()
  })

  it('defaults non-admins to their home region', async () => {
    queryMock.mockResolvedValue([{ id: 'home' }] as never)
    const user = me({ id: 'u1', regionId: 'home' })
    expect(await resolveCurrentRegionId(user, null)).toBe('home')
    expect(await resolveCurrentRegionId(user, 'other')).toBe('home')
  })
})
