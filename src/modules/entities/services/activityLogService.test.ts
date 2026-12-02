/**
 * Owner reassignment must surface as an Activity field delta (not only "Record updated").
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  readRecordActivitiesBridge,
  readRecordRevisionsBridge,
  getCachedCollectionFields,
  getCachedRelations,
  fetchRelatedCollectionOptionById,
  readUsersBridge,
  translateField,
} = vi.hoisted(() => ({
  readRecordActivitiesBridge: vi.fn(),
  readRecordRevisionsBridge: vi.fn(),
  getCachedCollectionFields: vi.fn(),
  getCachedRelations: vi.fn(),
  fetchRelatedCollectionOptionById: vi.fn(),
  readUsersBridge: vi.fn(),
  translateField: vi.fn(
    async (field: { field?: string; name?: string }) =>
      field.field === 'owner_id' ? 'Owner' : String(field.field ?? field.name ?? ''),
  ),
}))

vi.mock('@/core/graphql/auditApi', async () => {
  const actual = await vi.importActual<typeof import('@/core/graphql/auditApi')>(
    '@/core/graphql/auditApi',
  )
  return {
    ...actual,
    readRecordActivitiesBridge,
    readRecordRevisionsBridge,
  }
})
vi.mock('./collectionSchema', () => ({
  getCachedCollectionFields,
  getCachedRelations,
  fetchRelatedCollectionOptionById,
}))
vi.mock('@/core/graphql/usersApi', () => ({
  readUsersBridge,
}))
vi.mock('@/core/translation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/translation')>()
  return {
    ...actual,
    t: (_key: string, fallback?: string) => fallback ?? _key,
    translateField,
  }
})

import { fetchRecordActivityLog } from './activityLogService'

describe('activityLogService owner reassignment', () => {
  beforeEach(() => {
    readRecordActivitiesBridge.mockReset()
    readRecordRevisionsBridge.mockReset()
    getCachedCollectionFields.mockReset()
    getCachedRelations.mockReset()
    fetchRelatedCollectionOptionById.mockReset()
    readUsersBridge.mockReset()
    translateField.mockClear()

    getCachedCollectionFields.mockResolvedValue([
      {
        field: 'owner_id',
        name: 'Owner',
        type: 'uuid',
        meta: { interface: 'select-dropdown-m2o' },
      },
      {
        field: 'name',
        name: 'Name',
        type: 'string',
        meta: {},
      },
    ])
    getCachedRelations.mockResolvedValue([
      {
        collection: 'account',
        field: 'owner_id',
        related_collection: 'users',
        meta: {},
      },
    ])
    fetchRelatedCollectionOptionById.mockImplementation(
      async (_collection: string, id: string | number) => ({
        id: String(id),
        label: id === 'old-owner' ? 'Ada Owner' : 'Bea Owner',
      }),
    )
    readUsersBridge.mockResolvedValue([
      { id: 'actor-1', first_name: 'Pat', last_name: 'Admin' },
    ])
  })

  it('shows Owner change in Activity deltas from consecutive revision snapshots', async () => {
    readRecordRevisionsBridge.mockResolvedValue([
      {
        id: 1,
        data: { id: 'rec-1', name: 'Acme', owner_id: 'old-owner' },
        parent: null,
      },
      {
        id: 2,
        data: { id: 'rec-1', name: 'Acme', owner_id: 'new-owner' },
        parent: 1,
      },
    ])
    readRecordActivitiesBridge.mockResolvedValue({
      nodes: [
        {
          id: 10,
          action: 'update',
          timestamp: '2026-11-24T10:00:00.000Z',
          user: { id: 'actor-1' },
          comment: null,
          revisions: [{ id: 2 }],
        },
      ],
      totalCount: 1,
    })

    const entries = await fetchRecordActivityLog({
      collection: 'account',
      recordId: 'rec-1',
      settings: { showDeltas: true, maxItems: 20, actions: ['update'] },
    })

    expect(entries).toHaveLength(1)
    const ownerDelta = entries[0]!.deltas.find((d) => d.field === 'owner_id')
    expect(ownerDelta).toBeTruthy()
    expect(ownerDelta!.label).toBe('Owner')
    expect(ownerDelta!.previousPreview).toMatch(/Ada Owner|old-owner/)
    expect(ownerDelta!.valuePreview).toMatch(/Bea Owner|new-owner/)
    expect(entries[0]!.summary).not.toBe('Record updated')
  })

  it('walks past stamp-only parent revisions to compute update deltas', async () => {
    readRecordRevisionsBridge.mockResolvedValue([
      {
        id: 1,
        data: { id: 'rec-1', name: 'Acme', owner_id: 'old-owner' },
        parent: null,
      },
      {
        // Stamp-only snapshot — not comparable for field deltas.
        id: 2,
        data: {
          id: 'rec-1',
          user_updated: 'actor-1',
          date_updated: '2026-11-24T09:59:00.000Z',
        },
        parent: 1,
      },
      {
        id: 3,
        data: { id: 'rec-1', name: 'Acme', owner_id: 'new-owner' },
        parent: 2,
      },
    ])
    readRecordActivitiesBridge.mockResolvedValue({
      nodes: [
        {
          id: 11,
          action: 'update',
          timestamp: '2026-11-24T10:01:00.000Z',
          user: { id: 'actor-1' },
          comment: null,
          revisions: [{ id: 3 }],
        },
      ],
      totalCount: 1,
    })

    const entries = await fetchRecordActivityLog({
      collection: 'account',
      recordId: 'rec-1',
      settings: { showDeltas: true, maxItems: 20, actions: ['update'] },
    })

    expect(entries).toHaveLength(1)
    const ownerDelta = entries[0]!.deltas.find((d) => d.field === 'owner_id')
    expect(ownerDelta).toBeTruthy()
    expect(entries[0]!.summary).not.toBe('Record updated')
  })
})

describe('activityLogService M2M profile labels', () => {
  beforeEach(() => {
    readRecordActivitiesBridge.mockReset()
    readRecordRevisionsBridge.mockReset()
    getCachedCollectionFields.mockReset()
    getCachedRelations.mockReset()
    fetchRelatedCollectionOptionById.mockReset()
    readUsersBridge.mockReset()
    translateField.mockClear()
    translateField.mockImplementation(
      async (field: { field?: string; name?: string }) =>
        field.field === 'profiles'
          ? 'Profile'
          : String(field.field ?? field.name ?? ''),
    )

    getCachedCollectionFields.mockResolvedValue([
      {
        field: 'profiles',
        name: 'Profile',
        type: 'alias',
        meta: { special: ['m2m'], interface: 'list-m2m' },
      },
      {
        field: 'name',
        name: 'Name',
        type: 'string',
        meta: {},
      },
    ])
    getCachedRelations.mockResolvedValue([
      {
        collection: 'practitioner',
        field: 'profiles',
        related_collection: 'profile',
        meta: {
          kind: 'M2M',
          junction_field: 'profile_id',
          many_collection: 'profile',
          many_field: 'profile_id',
          one_collection: 'practitioner',
          one_field: 'profiles',
        },
      },
    ])
    fetchRelatedCollectionOptionById.mockImplementation(
      async (_collection: string, id: string | number) => {
        const labels: Record<string, string> = {
          'prof-1': 'Gynecology',
          'prof-2': 'Physiotherapy',
          'prof-3': 'Therapy',
        }
        return { id: String(id), label: labels[String(id)] ?? String(id) }
      },
    )
    readUsersBridge.mockResolvedValue([
      { id: 'actor-1', first_name: 'Platform', last_name: 'Admin' },
    ])
  })

  it('shows Profile M2M names instead of junction JSON in preview and detail', async () => {
    readRecordRevisionsBridge.mockResolvedValue([
      {
        id: 1,
        data: {
          id: 'prac-1',
          name: 'Doctor First',
          profiles: [
            { id: 'j1', profile_id: 'prof-1' },
            { id: 'j2', profile_id: 'prof-2' },
          ],
        },
        parent: null,
      },
      {
        id: 2,
        data: {
          id: 'prac-1',
          name: 'Doctor First',
          profiles: [
            { id: 'j1', profile_id: 'prof-1' },
            { id: 'j2', profile_id: 'prof-2' },
            { id: 'j3', profile_id: 'prof-3' },
          ],
        },
        parent: 1,
      },
    ])
    readRecordActivitiesBridge.mockResolvedValue({
      nodes: [
        {
          id: 20,
          action: 'update',
          timestamp: '2026-12-01T11:49:00.000Z',
          user: { id: 'actor-1' },
          comment: null,
          revisions: [{ id: 2 }],
        },
      ],
      totalCount: 1,
    })

    const entries = await fetchRecordActivityLog({
      collection: 'practitioner',
      recordId: 'prac-1',
      settings: { showDeltas: true, maxItems: 20, actions: ['update'] },
    })

    expect(entries).toHaveLength(1)
    const profileDelta = entries[0]!.deltas.find((d) => d.field === 'profiles')
    expect(profileDelta).toBeTruthy()
    expect(profileDelta!.label).toBe('Profile')
    expect(profileDelta!.previousPreview).toBe('Gynecology, Physiotherapy')
    expect(profileDelta!.valuePreview).toContain('Therapy')
    expect(profileDelta!.previousValue).toBe('Gynecology, Physiotherapy')
    expect(profileDelta!.value).toBe('Gynecology, Physiotherapy, Therapy')
    expect(profileDelta!.value).not.toContain('{')
    expect(entries[0]!.summary).toContain('Profile:')
    expect(entries[0]!.summary).not.toMatch(/items/)
  })
})
