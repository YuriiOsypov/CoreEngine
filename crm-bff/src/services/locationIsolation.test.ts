/**
 * Cross-region isolation: region-B callers cannot restore / hard-delete /
 * touch files / related-filter / rollup-count region-A rows.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MeUser } from '../adapters/usersAdapter.js'

const resolveRoleOwnerBypass = vi.fn()
const loadPromotedFields = vi.fn()
const resolveLocationScope = vi.fn()
const resolveRecordsStore = vi.fn()
const assertMeEntityPermission = vi.fn()
const assertReadableQuery = vi.fn()

vi.mock('./rolePermissions.js', () => ({
  resolveRoleOwnerBypass: (...args: unknown[]) => resolveRoleOwnerBypass(...args),
  assertMeEntityPermission: (...args: unknown[]) =>
    assertMeEntityPermission(...args),
}))

vi.mock('./cacheEpoch.js', () => ({
  readCacheEpoch: async () => 1,
  bumpCacheEpoch: async () => 1,
}))

vi.mock('../schema/crmStorage.js', () => ({
  loadPromotedFields: (...args: unknown[]) => loadPromotedFields(...args),
}))

vi.mock('../auth/locationContext.js', () => ({
  resolveLocationScope: (...args: unknown[]) => resolveLocationScope(...args),
}))

vi.mock('../adapters/records/relations.js', () => ({
  loadM2ORelations: async () => [],
  loadO2MRelations: async () => [],
}))

vi.mock('../adapters/records/registry.js', () => ({
  resolveRecordsStore: (...args: unknown[]) => resolveRecordsStore(...args),
}))

vi.mock('../adapters/records/entityName.js', () => ({
  resolveCanonicalEntityApiName: async (entity: string) => entity,
}))

vi.mock('./fieldSecurity.js', () => ({
  assertReadableQuery: (...args: unknown[]) => assertReadableQuery(...args),
  resolveFieldAccess: async () => null,
  filterReadableFieldPaths: (fields: unknown) => fields,
  redactRecord: (row: unknown) => row,
  redactRecords: (rows: unknown) => rows,
  assertPayloadWritable: vi.fn(),
  assertFieldsEditable: vi.fn(),
}))

vi.mock('../db/pool.js', () => ({
  query: vi.fn(async (sql: string) => {
    if (String(sql).includes('FROM public.entities')) {
      return [
        {
          api_name: 'patient',
          backend_config: { rowLevelSecurity: 'owner' },
        },
        {
          api_name: 'visit',
          backend_config: { rowLevelSecurity: 'owner' },
        },
      ]
    }
    return []
  }),
}))

import {
  applyOwnerFilterIfNeeded,
  assertOwnerAccessIfNeeded,
  clearRowLevelSecurityCache,
  relatedOwnerFilterIfNeeded,
  relatedOwnerSqlIfNeeded,
  ROW_OWNER_FIELD,
  ROW_LOCATION_FIELD,
} from './rowLevelSecurity.js'
import {
  hardDeleteRecord,
  restoreRecord,
} from '../adapters/records/facade.js'
import { assertFileParentWritable } from '../files/fileAccess.js'

function meB(): MeUser {
  return {
    id: 'user-b',
    firstName: null,
    lastName: null,
    email: 'b@example.com',
    adminAccess: false,
    roleId: 'role-b',
    roleName: 'Rep',
    roleAdminAccess: false,
    canAuthorReports: false,
    locationId: 'reg-b',
    accessAllLocations: false,
    currentLocationId: 'reg-b',
    mustChangePassword: false,
  }
}

const regionARow = {
  id: 'rec-a',
  [ROW_OWNER_FIELD]: 'user-b',
  [ROW_LOCATION_FIELD]: 'reg-a',
}

describe('region isolation (region-B vs region-A row)', () => {
  beforeEach(() => {
    clearRowLevelSecurityCache()
    resolveRoleOwnerBypass.mockReset()
    resolveRoleOwnerBypass.mockResolvedValue({
      viewAll: false,
      modifyAll: false,
    })
    loadPromotedFields.mockReset()
    loadPromotedFields.mockResolvedValue([{ apiName: ROW_LOCATION_FIELD }])
    resolveLocationScope.mockReset()
    resolveLocationScope.mockResolvedValue({
      mode: 'scoped',
      locationId: 'reg-b',
    })
    resolveRecordsStore.mockReset()
    assertMeEntityPermission.mockReset()
    assertMeEntityPermission.mockResolvedValue(undefined)
    assertReadableQuery.mockReset()
    assertReadableQuery.mockResolvedValue(undefined)
  })

  it('assertOwnerAccessIfNeeded denies update/delete on a region-A row', async () => {
    await expect(
      assertOwnerAccessIfNeeded('patient', { me: meB() }, regionARow, 'update'),
    ).rejects.toThrow('Permission denied: update on patient')
    await expect(
      assertOwnerAccessIfNeeded('patient', { me: meB() }, regionARow, 'delete'),
    ).rejects.toThrow('Permission denied: delete on patient')
  })

  it('restoreRecord refuses a region-A row for a region-B caller', async () => {
    const store = {
      findOne: vi.fn(async () => ({ ...regionARow })),
      restore: vi.fn(async () => {
        throw new Error('restore must not run')
      }),
    }
    resolveRecordsStore.mockResolvedValue(store)
    await expect(
      restoreRecord('patient', 'rec-a', undefined, { me: meB() }),
    ).rejects.toThrow('Permission denied')
    expect(store.restore).not.toHaveBeenCalled()
  })

  it('hardDeleteRecord refuses a region-A row for a region-B caller', async () => {
    const store = {
      findOne: vi.fn(async () => ({ ...regionARow })),
      hardDelete: vi.fn(async () => {
        throw new Error('hardDelete must not run')
      }),
    }
    resolveRecordsStore.mockResolvedValue(store)
    await expect(
      hardDeleteRecord('patient', 'rec-a', { me: meB() }),
    ).rejects.toThrow('Permission denied')
    expect(store.hardDelete).not.toHaveBeenCalled()
  })

  it('file parent write refuses a region-A parent for a region-B caller', async () => {
    resolveRecordsStore.mockResolvedValue({
      findOne: vi.fn(async () => ({ ...regionARow })),
    })
    await expect(
      assertFileParentWritable(meB(), 'patient', 'rec-a'),
    ).rejects.toThrow('Permission denied')
  })

  it('relatedOwnerFilterIfNeeded restricts related hops to region-B', async () => {
    await expect(relatedOwnerFilterIfNeeded('patient', meB())).resolves.toEqual(
      {
        _and: [
          { [ROW_OWNER_FIELD]: { _eq: 'user-b' } },
          { [ROW_LOCATION_FIELD]: { _eq: 'reg-b' } },
        ],
      },
    )
  })

  it('relatedOwnerSqlIfNeeded ANDs location into EXISTS SQL', async () => {
    const frag = await relatedOwnerSqlIfNeeded(
      'patient',
      meB(),
      'r.owner_id',
      3,
      'r',
    )
    expect(frag).not.toBeNull()
    expect(frag!.sql).toContain('r.location_id')
    expect(frag!.params).toContain('reg-b')
  })

  it('applyOwnerFilterIfNeeded (rollups) ANDs location into the child filter', async () => {
    const filter = { parent_id: { _eq: 'p1' } }
    await expect(
      applyOwnerFilterIfNeeded('visit', { me: meB() }, filter),
    ).resolves.toEqual({
      _and: [
        {
          _and: [filter, { [ROW_LOCATION_FIELD]: { _eq: 'reg-b' } }],
        },
        { [ROW_OWNER_FIELD]: { _eq: 'user-b' } },
      ],
    })
  })
})
