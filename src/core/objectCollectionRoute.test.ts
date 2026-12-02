import { describe, expect, it, vi } from 'vitest'

vi.mock('@/modules/entities/services/collectionSchema', () => ({
  clearMetadataCache: vi.fn(),
  getCachedCollections: vi.fn(),
}))

import type { RouteLocationNormalized } from 'vue-router'
import { getCachedCollections } from '@/modules/entities/services/collectionSchema'
import { guardObjectCollectionRoute, matchObjectCollection } from './objectCollectionRoute'

function route(path: string, collection: string, name = 'object-list'): RouteLocationNormalized {
  return {
    path,
    name,
    params: { collection },
    query: { q: '1' },
    hash: '',
  } as unknown as RouteLocationNormalized
}

const registered = ['practitioner', 'crm_schedule', 'Setting']

describe('matchObjectCollection', () => {
  it('accepts the exact registry api_name', () => {
    expect(matchObjectCollection('practitioner', registered)).toEqual({ kind: 'exact' })
    expect(matchObjectCollection('Setting', registered)).toEqual({ kind: 'exact' })
  })

  it('redirects a different casing to the registry api_name', () => {
    expect(matchObjectCollection('Practitioner', registered)).toEqual({
      kind: 'redirect',
      collection: 'practitioner',
    })
    expect(matchObjectCollection('setting', registered)).toEqual({
      kind: 'redirect',
      collection: 'Setting',
    })
  })

  it('reports unknown collections as missing', () => {
    expect(matchObjectCollection('doctor', registered)).toEqual({ kind: 'missing' })
  })
})

describe('guardObjectCollectionRoute', () => {
  vi.mocked(getCachedCollections).mockResolvedValue(
    registered.map((collection) => ({ collection })) as never,
  )

  it('ignores non-object routes', async () => {
    expect(await guardObjectCollectionRoute(route('/setup/objects/X', 'X'))).toBe(true)
  })

  it('lets exact collections through', async () => {
    expect(await guardObjectCollectionRoute(route('/object/practitioner', 'practitioner'))).toBe(true)
  })

  it('redirects wrong casing to the registry api_name', async () => {
    expect(await guardObjectCollectionRoute(route('/object/Practitioner', 'Practitioner'))).toEqual({
      name: 'object-list',
      params: { collection: 'practitioner' },
      query: { q: '1' },
      hash: '',
      replace: true,
    })
  })

  it('renders not-found for unknown collections', async () => {
    expect(await guardObjectCollectionRoute(route('/object/doctor/42', 'doctor', 'record-details'))).toEqual({
      name: 'not-found',
      params: { pathMatch: ['object', 'doctor', '42'] },
      query: { q: '1' },
      hash: '',
      replace: true,
    })
  })
})
