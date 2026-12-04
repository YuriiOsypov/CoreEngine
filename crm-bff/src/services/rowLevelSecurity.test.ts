import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MeUser } from '../adapters/usersAdapter.js'
import { SYSTEM_RECORD_ACCESS } from '../adapters/records/types.js'

const resolveRoleOwnerBypass = vi.fn()
const loadM2ORelations = vi.fn()
const loadO2MRelations = vi.fn()
const loadPromotedFields = vi.fn()
const resolveLocationScope = vi.fn()

vi.mock('./rolePermissions.js', () => ({
  resolveRoleOwnerBypass: (...args: unknown[]) => resolveRoleOwnerBypass(...args),
}))

vi.mock('./cacheEpoch.js', () => ({
  readCacheEpoch: async () => 1,
  bumpCacheEpoch: async () => 1,
}))

vi.mock('../adapters/records/relations.js', () => ({
  loadM2ORelations: (...args: unknown[]) => loadM2ORelations(...args),
  loadO2MRelations: (...args: unknown[]) => loadO2MRelations(...args),
}))

vi.mock('../schema/crmStorage.js', () => ({
  loadPromotedFields: (...args: unknown[]) => loadPromotedFields(...args),
}))

vi.mock('../auth/locationContext.js', () => ({
  resolveLocationScope: (...args: unknown[]) => resolveLocationScope(...args),
}))

import {
  applyOwnerFilterIfNeeded,
  assertOwnerAccessIfNeeded,
  assertRecordOwner,
  assertRelatedOwnerFilterHopsSupported,
  bypassesRowLevelSecurity,
  CACHE_NEGATIVE_TTL_MS,
  CACHE_TTL_MS,
  clearRowLevelSecurityCache,
  mergeOwnerFilter,
  normalizePeerOwnerIds,
  ownerEqFilter,
  parseInheritOwnerFrom,
  parseReadAlsoIf,
  parseFilterByUserRegion,
  parseReadAlsoIfSameRole,
  parseReadAlsoIfSameTeam,
  parseRowLevelSecurity,
  readFilterByUserRegion,
  readInheritOwnerFrom,
  readReadAlsoIf,
  readReadAlsoIfSameRole,
  readReadAlsoIfSameTeam,
  readRecordOwnerId,
  readRowLevelSecurity,
  resolveReadPeerOwnerIds,
  ROW_OWNER_FIELD,
  ROW_LOCATION_FIELD,
  mergeLocationFilter,
  assertRecordLocation,
} from './rowLevelSecurity.js'
import { query } from '../db/pool.js'

vi.mock('../db/pool.js', () => ({
  query: vi.fn(async (sql: string) => {
    if (String(sql).includes('FROM public.entities')) {
      return [
        {
          api_name: 'opportunity',
          backend_config: { rowLevelSecurity: 'owner' },
        },
        {
          api_name: 'account',
          backend_config: { rowLevelSecurity: 'owner' },
        },
        {
          api_name: 'message',
          backend_config: {
            rowLevelSecurity: 'owner',
            rowLevelReadAlsoIf: ['to_user'],
            rowLevelReadAlsoIfSameRole: true,
          },
        },
      ]
    }
    if (String(sql).includes('app_team_members')) {
      return [{ actor_id: 'u1' }, { actor_id: 'u3' }]
    }
    if (String(sql).includes('app_users')) {
      return [{ actor_id: 'u1' }, { actor_id: 'u2' }]
    }
    return []
  }),
}))

function me(partial: Partial<MeUser> & { id: string }): MeUser {
  return {
    id: partial.id,
    firstName: partial.firstName ?? null,
    lastName: partial.lastName ?? null,
    email: partial.email ?? null,
    adminAccess: partial.adminAccess ?? false,
    roleId: partial.roleId ?? null,
    roleName: partial.roleName ?? null,
    roleAdminAccess: partial.roleAdminAccess ?? false,
    canAuthorReports: partial.canAuthorReports ?? false,
    locationId: partial.locationId ?? null,
    accessAllLocations: partial.accessAllLocations ?? false,
    mustChangePassword: partial.mustChangePassword ?? false,
  }
}

beforeEach(() => {
  loadPromotedFields.mockReset()
  loadPromotedFields.mockResolvedValue([])
  resolveLocationScope.mockReset()
  resolveLocationScope.mockResolvedValue({ mode: 'all', locationId: null })
})

describe('rowLevelSecurity parse', () => {
  it('accepts owner and treats anything else as off', () => {
    expect(parseRowLevelSecurity('owner')).toBe('owner')
    expect(parseRowLevelSecurity(null)).toBeNull()
    expect(parseRowLevelSecurity('')).toBeNull()
    expect(parseRowLevelSecurity('share')).toBeNull()
    expect(readRowLevelSecurity({ rowLevelSecurity: 'owner' })).toBe('owner')
    expect(readRowLevelSecurity({})).toBeNull()
  })

  it('parses inheritOwnerFrom as a safe field api_name', () => {
    expect(parseInheritOwnerFrom('opportunity')).toBe('opportunity')
    expect(parseInheritOwnerFrom('Opportunity')).toBe('opportunity')
    expect(parseInheritOwnerFrom('bad-field')).toBeNull()
    expect(parseInheritOwnerFrom('')).toBeNull()
    expect(readInheritOwnerFrom({ inheritOwnerFrom: 'opportunity' })).toBe(
      'opportunity',
    )
    expect(readInheritOwnerFrom({})).toBeNull()
  })

  it('parses rowLevelReadAlsoIf and drops owner/audit fields', () => {
    expect(parseReadAlsoIf(['to_user', 'owner_id', 'user_created', 'To_User'])).toEqual([
      'to_user',
    ])
    expect(parseReadAlsoIf(null)).toEqual([])
    expect(readReadAlsoIf({ rowLevelReadAlsoIf: ['to_user'] })).toEqual(['to_user'])
    expect(readReadAlsoIf({})).toEqual([])
  })

  it('parses rowLevelReadAlsoIfSameRole', () => {
    expect(parseReadAlsoIfSameRole(true)).toBe(true)
    expect(parseReadAlsoIfSameRole('true')).toBe(true)
    expect(parseReadAlsoIfSameRole(false)).toBe(false)
    expect(parseReadAlsoIfSameRole(null)).toBe(false)
    expect(
      readReadAlsoIfSameRole({ rowLevelReadAlsoIfSameRole: true }),
    ).toBe(true)
    expect(readReadAlsoIfSameRole({})).toBe(false)
  })

  it('parses team peer and region filter flags', () => {
    expect(parseReadAlsoIfSameTeam(true)).toBe(true)
    expect(readReadAlsoIfSameTeam({ rowLevelReadAlsoIfSameTeam: true })).toBe(
      true,
    )
    expect(readReadAlsoIfSameTeam({})).toBe(false)
    expect(parseFilterByUserRegion(true)).toBe(true)
    expect(
      readFilterByUserRegion({ rowLevelFilterByUserRegion: true }),
    ).toBe(true)
    expect(readFilterByUserRegion({})).toBe(false)
  })
})

describe('mergeOwnerFilter', () => {
  it('returns owner-only when filter is empty', () => {
    expect(mergeOwnerFilter(null, 'u1')).toEqual(ownerEqFilter('u1'))
    expect(mergeOwnerFilter({}, 'u1')).toEqual(ownerEqFilter('u1'))
  })

  it('ANDs owner with an existing filter', () => {
    expect(mergeOwnerFilter({ name: { _eq: 'Acme' } }, 'u1')).toEqual({
      _and: [{ name: { _eq: 'Acme' } }, { [ROW_OWNER_FIELD]: { _eq: 'u1' } }],
    })
  })

  it('ORs owner with readAlsoIf fields', () => {
    expect(mergeOwnerFilter(null, 'u1', ['to_user'])).toEqual({
      _or: [
        { [ROW_OWNER_FIELD]: { _eq: 'u1' } },
        { to_user: { _eq: 'u1' } },
      ],
    })
  })

  it('uses owner_id _in peer ids when peerOwnerIds are provided', () => {
    expect(
      mergeOwnerFilter(null, 'u1', ['to_user'], {
        peerOwnerIds: ['u1', 'u2'],
      }),
    ).toEqual({
      _or: [
        { [ROW_OWNER_FIELD]: { _in: ['u1', 'u2'] } },
        { to_user: { _eq: 'u1' } },
      ],
    })
  })
})

describe('normalizePeerOwnerIds / resolveReadPeerOwnerIds', () => {
  beforeEach(() => {
    clearRowLevelSecurityCache()
  })

  it('trims and dedupes peer owner ids', () => {
    expect(normalizePeerOwnerIds([' u1 ', 'u2', 'u1', '', null as unknown as string])).toEqual([
      'u1',
      'u2',
    ])
    expect(normalizePeerOwnerIds(null)).toEqual([])
  })

  it('returns null when same-role peer read is off', async () => {
    await expect(
      resolveReadPeerOwnerIds(me({ id: 'u1', roleId: 'sales-rep' }), {
        readAlsoIfSameRole: false,
        readAlsoIfSameTeam: false,
      }),
    ).resolves.toBeNull()
  })

  it('loads same-role peers when enabled', async () => {
    await expect(
      resolveReadPeerOwnerIds(me({ id: 'u1', roleId: 'sales-rep' }), {
        readAlsoIfSameRole: true,
        readAlsoIfSameTeam: false,
      }),
    ).resolves.toEqual(['u1', 'u2'])
  })

  it('loads team peers when enabled', async () => {
    await expect(
      resolveReadPeerOwnerIds(me({ id: 'u1', roleId: 'sales-rep' }), {
        readAlsoIfSameRole: false,
        readAlsoIfSameTeam: true,
      }),
    ).resolves.toEqual(['u1', 'u3'])
  })

  it('unions same-role and team peers', async () => {
    await expect(
      resolveReadPeerOwnerIds(me({ id: 'u1', roleId: 'sales-rep' }), {
        readAlsoIfSameRole: true,
        readAlsoIfSameTeam: true,
      }),
    ).resolves.toEqual(['u1', 'u2', 'u3'])
  })

  it('peer SQL filters app_users.is_active (same-role and Teams)', async () => {
    const queryMock = vi.mocked(query)
    queryMock.mockClear()
    await resolveReadPeerOwnerIds(me({ id: 'u1', roleId: 'sales-rep' }), {
      readAlsoIfSameRole: true,
      readAlsoIfSameTeam: true,
    })
    const sql = queryMock.mock.calls.map((c) => String(c[0]))
    const roleSql = sql.find((s) => s.includes('app_roles') && s.includes('app_users'))
    const teamSql = sql.find((s) => s.includes('app_team_members'))
    expect(roleSql).toMatch(/u\.is_active\s*=\s*true/)
    expect(teamSql).toMatch(/peer\.is_active\s*=\s*true/)
  })
})

describe('region criteria', () => {
  it('merges region_id into filters', () => {
    expect(mergeLocationFilter(null, 'reg-1')).toEqual({
      [ROW_LOCATION_FIELD]: { _eq: 'reg-1' },
    })
    expect(
      mergeLocationFilter({ [ROW_OWNER_FIELD]: { _eq: 'u1' } }, 'reg-1'),
    ).toEqual({
      _and: [
        { [ROW_OWNER_FIELD]: { _eq: 'u1' } },
        { [ROW_LOCATION_FIELD]: { _eq: 'reg-1' } },
      ],
    })
  })

  it('asserts matching location and denies mismatch / missing', () => {
    expect(() =>
      assertRecordLocation(me({ id: 'u1', locationId: 'reg-1' }), 'patient', {
        location_id: 'reg-1',
      }),
    ).not.toThrow()
    expect(() =>
      assertRecordLocation(me({ id: 'u1', locationId: 'reg-1' }), 'patient', {
        location_id: 'reg-2',
      }),
    ).toThrow('Permission denied: read on patient')
    expect(() =>
      assertRecordLocation(me({ id: 'u1' }), 'patient', { location_id: 'reg-1' }),
    ).toThrow('Permission denied: read on patient')
  })

  it('folds location into assertOwnerAccessIfNeeded even for Modify all', async () => {
    clearRowLevelSecurityCache()
    loadPromotedFields.mockResolvedValue([{ apiName: ROW_LOCATION_FIELD }])
    resolveLocationScope.mockResolvedValue({ mode: 'scoped', locationId: 'reg-1' })
    resolveRoleOwnerBypass.mockResolvedValue({ viewAll: true, modifyAll: true })
    await expect(
      assertOwnerAccessIfNeeded(
        'opportunity',
        { me: me({ id: 'u1', locationId: 'reg-1' }) },
        { owner_id: 'u2', location_id: 'reg-2' },
        'update',
      ),
    ).rejects.toThrow('Permission denied: update on opportunity')
    await expect(
      assertOwnerAccessIfNeeded(
        'opportunity',
        { me: me({ id: 'u1', locationId: 'reg-1' }) },
        { owner_id: 'u2', location_id: 'reg-1' },
        'update',
      ),
    ).resolves.toBeUndefined()
  })

  it('ANDs region into applyOwnerFilterIfNeeded for View all roles', async () => {
    clearRowLevelSecurityCache()
    loadPromotedFields.mockResolvedValue([{ apiName: ROW_LOCATION_FIELD }])
    resolveLocationScope.mockResolvedValue({ mode: 'scoped', locationId: 'reg-1' })
    resolveRoleOwnerBypass.mockResolvedValue({ viewAll: true, modifyAll: false })
    const filter = { name: { _eq: 'Acme' } }
    await expect(
      applyOwnerFilterIfNeeded(
        'opportunity',
        { me: me({ id: 'u1', locationId: 'reg-1' }) },
        filter,
      ),
    ).resolves.toEqual({
      _and: [filter, { [ROW_LOCATION_FIELD]: { _eq: 'reg-1' } }],
    })
  })
})

describe('assertRecordOwner', () => {
  it('allows the owner and admins', () => {
    expect(() =>
      assertRecordOwner(me({ id: 'u1' }), 'opportunity', {
        owner_id: 'u1',
      }),
    ).not.toThrow()
    expect(() =>
      assertRecordOwner(
        me({ id: 'u2', adminAccess: true }),
        'opportunity',
        { owner_id: 'u1' },
      ),
    ).not.toThrow()
    expect(() =>
      assertRecordOwner(
        me({ id: 'u2', roleAdminAccess: true }),
        'opportunity',
        { owner_id: 'u1' },
      ),
    ).not.toThrow()
  })

  it('denies other users and null owner', () => {
    expect(() =>
      assertRecordOwner(me({ id: 'u2' }), 'opportunity', {
        owner_id: 'u1',
      }),
    ).toThrow('Permission denied: read on opportunity')
    expect(() =>
      assertRecordOwner(me({ id: 'u1' }), 'opportunity', { owner_id: null }, 'update'),
    ).toThrow('Permission denied: update on opportunity')
  })

  it('allows read when to_user matches even if not owner', () => {
    expect(() =>
      assertRecordOwner(
        me({ id: 'admin1' }),
        'message',
        { owner_id: 'rep1', to_user: 'admin1' },
        'read',
        ['to_user'],
      ),
    ).not.toThrow()
    expect(() =>
      assertRecordOwner(
        me({ id: 'admin1' }),
        'message',
        { owner_id: 'rep1', to_user: 'admin1' },
        'update',
        ['to_user'],
      ),
    ).toThrow('Permission denied: update on message')
  })

  it('allows read for peer owners but not update', () => {
    expect(() =>
      assertRecordOwner(
        me({ id: 'u1', roleId: 'sales-rep' }),
        'message',
        { owner_id: 'u2' },
        'read',
        [],
        { peerOwnerIds: ['u1', 'u2'] },
      ),
    ).not.toThrow()
    expect(() =>
      assertRecordOwner(
        me({ id: 'u1', roleId: 'sales-rep' }),
        'message',
        { owner_id: 'u2' },
        'update',
        [],
        { peerOwnerIds: ['u1', 'u2'] },
      ),
    ).toThrow('Permission denied: update on message')
  })

  it('reads owner from nested { id } shapes', () => {
    expect(readRecordOwnerId({ owner_id: { id: 'u1' } })).toBe('u1')
    expect(readRecordOwnerId({ user_created: 'legacy-u' })).toBe('legacy-u')
    expect(() =>
      assertRecordOwner(me({ id: 'u1' }), 'opportunity', {
        user_created: { id: 'u1' },
      }),
    ).not.toThrow()
  })
})

describe('bypassesRowLevelSecurity', () => {
  it('bypasses system and admin only', () => {
    expect(bypassesRowLevelSecurity(SYSTEM_RECORD_ACCESS)).toBe(true)
    expect(bypassesRowLevelSecurity({ me: me({ id: 'u1', adminAccess: true }) })).toBe(
      true,
    )
    expect(bypassesRowLevelSecurity({ me: me({ id: 'u1' }) })).toBe(false)
    expect(bypassesRowLevelSecurity({ me: null })).toBe(false)
  })
})

describe('View all / Modify all bypass', () => {
  beforeEach(() => {
    clearRowLevelSecurityCache()
    resolveRoleOwnerBypass.mockReset()
    resolveRoleOwnerBypass.mockResolvedValue({ viewAll: false, modifyAll: false })
  })

  it('skips owner list filter when role has View all', async () => {
    resolveRoleOwnerBypass.mockResolvedValue({ viewAll: true, modifyAll: false })
    const filter = { name: { _eq: 'Acme' } }
    await expect(
      applyOwnerFilterIfNeeded('opportunity', { me: me({ id: 'u1' }) }, filter),
    ).resolves.toEqual(filter)
  })

  it('applies owner filter when role has neither View nor Modify all', async () => {
    const filter = { name: { _eq: 'Acme' } }
    await expect(
      applyOwnerFilterIfNeeded('opportunity', { me: me({ id: 'u1' }) }, filter),
    ).resolves.toEqual({
      _and: [filter, { [ROW_OWNER_FIELD]: { _eq: 'u1' } }],
    })
  })

  it('allows update of another user row when role has Modify all', async () => {
    resolveRoleOwnerBypass.mockResolvedValue({ viewAll: true, modifyAll: true })
    await expect(
      assertOwnerAccessIfNeeded(
        'opportunity',
        { me: me({ id: 'u1' }) },
        { owner_id: 'u2' },
        'update',
      ),
    ).resolves.toBeUndefined()
  })

  it('denies update of another user row with View all only', async () => {
    resolveRoleOwnerBypass.mockResolvedValue({ viewAll: true, modifyAll: false })
    await expect(
      assertOwnerAccessIfNeeded(
        'opportunity',
        { me: me({ id: 'u1' }) },
        { owner_id: 'u2' },
        'update',
      ),
    ).rejects.toThrow('Permission denied: update on opportunity')
  })

  it('list filter expands to same-role peers when enabled on the entity', async () => {
    await expect(
      applyOwnerFilterIfNeeded(
        'message',
        { me: me({ id: 'u1', roleId: 'sales-rep' }) },
        null,
      ),
    ).resolves.toEqual({
      _or: [
        { [ROW_OWNER_FIELD]: { _in: ['u1', 'u2'] } },
        { to_user: { _eq: 'u1' } },
      ],
    })
    expect(query).toHaveBeenCalled()
  })

  it('allows get-by-id read for a same-role peer on message', async () => {
    await expect(
      assertOwnerAccessIfNeeded(
        'message',
        { me: me({ id: 'u1', roleId: 'sales-rep' }) },
        { owner_id: 'u2' },
        'read',
      ),
    ).resolves.toBeUndefined()
  })
})

describe('assertRelatedOwnerFilterHopsSupported (Directus fail closed)', () => {
  beforeEach(() => {
    clearRowLevelSecurityCache()
    resolveRoleOwnerBypass.mockReset()
    resolveRoleOwnerBypass.mockResolvedValue({ viewAll: false, modifyAll: false })
    loadM2ORelations.mockReset()
    loadO2MRelations.mockReset()
    loadM2ORelations.mockImplementation(async (entity: string) => {
      if (entity === 'opportunity') {
        return [
          { fieldApiName: 'account_id', relatedEntityApiName: 'account' },
        ]
      }
      return []
    })
    loadO2MRelations.mockResolvedValue([])
  })

  it('refuses dotted filters through an owner-secured related entity', async () => {
    await expect(
      assertRelatedOwnerFilterHopsSupported(
        'opportunity',
        { 'account_id.name': { _eq: 'Acme' } },
        me({ id: 'u1' }),
      ),
    ).rejects.toThrow(
      'related owner row security cannot be applied on Directus filters for account',
    )
  })

  it('refuses nested filters through an owner-secured related entity', async () => {
    await expect(
      assertRelatedOwnerFilterHopsSupported(
        'opportunity',
        { account_id: { name: { _eq: 'Acme' } } },
        me({ id: 'u1' }),
      ),
    ).rejects.toThrow(
      'related owner row security cannot be applied on Directus filters for account',
    )
  })

  it('allows local comparison filters and admin callers', async () => {
    await expect(
      assertRelatedOwnerFilterHopsSupported(
        'opportunity',
        { stage: { _eq: 'open' } },
        me({ id: 'u1' }),
      ),
    ).resolves.toBeUndefined()
    await expect(
      assertRelatedOwnerFilterHopsSupported(
        'opportunity',
        { account_id: { name: { _eq: 'Acme' } } },
        me({ id: 'admin', adminAccess: true }),
      ),
    ).resolves.toBeUndefined()
  })

  it('allows related hops when the role has View all on the related entity', async () => {
    resolveRoleOwnerBypass.mockImplementation(
      async (_me: unknown, entity: string) =>
        entity === 'account'
          ? { viewAll: true, modifyAll: false }
          : { viewAll: false, modifyAll: false },
    )
    await expect(
      assertRelatedOwnerFilterHopsSupported(
        'opportunity',
        { account_id: { name: { _eq: 'Acme' } } },
        me({ id: 'u1' }),
      ),
    ).resolves.toBeUndefined()
  })
})

describe('owner config load failure', () => {
  beforeEach(() => {
    clearRowLevelSecurityCache()
    resolveRoleOwnerBypass.mockReset()
    resolveRoleOwnerBypass.mockResolvedValue({ viewAll: false, modifyAll: false })
    loadM2ORelations.mockReset()
    loadO2MRelations.mockReset()
    loadM2ORelations.mockResolvedValue([])
    loadO2MRelations.mockResolvedValue([])
    vi.useRealTimers()
  })

  it('denies on a first-load failure and does not cache the miss', async () => {
    vi.mocked(query).mockRejectedValueOnce(new Error('connection reset'))
    await expect(
      applyOwnerFilterIfNeeded('opportunity', { me: me({ id: 'u1' }) }, null),
    ).rejects.toThrow('connection reset')
    await expect(
      applyOwnerFilterIfNeeded('opportunity', { me: me({ id: 'u1' }) }, null),
    ).resolves.toEqual({ [ROW_OWNER_FIELD]: { _eq: 'u1' } })
  })

  it('keeps the last good config when a later refresh fails', async () => {
    vi.useFakeTimers()
    try {
      await expect(
        applyOwnerFilterIfNeeded('opportunity', { me: me({ id: 'u1' }) }, null),
      ).resolves.toEqual({ [ROW_OWNER_FIELD]: { _eq: 'u1' } })
      const callsAfterWarm = vi.mocked(query).mock.calls.length
      vi.advanceTimersByTime(CACHE_TTL_MS + 1)
      vi.mocked(query).mockRejectedValueOnce(new Error('connection reset'))
      await expect(
        applyOwnerFilterIfNeeded('opportunity', { me: me({ id: 'u1' }) }, null),
      ).resolves.toEqual({ [ROW_OWNER_FIELD]: { _eq: 'u1' } })
      expect(vi.mocked(query).mock.calls.length).toBe(callsAfterWarm + 1)

      // Negative cache: do not re-query while the failure window is open.
      await expect(
        applyOwnerFilterIfNeeded('opportunity', { me: me({ id: 'u1' }) }, null),
      ).resolves.toEqual({ [ROW_OWNER_FIELD]: { _eq: 'u1' } })
      expect(vi.mocked(query).mock.calls.length).toBe(callsAfterWarm + 1)

      vi.advanceTimersByTime(CACHE_NEGATIVE_TTL_MS + 1)
      await expect(
        applyOwnerFilterIfNeeded('opportunity', { me: me({ id: 'u1' }) }, null),
      ).resolves.toEqual({ [ROW_OWNER_FIELD]: { _eq: 'u1' } })
      expect(vi.mocked(query).mock.calls.length).toBe(callsAfterWarm + 2)
    } finally {
      vi.useRealTimers()
    }
  })
})
