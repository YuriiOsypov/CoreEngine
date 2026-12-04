/**
 * Proxy to sibling ArchiveEngine for cold history.
 * Region scope from verified identity only (never client body/query region).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { requireAuthenticatedUser } from '../auth/accessGuards.js'
import { resolveLocationScope } from '../auth/locationContext.js'
import { readRolePreviewHeader } from '../auth/rolePreview.js'
import { query } from '../db/pool.js'
import { readArchiveConfig } from '../schema/archiveConfig.js'
import { assertEntityPermission } from '../services/rolePermissions.js'

function authHeaderFromRequest(request: FastifyRequest): string | null {
  return typeof request.headers.authorization === 'string'
    ? request.headers.authorization
    : null
}

function archiveEngineBase(): string {
  return (
    process.env.ARCHIVE_ENGINE_URL || 'http://localhost:4200'
  ).replace(/\/$/, '')
}

function archiveServiceToken(): string {
  return (
    process.env.ARCHIVE_SERVICE_TOKEN ||
    process.env.ARCHIVE_ENGINE_TOKEN ||
    ''
  ).trim()
}

async function proxyArchive(
  pathAndQuery: string,
): Promise<{ status: number; body: unknown }> {
  const token = archiveServiceToken()
  if (!token) {
    return {
      status: 503,
      body: { error: 'ARCHIVE_SERVICE_TOKEN is not configured' },
    }
  }
  const url = `${archiveEngineBase()}${pathAndQuery}`
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
  })
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = { error: text || `ArchiveEngine HTTP ${res.status}` }
  }
  return { status: res.status, body }
}

export async function registerArchiveRestApi(
  app: FastifyInstance,
): Promise<void> {
  /**
   * Enabled archive parent entities the caller may read.
   * Optional ?partyEntity=account filters to parents whose partyField → that entity
   * (Account page history: opportunity, and later purchase_order / work_order).
   */
  app.get('/api/v1/archive/catalog', async (request, reply) => {
    let me
    try {
      me = await requireAuthenticatedUser({
        authorization: authHeaderFromRequest(request),
        rolePreview: readRolePreviewHeader(
          request.headers as Record<string, unknown>,
        ),
      })
    } catch {
      return reply
        .status(401)
        .send({ error: 'Authorization Bearer token required' })
    }
    void me

    const partyFilter = String(
      (request.query as Record<string, unknown>).partyEntity || '',
    )
      .trim()
      .toLowerCase()

    const rows = await query<{
      api_name: string
      label: string
      backend_config: unknown
    }>(
      `SELECT api_name, label, backend_config
       FROM public.entities
       WHERE deleted_at IS NULL
         AND COALESCE(backend_config->'archive'->>'enabled', 'false') IN ('true', '1')`,
    )

    const authCtx = {
      authorization: authHeaderFromRequest(request),
      rolePreview: readRolePreviewHeader(
        request.headers as Record<string, unknown>,
      ),
    }

    const entities: Array<{
      apiName: string
      label: string
      partyField: string | null
      partyEntity: string | null
    }> = []

    for (const row of rows) {
      const apiName = String(row.api_name)
      const backend =
        row.backend_config && typeof row.backend_config === 'object'
          ? (row.backend_config as Record<string, unknown>)
          : {}
      const archive = readArchiveConfig(backend)
      if (!archive.enabled) continue

      let partyEntity: string | null = null
      if (archive.partyField) {
        const rel = await query<{ related: string | null }>(
          `SELECT rel.api_name AS related
           FROM public.fields f
           JOIN public.entities e ON e.id = f.entity_id
           LEFT JOIN public.relations r ON r.field_id = f.id
           LEFT JOIN public.entities rel ON rel.id = r.related_entity_id
           WHERE e.api_name = $1 AND f.api_name = $2 AND f.deleted_at IS NULL
           LIMIT 1`,
          [apiName, archive.partyField],
        )
        partyEntity = rel[0]?.related ? String(rel[0].related) : null
      }

      if (partyFilter) {
        const matchesParty =
          partyEntity === partyFilter ||
          archive.partyField === `${partyFilter}_id` ||
          archive.partyField === partyFilter
        if (!matchesParty) continue
      }

      try {
        await assertEntityPermission(authCtx, apiName, 'read')
      } catch {
        continue
      }

      entities.push({
        apiName,
        label: String(row.label || apiName),
        partyField: archive.partyField,
        partyEntity,
      })
    }

    return reply.send({ entities })
  })

  app.get('/api/v1/archive/records', async (request, reply) => {
    let me
    try {
      me = await requireAuthenticatedUser({
        authorization: authHeaderFromRequest(request),
        rolePreview: readRolePreviewHeader(
          request.headers as Record<string, unknown>,
        ),
      })
    } catch {
      return reply
        .status(401)
        .send({ error: 'Authorization Bearer token required' })
    }

    const q = request.query as Record<string, unknown>
    const entity = String(q.entity || '').trim().toLowerCase()
    const clientId = String(q.clientId || '').trim()
    const limit = String(q.limit || '50')
    if (!entity || !clientId) {
      return reply
        .status(400)
        .send({ error: 'entity and clientId are required' })
    }

    const authCtx = {
      authorization: authHeaderFromRequest(request),
      rolePreview: readRolePreviewHeader(
        request.headers as Record<string, unknown>,
      ),
    }
    try {
      me = await assertEntityPermission(authCtx, entity, 'read')
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Permission denied'
      return reply.status(403).send({ error: message })
    }

    const scope = await resolveLocationScope(me)
    if (scope.mode === 'deny') {
      return reply.status(403).send({ error: 'Region access denied' })
    }

    const params = new URLSearchParams()
    params.set('entity', entity)
    params.set('clientId', clientId)
    params.set('limit', limit)
    if (scope.mode === 'all') {
      params.set('accessAllLocations', 'true')
    } else if (scope.locationId) {
      params.set('regionId', scope.locationId)
    }

    const proxied = await proxyArchive(`/archive/records?${params}`)
    return reply.status(proxied.status).send(proxied.body)
  })

  app.get<{
    Params: { entity: string; id: string }
  }>('/api/v1/archive/records/:entity/:id', async (request, reply) => {
    let me
    try {
      me = await requireAuthenticatedUser({
        authorization: authHeaderFromRequest(request),
        rolePreview: readRolePreviewHeader(
          request.headers as Record<string, unknown>,
        ),
      })
    } catch {
      return reply
        .status(401)
        .send({ error: 'Authorization Bearer token required' })
    }

    const entity = String(request.params.entity || '').trim().toLowerCase()
    const id = String(request.params.id || '').trim()
    if (!entity || !id) {
      return reply.status(400).send({ error: 'entity and id are required' })
    }

    const authCtx = {
      authorization: authHeaderFromRequest(request),
      rolePreview: readRolePreviewHeader(
        request.headers as Record<string, unknown>,
      ),
    }
    try {
      me = await assertEntityPermission(authCtx, entity, 'read')
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Permission denied'
      return reply.status(403).send({ error: message })
    }

    const scope = await resolveLocationScope(me)
    if (scope.mode === 'deny') {
      return reply.status(403).send({ error: 'Region access denied' })
    }

    const params = new URLSearchParams()
    if (scope.mode === 'all') {
      params.set('accessAllLocations', 'true')
    } else if (scope.locationId) {
      params.set('regionId', scope.locationId)
    }

    const qs = params.toString()
    const proxied = await proxyArchive(
      `/archive/records/${encodeURIComponent(entity)}/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`,
    )
    return reply.status(proxied.status).send(proxied.body)
  })
}
