/**
 * ScheduleEngine connector — /api/v1/booking/*
 * Auth: BOOKING_API_KEY → BOOKING_SERVICE_USER_ID (not full admin GraphQL).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import {
  createRecord,
  findManyRecords,
  findOneRecord,
} from '../adapters/recordsAdapter.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import { resolveMeFromBookingApiKey } from '../booking/bookingAuth.js'
import { fkIdFromValue } from '../adapters/records/relations.js'
import { query } from '../db/pool.js'

function authHeader(request: FastifyRequest): string | null {
  return typeof request.headers.authorization === 'string'
    ? request.headers.authorization
    : typeof request.headers['x-booking-key'] === 'string'
      ? `Bearer ${request.headers['x-booking-key']}`
      : null
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function recordName(row: Record<string, unknown>): string {
  const name = row.name ?? row.title ?? row.label
  if (typeof name === 'string' && name.trim()) return name.trim()
  return String(row.id ?? '')
}

/** Simple `{{field}}` display-template render (entity Display Template). */
function applyDisplayTemplate(
  template: string | null | undefined,
  row: Record<string, unknown>,
): string | null {
  if (!template?.trim()) return null
  const rendered = template
    .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, token: string) => {
      const root = String(token).split('.')[0]?.trim()
      if (!root) return ''
      const value = row[root]
      if (value == null) return ''
      if (typeof value === 'object') return ''
      return String(value).trim()
    })
    .replace(/\s+/g, ' ')
    .trim()
  return rendered || null
}

async function entityDisplayTemplate(apiName: string): Promise<string | null> {
  const rows = await query<{ display_template: string | null }>(
    `SELECT display_template FROM public.entities
     WHERE api_name = $1 AND deleted_at IS NULL LIMIT 1`,
    [apiName],
  )
  return rows[0]?.display_template ?? null
}

function catalogLabel(
  row: Record<string, unknown>,
  template: string | null,
): string {
  return applyDisplayTemplate(template, row) || recordName(row)
}

/**
 * Practitioners who can deliver a service:
 * 1) explicit practitioner_service links
 * 2) fallback: practitioners linked to the service's Profile (M2M junction
 *    `practitioner_profile` and/or legacy `practitioner.profile_id`)
 */
async function resolvePractitionerIdsForService(options: {
  serviceId: string
  serviceProfileId: string | null
  me: MeUser
  practitionerId?: string | null
}): Promise<string[]> {
  if (options.practitionerId) return [options.practitionerId]

  const links = await findManyRecords('practitioner_service', {
    filter: { service_id: { _eq: options.serviceId } },
    fields: ['practitioner_id'],
    limit: 2000,
    access: { me: options.me },
  })
  const fromLinks = [
    ...new Set(
      links.nodes
        .map((n) => fkIdFromValue(n.practitioner_id))
        .filter((id): id is string => Boolean(id)),
    ),
  ]
  if (fromLinks.length) return fromLinks

  const profileId = options.serviceProfileId
    ? String(fkIdFromValue(options.serviceProfileId) || options.serviceProfileId).trim()
    : ''
  if (!profileId) return []

  const viaProfile = await query<{ id: string }>(
    `SELECT DISTINCT p.record_id::text AS id
     FROM crm_schema.practitioner p
     WHERE p.is_deleted = false
       AND (
         p.profile_id = $1
         OR EXISTS (
           SELECT 1 FROM crm_schema.practitioner_profile j
           WHERE j.practitioner_id = p.record_id AND j.profile_id = $1
         )
       )`,
    [profileId],
  )
  return viaProfile.map((row) => row.id)
}

function overlaps(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart < bEnd && bStart < aEnd
}

async function requireBookingMe(
  request: FastifyRequest,
  reply: { status: (c: number) => { send: (b: unknown) => unknown } },
): Promise<MeUser | null> {
  const me = await resolveMeFromBookingApiKey(authHeader(request))
  if (!me?.id) {
    reply.status(401).send({ error: 'Booking API key required' })
    return null
  }
  return me
}

export async function registerBookingRestApi(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/booking/locations', async (request, reply) => {
    const me = await requireBookingMe(request, reply)
    if (!me) return
    // Catalog Location is assigned FROM Region (app_regions.location), not the reverse.
    const linked = await query<{
      location_id: string
      region_ids: string[] | null
    }>(
      `SELECT r.location::text AS location_id,
              array_agg(r.id::text ORDER BY r.name) AS region_ids
       FROM public.app_regions r
       WHERE r.location IS NOT NULL
         AND r.is_active = true
       GROUP BY r.location`,
    )
    if (!linked.length) return { items: [] }

    const locationIds = linked.map((row) => row.location_id)
    const regionIdsByLocation = new Map(
      linked.map((row) => [row.location_id, row.region_ids ?? []]),
    )
    const result = await findManyRecords('location', {
      filter: {
        _and: [{ active: { _eq: true } }, { id: { _in: locationIds } }],
      },
      fields: ['id', 'name', 'active'],
      limit: 500,
      access: { me },
    })
    return {
      items: result.nodes.map((n) => {
        const id = String(n.id)
        return {
          id,
          name: recordName(n),
          region_ids: regionIdsByLocation.get(id) ?? [],
          // First linked region (portal / stamp helper); prefer explicit Region→Location.
          region_id: (regionIdsByLocation.get(id) ?? [])[0] ?? null,
        }
      }),
    }
  })

  app.get('/api/v1/booking/profiles', async (request, reply) => {
    const me = await requireBookingMe(request, reply)
    if (!me) return
    // Treat null/missing active as enabled (legacy rows before default stamp).
    const result = await findManyRecords('profile', {
      filter: {
        _or: [{ active: { _eq: true } }, { active: { _null: true } }],
      },
      fields: ['id', 'name', 'active'],
      limit: 500,
      access: { me },
    })
    return {
      items: result.nodes.map((n) => ({
        id: String(n.id),
        name: recordName(n),
      })),
    }
  })

  app.get('/api/v1/booking/services', async (request, reply) => {
    const me = await requireBookingMe(request, reply)
    if (!me) return
    const q = request.query as { profileId?: string; locationId?: string }
    const clauses: Record<string, unknown>[] = [
      { _or: [{ active: { _eq: true } }, { active: { _null: true } }] },
    ]
    if (q.profileId) clauses.push({ profile_id: { _eq: q.profileId } })
    // Location on Service is optional: null = offered at every catalog Location.
    // Strict _eq alone hid First/Second visit (Profile set, Location empty).
    if (q.locationId) {
      clauses.push({
        _or: [
          { location_id: { _eq: q.locationId } },
          { location_id: { _null: true } },
        ],
      })
    }
    const [result, template] = await Promise.all([
      findManyRecords('service', {
        filter: { _and: clauses },
        fields: [
          'id',
          'name',
          'description',
          'profile_id',
          'location_id',
          'duration_minutes',
          'hold_minutes',
          'active',
        ],
        limit: 500,
        access: { me },
      }),
      entityDisplayTemplate('service'),
    ])
    return {
      items: result.nodes.map((n) => ({
        id: String(n.id),
        name: catalogLabel(n, template),
        profile_id: n.profile_id ?? null,
        location_id: n.location_id ?? null,
        duration_minutes: Number(n.duration_minutes ?? 30),
        hold_minutes:
          n.hold_minutes == null ? null : Number(n.hold_minutes),
      })),
    }
  })

  app.get('/api/v1/booking/practitioners', async (request, reply) => {
    const me = await requireBookingMe(request, reply)
    if (!me) return
    const q = request.query as {
      serviceId?: string
      profileId?: string
      locationId?: string
    }

    let practitionerIds: string[] | null = null
    if (q.serviceId) {
      const service = await findOneRecord('service', q.serviceId, null, { me })
      practitionerIds = await resolvePractitionerIdsForService({
        serviceId: q.serviceId,
        serviceProfileId:
          service.profile_id == null ? null : String(service.profile_id),
        me,
      })
    }

    const filter: Record<string, unknown> = {}
    if (practitionerIds) {
      if (!practitionerIds.length) return { items: [] }
      filter.id = { _in: practitionerIds }
    } else if (q.profileId) {
      // profile_id M2O alone misses M2M `practitioner_profile` links — prefer serviceId.
      filter.profile_id = { _eq: q.profileId }
    }

    const [result, template] = await Promise.all([
      findManyRecords('practitioner', {
        filter: Object.keys(filter).length ? filter : null,
        fields: ['id', 'name', 'profile_id', 'specialty'],
        limit: 500,
        access: { me },
      }),
      entityDisplayTemplate('practitioner'),
    ])
    return {
      items: result.nodes.map((n) => ({
        id: String(n.id),
        name: catalogLabel(n, template),
        profile_id: n.profile_id ?? null,
      })),
    }
  })

  app.post('/api/v1/booking/availability', async (request, reply) => {
    const me = await requireBookingMe(request, reply)
    if (!me) return
    const body = asObject(request.body)
    const serviceId = String(body.serviceId || '').trim()
    const rangeStart = new Date(String(body.rangeStart || ''))
    const rangeEnd = new Date(String(body.rangeEnd || ''))
    const practitionerId =
      body.practitionerId == null ? null : String(body.practitionerId).trim()
    if (!serviceId || Number.isNaN(rangeStart.getTime()) || Number.isNaN(rangeEnd.getTime())) {
      return reply.status(400).send({ error: 'serviceId, rangeStart, rangeEnd required' })
    }

    const service = await findOneRecord('service', serviceId, null, { me })
    const durationMinutes = Number(service.duration_minutes ?? 30)
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
      return reply.status(400).send({ error: 'Service duration_minutes invalid' })
    }

    const practitionerIds = await resolvePractitionerIdsForService({
      serviceId,
      serviceProfileId:
        service.profile_id == null ? null : String(service.profile_id),
      me,
      practitionerId,
    })
    if (!practitionerIds.length) {
      return { openWindows: [], busy: [], durationMinutes }
    }

    const slots = await findManyRecords('crm_schedule', {
      filter: {
        _and: [
          { provider: { _in: practitionerIds } },
          { type: { _eq: 'intake' } },
          { date_start: { _lt: rangeEnd.toISOString() } },
          { date_end: { _gt: rangeStart.toISOString() } },
        ],
      },
      fields: ['id', 'provider', 'date_start', 'date_end', 'type'],
      limit: 5000,
      access: { me },
    })

    // Treat every non-canceled appointment as busy (empty/legacy statuses included).
    const appointments = await findManyRecords('appointment', {
      filter: {
        _and: [
          { practitioner_id: { _in: practitionerIds } },
          { starts_at: { _lt: rangeEnd.toISOString() } },
          { ends_at: { _gt: rangeStart.toISOString() } },
          {
            _or: [
              { status: { _null: true } },
              { status: { _nin: ['canceled', 'cancelled'] } },
            ],
          },
        ],
      },
      fields: ['id', 'practitioner_id', 'starts_at', 'ends_at', 'status'],
      limit: 5000,
      access: { me },
    })

    const openWindows = slots.nodes
      .map((n) => {
        const pid = fkIdFromValue(n.provider)
        if (!pid) return null
        return {
          practitionerId: pid,
          start: new Date(String(n.date_start)).toISOString(),
          end: new Date(String(n.date_end)).toISOString(),
        }
      })
      .filter(Boolean)

    const busy = appointments.nodes
      .map((n) => {
        const pid = fkIdFromValue(n.practitioner_id)
        if (!pid) return null
        return {
          practitionerId: pid,
          start: new Date(String(n.starts_at)).toISOString(),
          end: new Date(String(n.ends_at)).toISOString(),
        }
      })
      .filter(Boolean)

    return { openWindows, busy, durationMinutes }
  })

  app.post('/api/v1/booking/appointments', async (request, reply) => {
    const me = await requireBookingMe(request, reply)
    if (!me) return
    const body = asObject(request.body)
    const practitionerId = String(body.practitionerId || '').trim()
    const serviceId = String(body.serviceId || '').trim()
    const startsAt = new Date(String(body.startsAt || ''))
    const endsAt = new Date(String(body.endsAt || ''))
    const idempotencyKey = String(body.idempotencyKey || '').trim()
    const patient = asObject(body.patient)
    const name = String(patient.name || '').trim()
    const phone = String(patient.phone || '').trim()
    const email = String(patient.email || '').trim().toLowerCase()

    if (
      !practitionerId ||
      !serviceId ||
      !idempotencyKey ||
      !name ||
      !phone ||
      !email ||
      Number.isNaN(startsAt.getTime()) ||
      Number.isNaN(endsAt.getTime()) ||
      !(endsAt > startsAt)
    ) {
      return reply.status(400).send({ error: 'Invalid appointment payload' })
    }

    // Idempotent replay
    const existingByKey = await findManyRecords('appointment', {
      filter: { booking_idempotency_key: { _eq: idempotencyKey } },
      fields: ['id', 'patient_id', 'booking_idempotency_key'],
      limit: 1,
      access: { me },
    })
    if (existingByKey.nodes[0]) {
      return {
        appointmentId: String(existingByKey.nodes[0].id),
        patientId: String(existingByKey.nodes[0].patient_id ?? ''),
      }
    }

    // Conflict check against any non-canceled appointment
    const conflicts = await findManyRecords('appointment', {
      filter: {
        _and: [
          { practitioner_id: { _eq: practitionerId } },
          { starts_at: { _lt: endsAt.toISOString() } },
          { ends_at: { _gt: startsAt.toISOString() } },
          {
            _or: [
              { status: { _null: true } },
              { status: { _nin: ['canceled', 'cancelled'] } },
            ],
          },
        ],
      },
      fields: ['id', 'starts_at', 'ends_at'],
      limit: 20,
      access: { me },
    })
    const hit = conflicts.nodes.some((n) =>
      overlaps(
        startsAt,
        endsAt,
        new Date(String(n.starts_at)),
        new Date(String(n.ends_at)),
      ),
    )
    if (hit) {
      return reply.status(409).send({ error: 'Slot no longer available' })
    }

    // Match patient by email then phone
    let patientId: string | null = null
    const byEmail = await findManyRecords('patient', {
      filter: { email: { _eq: email } },
      fields: ['id', 'email', 'phone', 'name'],
      limit: 1,
      access: { me },
    })
    if (byEmail.nodes[0]?.id) {
      patientId = String(byEmail.nodes[0].id)
    } else {
      const byPhone = await findManyRecords('patient', {
        filter: { phone: { _eq: phone } },
        fields: ['id', 'email', 'phone', 'name'],
        limit: 1,
        access: { me },
      })
      if (byPhone.nodes[0]?.id) patientId = String(byPhone.nodes[0].id)
    }
    if (!patientId) {
      const createdPatient = await createRecord(
        'patient',
        { name, phone, email },
        ['id'],
        { access: { me } },
      )
      patientId = String(createdPatient.id)
    }

    try {
      const created = await createRecord(
        'appointment',
        {
          name: `${name} @ ${startsAt.toISOString()}`,
          starts_at: startsAt.toISOString(),
          ends_at: endsAt.toISOString(),
          patient_id: patientId,
          practitioner_id: practitionerId,
          service_id: serviceId,
          status: 'confirmed',
          booking_idempotency_key: idempotencyKey,
          ...(body.locationId
            ? { location_id: String(body.locationId) }
            : {}),
        },
        ['id', 'patient_id'],
        { access: { me } },
      )
      return {
        appointmentId: String(created.id),
        patientId,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/unique|duplicate|idempotency/i.test(message)) {
        const again = await findManyRecords('appointment', {
          filter: { booking_idempotency_key: { _eq: idempotencyKey } },
          fields: ['id', 'patient_id'],
          limit: 1,
          access: { me },
        })
        if (again.nodes[0]) {
          return {
            appointmentId: String(again.nodes[0].id),
            patientId: String(again.nodes[0].patient_id ?? patientId),
          }
        }
      }
      throw error
    }
  })

  app.log.info('Booking connector REST at /api/v1/booking/*')
}
