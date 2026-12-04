/**
 * Real-Postgres (PGlite) coverage for peer owner id SQL.
 * Schema columns match kernel migrations via applyIsolationSchema.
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

vi.mock('./cacheEpoch.js', () => ({
  readCacheEpoch: async () => 1,
  bumpCacheEpoch: async () => 1,
}))

const { clearRowLevelSecurityCache, listBackendUserIdsForMyTeams, listBackendUserIdsForRole } =
  await import('./rowLevelSecurity.js')

const ROLE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ME_ID = '11111111-1111-4111-8111-111111111111'
const MATE_ID = '22222222-2222-4222-8222-222222222222'
const GONE_ID = '33333333-3333-4333-8333-333333333333'
const TEAM_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const REGION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

beforeAll(async () => {
  await applyIsolationSchema(db)
})

beforeEach(async () => {
  clearRowLevelSecurityCache()
  await truncateIsolationTables(db)
  await db.query(
    `INSERT INTO public.app_roles (id, name, backend_role_id, can_author_reports)
     VALUES ($1, 'Sales Rep', 'sales-rep', false)`,
    [ROLE_ID],
  )
  await db.query(
    `INSERT INTO public.app_locations (id, name, is_active) VALUES ($1, 'Default', true)`,
    [REGION_ID],
  )
  await db.query(
    `INSERT INTO public.app_users
       (id, role_id, backend_user_id, is_active, location_id, access_all_locations, email)
     VALUES
       ($1, $4, 'me', true, $5, false, 'me@example.com'),
       ($2, $4, 'mate', true, $5, false, 'mate@example.com'),
       ($3, $4, 'gone', false, $5, false, 'gone@example.com')`,
    [ME_ID, MATE_ID, GONE_ID, ROLE_ID, REGION_ID],
  )
  await db.query(
    `INSERT INTO public.app_teams (id, name, is_active) VALUES ($1, 'Clinic A', true)`,
    [TEAM_ID],
  )
  await db.query(
    `INSERT INTO public.app_team_members (team_id, user_id) VALUES
      ($1, $2), ($1, $3), ($1, $4)`,
    [TEAM_ID, ME_ID, MATE_ID, GONE_ID],
  )
})

afterAll(async () => {
  await db.close()
})

describe('peer lookups against Postgres (PGlite)', () => {
  it('excludes deactivated teammates from team peer ids', async () => {
    const ids = await listBackendUserIdsForMyTeams('me')
    expect(ids.sort()).toEqual(['mate', 'me'])
    expect(ids).not.toContain('gone')
  })

  it('returns no team peers when the team is inactive', async () => {
    await db.query(`UPDATE public.app_teams SET is_active = false WHERE id = $1`, [TEAM_ID])
    clearRowLevelSecurityCache()
    await expect(listBackendUserIdsForMyTeams('me')).resolves.toEqual([])
  })

  it('excludes deactivated users from same-role peer ids', async () => {
    const ids = await listBackendUserIdsForRole('sales-rep')
    expect(ids.sort()).toEqual(['mate', 'me'])
    expect(ids).not.toContain('gone')
  })

  it('same-role lookup also matches app_roles.id text', async () => {
    const ids = await listBackendUserIdsForRole(ROLE_ID)
    expect(ids.sort()).toEqual(['mate', 'me'])
  })
})
