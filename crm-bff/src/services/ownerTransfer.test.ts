import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
const loadM2ORelations = vi.fn()
const resolveEntityOwnerSecurity = vi.fn()
const listOwnerSecuredEntityApiNames = vi.fn()
const assertActiveOwnerId = vi.fn()
const canAssignOwnerOnCreate = vi.fn()
const findManyRecords = vi.fn()
const updateRecord = vi.fn()

vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))

vi.mock('../adapters/records/relations.js', () => ({
  loadM2ORelations: (...args: unknown[]) => loadM2ORelations(...args),
}))

vi.mock('./rowLevelSecurity.js', () => ({
  isAdminMe: (me: { adminAccess?: boolean } | null | undefined) =>
    Boolean(me?.adminAccess),
  listOwnerSecuredEntityApiNames: (...args: unknown[]) =>
    listOwnerSecuredEntityApiNames(...args),
  readRecordOwnerId: (row: Record<string, unknown>) =>
    typeof row.owner_id === 'string' ? row.owner_id : null,
  resolveEntityOwnerSecurity: (...args: unknown[]) =>
    resolveEntityOwnerSecurity(...args),
  ROW_OWNER_FIELD: 'owner_id',
}))

vi.mock('./ownerInheritance.js', () => ({
  assertActiveOwnerId: (...args: unknown[]) => assertActiveOwnerId(...args),
  canAssignOwnerOnCreate: (...args: unknown[]) => canAssignOwnerOnCreate(...args),
}))

vi.mock('../adapters/records/facade.js', () => ({
  findManyRecords: (...args: unknown[]) => findManyRecords(...args),
  updateRecord: (...args: unknown[]) => updateRecord(...args),
}))

vi.mock('../adapters/records/types.js', () => ({
  isSystemRecordAccess: (access: { kind?: string }) => access?.kind === 'system',
  SYSTEM_RECORD_ACCESS: { kind: 'system' },
}))

import {
  cascadeInheritedOwners,
  listInheritOwnerChildLinks,
  resolveOwnerIdAllowInactive,
  transferOwnedRecords,
} from './ownerTransfer.js'

describe('resolveOwnerIdAllowInactive', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('returns backend_user_id for inactive leavers', async () => {
    query.mockResolvedValue([{ actor_id: 'leaver-backend' }])
    await expect(resolveOwnerIdAllowInactive('user-uuid')).resolves.toBe(
      'leaver-backend',
    )
  })

  it('returns null when unknown', async () => {
    query.mockResolvedValue([])
    await expect(resolveOwnerIdAllowInactive('missing')).resolves.toBeNull()
  })
})

describe('listInheritOwnerChildLinks', () => {
  beforeEach(() => {
    listOwnerSecuredEntityApiNames.mockReset()
    resolveEntityOwnerSecurity.mockReset()
    loadM2ORelations.mockReset()
    query.mockReset()
  })

  it('returns children whose inheritOwnerFrom M2O points at the parent', async () => {
    listOwnerSecuredEntityApiNames.mockResolvedValue([
      'opportunity_item',
      'quote',
      'account',
    ])
    resolveEntityOwnerSecurity.mockImplementation(async (apiName: string) => {
      if (apiName === 'opportunity_item') {
        return { mode: 'owner', inheritOwnerFrom: 'opportunity', readAlsoIf: [], readAlsoIfSameRole: false, readAlsoIfSameTeam: false, filterByUserRegion: false }
      }
      if (apiName === 'quote') {
        return { mode: 'owner', inheritOwnerFrom: 'opportunity_id', readAlsoIf: [], readAlsoIfSameRole: false, readAlsoIfSameTeam: false, filterByUserRegion: false }
      }
      return { mode: 'owner', inheritOwnerFrom: null, readAlsoIf: [], readAlsoIfSameRole: false, readAlsoIfSameTeam: false, filterByUserRegion: false }
    })
    loadM2ORelations.mockImplementation(async (apiName: string) => {
      if (apiName === 'opportunity_item') {
        return [{ fieldApiName: 'opportunity', relatedEntityApiName: 'opportunity' }]
      }
      if (apiName === 'quote') {
        return [{ fieldApiName: 'opportunity_id', relatedEntityApiName: 'opportunity' }]
      }
      return []
    })

    await expect(listInheritOwnerChildLinks('opportunity')).resolves.toEqual([
      { entityApiName: 'opportunity_item', parentField: 'opportunity' },
      { entityApiName: 'quote', parentField: 'opportunity_id' },
    ])
  })
})

describe('cascadeInheritedOwners', () => {
  beforeEach(() => {
    listOwnerSecuredEntityApiNames.mockReset()
    resolveEntityOwnerSecurity.mockReset()
    loadM2ORelations.mockReset()
    findManyRecords.mockReset()
    updateRecord.mockReset()
  })

  it('updates child owners and recurses via updateRecord', async () => {
    listOwnerSecuredEntityApiNames.mockResolvedValue(['opportunity_item'])
    resolveEntityOwnerSecurity.mockResolvedValue({
      mode: 'owner',
      inheritOwnerFrom: 'opportunity',
      readAlsoIf: [],
      readAlsoIfSameRole: false,
      readAlsoIfSameTeam: false,
      filterByUserRegion: false,
    })
    loadM2ORelations.mockResolvedValue([
      { fieldApiName: 'opportunity', relatedEntityApiName: 'opportunity' },
    ])
    findManyRecords.mockResolvedValue({
      nodes: [
        { id: 'item-1', owner_id: 'old' },
        { id: 'item-2', owner_id: 'new' },
      ],
    })
    updateRecord.mockResolvedValue({ id: 'item-1', owner_id: 'new' })

    const count = await cascadeInheritedOwners({
      parentEntityApiName: 'opportunity',
      parentRecordId: 'opp-1',
      newOwnerId: 'new',
      actorUserId: 'admin',
    })

    expect(count).toBe(1)
    expect(updateRecord).toHaveBeenCalledWith(
      'opportunity_item',
      'item-1',
      { owner_id: 'new' },
      null,
      expect.objectContaining({
        actorUserId: 'admin',
        ownerCascadeVisited: expect.any(Set),
      }),
    )
  })
})

describe('transferOwnedRecords', () => {
  beforeEach(() => {
    query.mockReset()
    assertActiveOwnerId.mockReset()
    canAssignOwnerOnCreate.mockReset()
    listOwnerSecuredEntityApiNames.mockReset()
    resolveEntityOwnerSecurity.mockReset()
    findManyRecords.mockReset()
    updateRecord.mockReset()
  })

  it('rejects non-admins', async () => {
    await expect(
      transferOwnedRecords({
        fromOwnerId: 'a',
        toOwnerId: 'b',
        access: { me: { id: 'rep', adminAccess: false } as never },
      }),
    ).rejects.toThrow(/Permission denied/)
  })

  it('reassigns owned rows for a leaver', async () => {
    query.mockResolvedValue([{ actor_id: 'leaver' }])
    assertActiveOwnerId.mockResolvedValue('manager')
    canAssignOwnerOnCreate.mockResolvedValue(true)
    listOwnerSecuredEntityApiNames.mockResolvedValue(['account', 'opportunity_item'])
    resolveEntityOwnerSecurity.mockImplementation(async (apiName: string) => ({
      mode: 'owner',
      inheritOwnerFrom: apiName === 'opportunity_item' ? 'opportunity' : null,
      readAlsoIf: [],
      readAlsoIfSameRole: false,
      readAlsoIfSameTeam: false,
      filterByUserRegion: false,
    }))
    findManyRecords.mockImplementation(async (entity: string) => {
      if (entity === 'account') {
        return { nodes: [{ id: 'acc-1', owner_id: 'leaver' }] }
      }
      return { nodes: [] }
    })
    updateRecord.mockResolvedValue({ id: 'acc-1', owner_id: 'manager' })

    const result = await transferOwnedRecords({
      fromOwnerId: 'leaver-user',
      toOwnerId: 'manager-user',
      access: { me: { id: 'admin', adminAccess: true } as never },
      actorUserId: 'admin',
    })

    expect(result).toMatchObject({
      fromOwnerId: 'leaver',
      toOwnerId: 'manager',
      totalUpdated: 1,
    })
    expect(updateRecord).toHaveBeenCalledWith(
      'account',
      'acc-1',
      { owner_id: 'manager' },
      null,
      expect.objectContaining({ actorUserId: 'admin' }),
    )
    // Parents before inherit children
    expect(findManyRecords.mock.calls[0]?.[0]).toBe('account')
  })
})
