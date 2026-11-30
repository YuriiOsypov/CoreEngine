import { randomUUID } from 'node:crypto'
import { query } from '../db/pool.js'
import { clearRowLevelSecurityCache } from './rowLevelSecurity.js'

export interface AppTeamAdmin {
  id: string
  name: string
  isActive: boolean
  memberCount: number
  memberUserIds: string[]
}

export interface CreateAppTeamInput {
  name: string
  isActive?: boolean | null
}

export interface UpdateAppTeamInput {
  name?: string | null
  isActive?: boolean | null
}

function normalizeName(value: string | null | undefined): string {
  return String(value || '').trim()
}

async function assertTeamNameAvailable(
  name: string,
  exceptTeamId?: string,
): Promise<void> {
  const rows = await query<{ id: string }>(
    exceptTeamId
      ? `SELECT id::text AS id FROM public.app_teams
         WHERE lower(name) = lower($1) AND id <> $2::uuid LIMIT 1`
      : `SELECT id::text AS id FROM public.app_teams
         WHERE lower(name) = lower($1) LIMIT 1`,
    exceptTeamId ? [name, exceptTeamId] : [name],
  )
  if (rows[0]) throw new Error(`Team name already in use: ${name}`)
}

export async function listAppTeamsAdmin(): Promise<AppTeamAdmin[]> {
  const rows = await query<{
    id: string
    name: string
    is_active: boolean
    member_count: string
    member_user_ids: string[] | null
  }>(
    `SELECT
       t.id::text AS id,
       t.name,
       t.is_active,
       COUNT(m.user_id)::text AS member_count,
       COALESCE(
         array_agg(m.user_id::text ORDER BY m.user_id) FILTER (WHERE m.user_id IS NOT NULL),
         '{}'::text[]
       ) AS member_user_ids
     FROM public.app_teams t
     LEFT JOIN public.app_team_members m ON m.team_id = t.id
     GROUP BY t.id
     ORDER BY t.name ASC`,
  )
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    isActive: Boolean(row.is_active),
    memberCount: Number(row.member_count || 0),
    memberUserIds: Array.isArray(row.member_user_ids)
      ? row.member_user_ids.filter(Boolean)
      : [],
  }))
}

export async function createAppTeam(
  input: CreateAppTeamInput,
): Promise<AppTeamAdmin> {
  const name = normalizeName(input.name)
  if (!name) throw new Error('Team name is required')
  await assertTeamNameAvailable(name)
  const id = randomUUID()
  const isActive = input.isActive !== false
  await query(
    `INSERT INTO public.app_teams (id, name, is_active)
     VALUES ($1::uuid, $2, $3)`,
    [id, name, isActive],
  )
  clearRowLevelSecurityCache()
  const teams = await listAppTeamsAdmin()
  const created = teams.find((team) => team.id === id)
  if (!created) throw new Error('Failed to create team')
  return created
}

export async function updateAppTeam(
  id: string,
  input: UpdateAppTeamInput,
): Promise<AppTeamAdmin> {
  const teamId = String(id || '').trim()
  if (!teamId) throw new Error('Team id is required')
  const existing = await query<{
    id: string
    name: string
    is_active: boolean
  }>(
    `SELECT id::text AS id, name, is_active
     FROM public.app_teams WHERE id = $1::uuid LIMIT 1`,
    [teamId],
  )
  if (!existing[0]) throw new Error(`Team not found: ${teamId}`)

  const nextName =
    input.name !== undefined && input.name !== null
      ? normalizeName(input.name)
      : existing[0].name
  if (!nextName) throw new Error('Team name is required')
  await assertTeamNameAvailable(nextName, teamId)

  const nextActive =
    input.isActive !== undefined && input.isActive !== null
      ? Boolean(input.isActive)
      : Boolean(existing[0].is_active)

  await query(
    `UPDATE public.app_teams
     SET name = $2, is_active = $3, updated_at = now()
     WHERE id = $1::uuid`,
    [teamId, nextName, nextActive],
  )
  clearRowLevelSecurityCache()
  const teams = await listAppTeamsAdmin()
  const updated = teams.find((team) => team.id === teamId)
  if (!updated) throw new Error(`Team not found after update: ${teamId}`)
  return updated
}

export async function deleteAppTeam(id: string): Promise<boolean> {
  const teamId = String(id || '').trim()
  if (!teamId) throw new Error('Team id is required')
  const rows = await query<{ id: string }>(
    `DELETE FROM public.app_teams WHERE id = $1::uuid RETURNING id::text AS id`,
    [teamId],
  )
  if (!rows[0]) throw new Error(`Team not found: ${teamId}`)
  clearRowLevelSecurityCache()
  return true
}

export async function replaceTeamMembers(
  teamId: string,
  userIds: string[],
): Promise<AppTeamAdmin> {
  const id = String(teamId || '').trim()
  if (!id) throw new Error('Team id is required')
  const existing = await query<{ id: string }>(
    `SELECT id::text AS id FROM public.app_teams WHERE id = $1::uuid LIMIT 1`,
    [id],
  )
  if (!existing[0]) throw new Error(`Team not found: ${id}`)

  const uniqueIds = [
    ...new Set(
      (Array.isArray(userIds) ? userIds : [])
        .map((raw) => String(raw || '').trim())
        .filter(Boolean),
    ),
  ]

  if (uniqueIds.length) {
    const found = await query<{ id: string }>(
      `SELECT id::text AS id FROM public.app_users WHERE id = ANY($1::uuid[])`,
      [uniqueIds],
    )
    if (found.length !== uniqueIds.length) {
      throw new Error('One or more team members are not valid users')
    }
  }

  await query(`DELETE FROM public.app_team_members WHERE team_id = $1::uuid`, [
    id,
  ])
  for (const userId of uniqueIds) {
    await query(
      `INSERT INTO public.app_team_members (team_id, user_id)
       VALUES ($1::uuid, $2::uuid)`,
      [id, userId],
    )
  }
  clearRowLevelSecurityCache()
  const teams = await listAppTeamsAdmin()
  const updated = teams.find((team) => team.id === id)
  if (!updated) throw new Error(`Team not found after membership replace: ${id}`)
  return updated
}
