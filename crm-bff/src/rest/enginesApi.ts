/**
 * Admin Engines catalog — Setup → Engines.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { requireAdminAccess } from '../auth/accessGuards.js'
import { readRolePreviewHeader } from '../auth/rolePreview.js'
import { buildEnginesStatus } from '../engines/enginesStatus.js'

function authFromRequest(request: FastifyRequest) {
  return {
    authorization:
      typeof request.headers.authorization === 'string'
        ? request.headers.authorization
        : null,
    rolePreview: readRolePreviewHeader(
      request.headers as Record<string, unknown>,
    ),
  }
}

function sendError(reply: FastifyReply, error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  if (/Admin access required/i.test(message)) {
    return reply.status(403).send({ error: message })
  }
  if (/Authentication required|Password change/i.test(message)) {
    return reply.status(401).send({ error: message })
  }
  return reply.status(500).send({ error: message || 'Internal error' })
}

export async function registerEnginesApi(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/engines', async (request, reply) => {
    try {
      await requireAdminAccess(authFromRequest(request))
      return reply.send(await buildEnginesStatus())
    } catch (error) {
      return sendError(reply, error)
    }
  })
}
