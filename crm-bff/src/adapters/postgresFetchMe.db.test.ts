/**
 * PGlite: postgresFetchMe loads regionId / accessAllRegions from app_users,
 * then applyRegionContext scopes from those DB fields (not request headers).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import {
  applyIsolationSchema,
  truncateIsolationTables,
} from '../test/pgliteIsolationSchema.js'

const db = new PGlite()

vi.mock('../db/pool.js', () => ({
  query: async (sql: string, params?: unknown[]) => {
    const result = await db.query(sql, params ?? [])
    return result.rows
  },
}))

const { postgresFetchMe } = await import('./postgresUsers.js')
const { applyRegionContext, resolveRegionScope } = await import('../auth/regionContext.js')

const ROLE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const USER_ID = '11111111-1111-4111-8111-111111111111'
const REGION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const DEAD_REGION = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

beforeAll(async () => {
  await applyIsolationSchema(db)
})

beforeEach(async () => {
  await truncateIsolationTables(db)
  await db.query(
    `INSERT INTO public.app_roles (id, name, backend_role_id, is_admin, can_author_reports)
     VALUES ($1, 'Rep', 'sales-rep', false, false)`,
    [ROLE_ID],
  )
  await db.query(
    `INSERT INTO public.app_regions (id, name, is_active) VALUES
       ($1, 'Default', true),
       ($2, 'Closed', false)`,
    [REGION_ID, DEAD_REGION],
  )
})

afterAll(async () => {
  await db.close()
})

async function seedUser(opts: {
  backendUserId: string
  regionId: string | null
  accessAllRegions?: boolean
  isActive?: boolean
}): Promise<void> {
  await db.query(
    `INSERT INTO public.app_users
       (id, role_id, backend_user_id, is_active, region_id, access_all_regions,
        email, first_name, last_name)
     VALUES ($1, $2, $3, $4, $5::uuid, $6, 'u@example.com', 'Ada', 'Rep')`,
    [
      USER_ID,
      ROLE_ID,
      opts.backendUserId,
      opts.isActive ?? true,
      opts.regionId,
      opts.accessAllRegions ?? false,
    ],
  )
  await db.query(
    `INSERT INTO public.app_user_credentials (user_id, password_hash, must_change_password)
     VALUES ($1, 'x', false)`,
    [USER_ID],
  )
}

describe('postgresFetchMe region fields (PGlite)', () => {
  it('fills regionId from app_users.region_id', async () => {
    await seedUser({ backendUserId: 'me', regionId: REGION_ID })
    const me = await postgresFetchMe('me')
    expect(me).toMatchObject({
      id: 'me',
      regionId: REGION_ID,
      accessAllRegions: false,
      roleId: 'sales-rep',
    })
  })

  it('fills accessAllRegions from app_users', async () => {
    await seedUser({
      backendUserId: 'adminish',
      regionId: null,
      accessAllRegions: true,
    })
    const me = await postgresFetchMe('adminish')
    expect(me?.regionId).toBeNull()
    expect(me?.accessAllRegions).toBe(true)
  })

  it('returns null for deactivated users (JWT cannot ride is_active=false)', async () => {
    await seedUser({ backendUserId: 'gone', regionId: REGION_ID, isActive: false })
    await expect(postgresFetchMe('gone')).resolves.toBeNull()
  })

  it('applyRegionContext scopes from fetchMe regionId when region is active', async () => {
    await seedUser({ backendUserId: 'me', regionId: REGION_ID })
    const fetched = await postgresFetchMe('me')
    expect(fetched).not.toBeNull()
    const scoped = await applyRegionContext({
      ...fetched!,
      adminAccess: fetched!.adminAccess,
      roleAdminAccess: fetched!.roleAdminAccess,
      currentRegionId: null,
      regionScope: null,
    })
    expect(scoped.currentRegionId).toBe(REGION_ID)
    expect(scoped.regionScope).toEqual({ mode: 'scoped', regionId: REGION_ID })
  })

  it('applyRegionContext denies when home region is inactive in app_regions', async () => {
    await seedUser({ backendUserId: 'me', regionId: DEAD_REGION })
    const fetched = await postgresFetchMe('me')
    expect(fetched?.regionId).toBe(DEAD_REGION)
    expect(await resolveRegionScope({ ...fetched!, currentRegionId: null, regionScope: null })).toEqual({
      mode: 'deny',
      regionId: null,
    })
  })

  it('all-regions grant resolves to mode all without a request region', async () => {
    await seedUser({
      backendUserId: 'all',
      regionId: null,
      accessAllRegions: true,
    })
    const fetched = await postgresFetchMe('all')
    expect(
      await resolveRegionScope({ ...fetched!, currentRegionId: null, regionScope: null }),
    ).toEqual({ mode: 'all', regionId: null })
  })
})
