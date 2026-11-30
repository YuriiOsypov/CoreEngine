import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { MeUser } from '../adapters/usersAdapter.js'

vi.mock('../db/pool.js', () => ({
  query: vi.fn(),
}))

import { query } from '../db/pool.js'
import {
  applyRegionContext,
  resolveRegionScope,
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
    accessAllRegions: partial.accessAllRegions ?? false,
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

  it('denies when no region and no all-regions grant (including admins)', async () => {
    expect(await resolveRegionScope(me({ id: 'a1', adminAccess: true }))).toEqual({
      mode: 'deny',
      regionId: null,
    })
    expect(await resolveRegionScope(me({ id: 'u1' }))).toEqual({
      mode: 'deny',
      regionId: null,
    })
  })

  it('scopes to active home region from DB', async () => {
    queryMock.mockResolvedValueOnce([{ id: 'home' }] as never)
    expect(
      await resolveRegionScope(me({ id: 'u1', regionId: 'home' })),
    ).toEqual({ mode: 'scoped', regionId: 'home' })
  })

  it('denies when assigned region is inactive', async () => {
    queryMock.mockResolvedValueOnce([] as never)
    expect(
      await resolveRegionScope(me({ id: 'u1', regionId: 'dead' })),
    ).toEqual({ mode: 'deny', regionId: null })
  })

  it('all-regions grant skips filter without trusting a request region', async () => {
    expect(
      await resolveRegionScope(
        me({ id: 'a1', adminAccess: true, accessAllRegions: true }),
      ),
    ).toEqual({ mode: 'all', regionId: null })
  })

  it('applyRegionContext sets currentRegionId only when scoped', async () => {
    queryMock.mockResolvedValueOnce([{ id: 'home' }] as never)
    const scoped = await applyRegionContext(
      me({ id: 'u1', regionId: 'home' }),
    )
    expect(scoped.currentRegionId).toBe('home')
    expect(scoped.regionScope).toEqual({ mode: 'scoped', regionId: 'home' })

    const all = await applyRegionContext(
      me({ id: 'a1', accessAllRegions: true }),
    )
    expect(all.currentRegionId).toBeNull()
    expect(all.regionScope).toEqual({ mode: 'all', regionId: null })
  })

  it('caches resolveRegionScope on me (one active-region query)', async () => {
    queryMock.mockResolvedValue([{ id: 'home' }] as never)
    const user = me({ id: 'u1', regionId: 'home' })
    await expect(resolveRegionScope(user)).resolves.toEqual({
      mode: 'scoped',
      regionId: 'home',
    })
    await expect(resolveRegionScope(user)).resolves.toEqual({
      mode: 'scoped',
      regionId: 'home',
    })
    expect(queryMock).toHaveBeenCalledTimes(1)
  })
})
