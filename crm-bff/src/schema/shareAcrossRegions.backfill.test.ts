import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))

vi.mock('../computed/fieldMeta.js', () => ({
  clearComputedFieldMetaCache: vi.fn(),
}))
vi.mock('../computed/applyAutoNumber.js', () => ({
  ensureAutoNumberCounter: vi.fn(),
}))
vi.mock('../computed/autoNumberFormat.js', () => ({
  buildAutoNumberFieldOptions: vi.fn(),
}))
vi.mock('../adapters/records/relations.js', () => ({
  clearRecordRelationsCache: vi.fn(),
}))
vi.mock('./ddlSync.js', () => ({
  applyDdlActions: vi.fn(),
  planEntityDdlSync: vi.fn(async () => []),
}))
vi.mock('./uniqueGroups.js', () => ({
  applyUniqueIndexActions: vi.fn(),
  planUniqueIndexActions: vi.fn(async () => []),
}))
vi.mock('./crmStorage.js', async () => {
  const actual = await vi.importActual<typeof import('./crmStorage.js')>(
    './crmStorage.js',
  )
  return {
    ...actual,
    clearCrmStorageCache: vi.fn(),
  }
})

import {
  backfillNullRegionIdsForEntity,
  resolveDefaultRegionIdForBackfill,
} from './entityRegistry.js'

describe('shareAcrossRegions NULL region backfill', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('prefers Default region then falls back to first active', async () => {
    query.mockResolvedValueOnce([{ id: 'reg-default' }])
    await expect(resolveDefaultRegionIdForBackfill()).resolves.toBe(
      'reg-default',
    )

    query.mockResolvedValueOnce([])
    query.mockResolvedValueOnce([{ id: 'reg-como' }])
    await expect(resolveDefaultRegionIdForBackfill()).resolves.toBe('reg-como')
  })

  it('stamps NULL region_id on typed crm_schema tables', async () => {
    query
      .mockResolvedValueOnce([{ id: 'reg-default' }]) // resolveDefault
      .mockResolvedValueOnce([{ column_name: 'region_id' }]) // information_schema
      .mockResolvedValueOnce([{ id: 'row-1' }, { id: 'row-2' }]) // UPDATE RETURNING

    const count = await backfillNullRegionIdsForEntity('patient', {
      storage: 'typed',
    })
    expect(count).toBe(2)
    expect(String(query.mock.calls[2]?.[0])).toMatch(/SET region_id/)
    expect(query.mock.calls[2]?.[1]).toEqual(['reg-default'])
  })

  it('stamps NULL region_id on jsonb business_records', async () => {
    query
      .mockResolvedValueOnce([{ id: 'reg-default' }])
      .mockResolvedValueOnce([{ id: 'br-1' }])

    const count = await backfillNullRegionIdsForEntity('legacy_obj', {
      storage: 'jsonb',
    })
    expect(count).toBe(1)
    expect(String(query.mock.calls[1]?.[0])).toMatch(/business_records/)
  })
})
