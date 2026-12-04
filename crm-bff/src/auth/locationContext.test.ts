import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { MeUser } from '../adapters/usersAdapter.js'

vi.mock('../db/pool.js', () => ({
  query: vi.fn(),
}))

import { query } from '../db/pool.js'
import {
  applyLocationContext,
  resolveLocationScope,
} from './locationContext.js'

const queryMock = vi.mocked(query)

function me(partial: Partial<MeUser> & Pick<MeUser, 'id'>): MeUser {
  return {
    id: partial.id,
    email: partial.email ?? 'u@example.com',
    firstName: partial.firstName ?? null,
    lastName: partial.lastName ?? null,
    roleId: partial.roleId ?? null,
    roleName: partial.roleName ?? null,
    locationId: partial.locationId ?? null,
    accessAllLocations: partial.accessAllLocations ?? false,
    adminAccess: partial.adminAccess ?? false,
    roleAdminAccess: partial.roleAdminAccess ?? false,
    canAuthorReports: partial.canAuthorReports ?? false,
    mustChangePassword: partial.mustChangePassword ?? false,
    currentLocationId: partial.currentLocationId ?? null,
  }
}

describe('regionContext', () => {
  beforeEach(() => {
    queryMock.mockReset()
  })

  it('denies when no region and no all-regions grant (including admins)', async () => {
    expect(await resolveLocationScope(me({ id: 'a1', adminAccess: true }))).toEqual({
      mode: 'deny',
      locationId: null,
    })
    expect(await resolveLocationScope(me({ id: 'u1' }))).toEqual({
      mode: 'deny',
      locationId: null,
    })
  })

  it('scopes to active home region from DB', async () => {
    queryMock.mockResolvedValueOnce([{ id: 'home' }] as never)
    expect(
      await resolveLocationScope(me({ id: 'u1', locationId: 'home' })),
    ).toEqual({ mode: 'scoped', locationId: 'home' })
  })

  it('denies when assigned region is inactive', async () => {
    queryMock.mockResolvedValueOnce([] as never)
    expect(
      await resolveLocationScope(me({ id: 'u1', locationId: 'dead' })),
    ).toEqual({ mode: 'deny', locationId: null })
  })

  it('all-regions grant skips filter without trusting a request region', async () => {
    expect(
      await resolveLocationScope(
        me({ id: 'a1', adminAccess: true, accessAllLocations: true }),
      ),
    ).toEqual({ mode: 'all', locationId: null })
  })

  it('applyLocationContext sets currentLocationId only when scoped', async () => {
    queryMock.mockResolvedValueOnce([{ id: 'home' }] as never)
    const scoped = await applyLocationContext(
      me({ id: 'u1', locationId: 'home' }),
    )
    expect(scoped.currentLocationId).toBe('home')
    expect(scoped.locationScope).toEqual({ mode: 'scoped', locationId: 'home' })

    const all = await applyLocationContext(
      me({ id: 'a1', accessAllLocations: true }),
    )
    expect(all.currentLocationId).toBeNull()
    expect(all.locationScope).toEqual({ mode: 'all', locationId: null })
  })

  it('caches resolveLocationScope on me (one active-region query)', async () => {
    queryMock.mockResolvedValue([{ id: 'home' }] as never)
    const user = me({ id: 'u1', locationId: 'home' })
    await expect(resolveLocationScope(user)).resolves.toEqual({
      mode: 'scoped',
      locationId: 'home',
    })
    await expect(resolveLocationScope(user)).resolves.toEqual({
      mode: 'scoped',
      locationId: 'home',
    })
    expect(queryMock).toHaveBeenCalledTimes(1)
  })
})
