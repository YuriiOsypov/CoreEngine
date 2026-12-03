/**
 * ScheduleEngine connector — /api/v1/booking/*
 * Auth: BOOKING_API_KEY → BOOKING_SERVICE_USER_ID (not full admin GraphQL).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import {
  createRecord,
  findManyRecords,
  findOneRecord,
  softDeleteRecord,
  updateRecord,
} from '../adapters/recordsAdapter.js'
import {
  bookingAppointmentName,
  parseScheduleInstant,
  resolveOrgTimeZone,
} from '../booking/bookingTime.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import { resolveMeFromBookingApiKey } from '../booking/bookingAuth.js'
import {
  assertAvailabilityRange,
  assertDurationMatches,
  assertNotInPast,
  AVAILABILITY_ROW_LIMIT,
  intervalContained,
  SCHEDULE_WALL_QUERY_PAD_MS,
} from '../booking/bookingGuards.js'
import {
  consumeBookingAuthRateLimit,
  peekBookingAuthRateLimit,
  resetBookingAuthRateLimit,
} from '../booking/bookingAuthRateLimit.js'
import { withBookingPractitionerLock } from '../booking/bookingLock.js'
import {
  idempotencyPayloadMatches,
  isAppointmentOverlapConstraintError,
  normalizePhoneDigits,
  patientMatchRegionSql,
  patientNameMatchesBooking,
  phonesMatchNormalized,
  splitBookingPatientName,
  SQL_NORMALIZE_PHONE,
} from '../booking/bookingMatch.js'
import {
  locationAllowedForRegion,
  resolveRegionContactsByIds,
  resolveRegionContactsByLocationIds,
  resolveRegionIdForLocation,
} from '../booking/bookingRegions.js'
import { fkIdFromValue } from '../adapters/records/relations.js'
import { resolveRegionScope } from '../auth/regionContext.js'
import { query } from '../db/pool.js'

function authHeader(request: FastifyRequest): string | null {
  return typeof request.headers.authorization === 'string'
    ? request.headers.authorization
    : typeof request.headers['x-booking-key'] === 'string'
      ? `Bearer ${request.headers['x-booking-key']}`
      : null
}

function clientIp(request: FastifyRequest): string {
  return typeof request.ip === 'string' && request.ip ? request.ip : 'anon'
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
 * When `practitionerId` is set, returns it only if they are in that set.
 */
async function resolvePractitionerIdsForService(options: {
  serviceId: string
  serviceProfileId: string | null
  me: MeUser
  practitionerId?: string | null
}): Promise<string[]> {
  const requested = String(options.practitionerId || '').trim()

  const links = await findManyRecords('practitioner_service', {
    filter: { service_id: { _eq: options.serviceId } },
    fields: ['practitioner_id'],
    limit: 2000,
    access: { me: options.me },
  })
  let allowed = [
    ...new Set(
      links.nodes
        .map((n) => fkIdFromValue(n.practitioner_id))
        .filter((id): id is string => Boolean(id)),
    ),
  ]

  if (!allowed.length) {
    const profileId = options.serviceProfileId
      ? String(
          fkIdFromValue(options.serviceProfileId) || options.serviceProfileId,
        ).trim()
      : ''
    if (profileId) {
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
      allowed = viaProfile.map((row) => row.id)
    }
  }

  if (requested) {
    return allowed.includes(requested) ? [requested] : []
  }
  return allowed
}

function overlaps(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart < bEnd && bStart < aEnd
}

/**
 * Match patient by email/phone within the stamp region when known.
 * All-regions booking must pass the location→region stamp so region A cannot
 * attach to a region-B patient row.
 */
async function findPatientIdByEmailCi(
  email: string,
  regionId: string | null,
): Promise<string | null> {
  const region = patientMatchRegionSql(regionId)
  const rows = await query<{ id: string }>(
    `SELECT record_id::text AS id
     FROM crm_schema.patient
     WHERE is_deleted = false
       AND lower(trim(email)) = lower(trim($1::text))
       ${region.sql}
     LIMIT 1`,
    [email, ...region.params],
  )
  return rows[0]?.id ?? null
}

/**
 * Phone match uses normalized digits (`+39` / `0039`) and requires a name match
 * so a shared family number does not attach to the wrong patient.
 */
async function findPatientIdByPhoneAndName(
  phone: string,
  fullName: string,
  regionId: string | null,
): Promise<string | null> {
  const phoneNorm = normalizePhoneDigits(phone)
  if (!phoneNorm) return null
  const { first_name, last_name } = splitBookingPatientName(fullName)
  const region = patientMatchRegionSql(regionId, 5)
  const rows = await query<{
    id: string
    phone: string | null
    first_name: string | null
    last_name: string | null
    name: string | null
  }>(
    `SELECT record_id::text AS id,
            phone,
            first_name,
            last_name,
            name
     FROM crm_schema.patient
     WHERE is_deleted = false
       AND phone IS NOT NULL
       AND (
         (${SQL_NORMALIZE_PHONE}) = $1
         OR (
           length($1) >= 8
           AND length(${SQL_NORMALIZE_PHONE}) > length($1)
           AND length(${SQL_NORMALIZE_PHONE}) - length($1) <= 3
           AND right(${SQL_NORMALIZE_PHONE}, length($1)) = $1
         )
         OR (
           length(${SQL_NORMALIZE_PHONE}) >= 8
           AND length($1) > length(${SQL_NORMALIZE_PHONE})
           AND length($1) - length(${SQL_NORMALIZE_PHONE}) <= 3
           AND right($1, length(${SQL_NORMALIZE_PHONE})) = ${SQL_NORMALIZE_PHONE}
         )
       )
       AND (
         (
           lower(trim(coalesce(first_name, ''))) = lower(trim($2))
           AND lower(trim(coalesce(last_name, ''))) = lower(trim($3))
         )
         OR lower(trim(coalesce(name, ''))) = lower(trim($4))
       )
       ${region.sql}
     LIMIT 5`,
    [phoneNorm, first_name, last_name, fullName, ...region.params],
  )
  for (const row of rows) {
    if (
      phonesMatchNormalized(String(row.phone || ''), phone) &&
      patientNameMatchesBooking(row, fullName)
    ) {
      return row.id
    }
  }
  return null
}

async function intakeCoversSlot(options: {
  me: MeUser
  practitionerId: string
  startsAt: Date
  endsAt: Date
  timeZone: string
}): Promise<boolean> {
  // Pad the raw SQL window: stored walls are clock-face UTC, slot times are
  // org-TZ-converted (08:00 wall → 07:00Z in Rome).
  const padStart = new Date(
    options.startsAt.getTime() - SCHEDULE_WALL_QUERY_PAD_MS,
  )
  const padEnd = new Date(options.endsAt.getTime() + SCHEDULE_WALL_QUERY_PAD_MS)
  const slots = await findManyRecords('crm_schedule', {
    filter: {
      _and: [
        { provider: { _eq: options.practitionerId } },
        { type: { _eq: 'intake' } },
        { date_start: { _lt: padEnd.toISOString() } },
        { date_end: { _gt: padStart.toISOString() } },
      ],
    },
    fields: ['id', 'date_start', 'date_end'],
    limit: 50,
    access: { me: options.me },
  })
  return slots.nodes.some((n) =>
    intervalContained(
      parseScheduleInstant(n.date_start, options.timeZone),
      parseScheduleInstant(n.date_end, options.timeZone),
      options.startsAt,
      options.endsAt,
    ),
  )
}

function isBlankNamePart(value: unknown): boolean {
  const text = value == null ? '' : String(value).trim()
  // Treat punctuation-only leftovers (e.g. ".") as blank for hydrate.
  return !text || /^[.,;:\-–—_/\\]+$/.test(text)
}

/**
 * Trusted hub payload wins for Display Template fields.
 * Older rows may have empty / punctuation-only / single-token leftovers
 * (UI showed ". Yuri" when last_name was "." and first_name was "Yuri").
 */
async function hydratePatientNameFields(options: {
  me: MeUser
  patientId: string
  fullName: string
}): Promise<void> {
  const { first_name, last_name } = splitBookingPatientName(options.fullName)
  if (!first_name && !last_name) return
  const existing = await findOneRecord(
    'patient',
    options.patientId,
    ['id', 'first_name', 'last_name'],
    { me: options.me },
  )
  if (!existing) return
  const patch: Record<string, unknown> = {}
  const curFirst = String(existing.first_name ?? '').trim()
  const curLast = String(existing.last_name ?? '').trim()
  if (first_name && (isBlankNamePart(curFirst) || curFirst !== first_name)) {
    patch.first_name = first_name
  }
  if (last_name && (isBlankNamePart(curLast) || curLast !== last_name)) {
    patch.last_name = last_name
  }
  if (Object.keys(patch).length === 0) return
  await updateRecord('patient', options.patientId, patch, ['id'], {
    access: { me: options.me },
  })
}

async function requireBookingMe(
  request: FastifyRequest,
  reply: {
    status: (c: number) => { send: (b: unknown) => unknown }
    header: (name: string, value: unknown) => unknown
  },
): Promise<MeUser | null> {
  const ip = clientIp(request)
  const locked = await peekBookingAuthRateLimit(ip)
  if (!locked.ok) {
    reply.header('retry-after', String(locked.retryAfterSec))
    reply.status(429).send({ error: 'Too many booking auth attempts' })
    return null
  }

  const me = await resolveMeFromBookingApiKey(authHeader(request))
  if (!me?.id) {
    await consumeBookingAuthRateLimit(ip)
    request.log.warn(
      { ip, reason: 'booking_api_key_rejected' },
      'Booking API key rejected',
    )
    reply.status(401).send({ error: 'Booking API key required' })
    return null
  }
  await resetBookingAuthRateLimit(ip)
  return me
}

export async function registerBookingRestApi(app: FastifyInstance): Promise<void> {
  /** Org clock for ScheduleEngine confirm/email labels (matches Company Information). */
  app.get('/api/v1/booking/meta', async (request, reply) => {
    const me = await requireBookingMe(request, reply)
    if (!me) return
    return { timeZone: await resolveOrgTimeZone() }
  })

  app.get('/api/v1/booking/locations', async (request, reply) => {
    const me = await requireBookingMe(request, reply)
    if (!me) return
    const scope = await resolveRegionScope(me)
    if (scope.mode === 'deny') {
      return reply.status(403).send({ error: 'Region scope denied' })
    }
    const q = request.query as { regionId?: string; preferredRegionId?: string }
    const filterRegionId = q.regionId?.trim() || undefined
    // Prefer practitioner / explicit region Contact when several regions share a Location.
    const queryPreferredRegionId = q.preferredRegionId?.trim() || undefined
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
         AND ($1::uuid IS NULL OR r.id = $1::uuid)
       GROUP BY r.location`,
      [
        scope.mode === 'scoped'
          ? scope.regionId
          : filterRegionId || null,
      ],
    )
    if (!linked.length) return { items: [] }

    const locationIds = linked.map((row) => row.location_id)
    const regionIdsByLocation = new Map(
      linked.map((row) => [row.location_id, row.region_ids ?? []]),
    )
    // Prefer scoped → practitioner/query preferred → filter region for Contact.
    const preferredRegionId =
      scope.mode === 'scoped'
        ? scope.regionId
        : queryPreferredRegionId || filterRegionId || null
    const [result, contactsByLocation] = await Promise.all([
      findManyRecords('location', {
        filter: {
          _and: [{ active: { _eq: true } }, { id: { _in: locationIds } }],
        },
        fields: ['id', 'name', 'active'],
        limit: 500,
        access: { me },
      }),
      resolveRegionContactsByLocationIds(locationIds, preferredRegionId),
    ])
    return {
      items: result.nodes.map((n) => {
        const id = String(n.id)
        const regionIds = regionIdsByLocation.get(id) ?? []
        const contact = contactsByLocation.get(id)
        return {
          id,
          name: recordName(n),
          region_ids: regionIds,
          // Prefer the region that supplied Contact; else first linked id.
          region_id: contact?.regionId ?? regionIds[0] ?? null,
          // Region Contact (phone / email / address) for ScheduleEngine confirm + email.
          phone: contact?.phone ?? null,
          email: contact?.email ?? null,
          address: contact?.address ?? null,
          region_name: contact?.regionName ?? null,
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
        fields: ['id', 'name', 'profile_id', 'specialty', 'region_id'],
        limit: 500,
        access: { me },
      }),
      entityDisplayTemplate('practitioner'),
    ])
    const regionIds = result.nodes
      .map((n) => fkIdFromValue(n.region_id))
      .filter((id): id is string => Boolean(id))
    const contactsByRegion = await resolveRegionContactsByIds(regionIds)
    return {
      items: result.nodes.map((n) => {
        const regionId = fkIdFromValue(n.region_id)
        const contact = regionId ? contactsByRegion.get(regionId) : undefined
        return {
          id: String(n.id),
          name: catalogLabel(n, template),
          profile_id: n.profile_id ?? null,
          region_id: regionId ?? null,
          region_name: contact?.regionName ?? null,
          // Region Contact for ScheduleEngine confirm / email (practitioner home region).
          phone: contact?.phone ?? null,
          email: contact?.email ?? null,
          address: contact?.address ?? null,
        }
      }),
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
    if (!serviceId) {
      return reply.status(400).send({ error: 'serviceId, rangeStart, rangeEnd required' })
    }
    try {
      assertAvailabilityRange(rangeStart, rangeEnd)
    } catch (error) {
      return reply.status(400).send({
        error: error instanceof Error ? error.message : 'Invalid range',
      })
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
      return {
        openWindows: [],
        busy: [],
        durationMinutes,
        truncated: false,
        timeZone: await resolveOrgTimeZone(),
      }
    }

    const timeZone = await resolveOrgTimeZone()
    // Widen schedule query: raw walls are clock-face UTC; converted instants shift
    // by org offset. Hold re-check uses a ±1 minute range and must still hit rows.
    const scheduleRangeStart = new Date(
      rangeStart.getTime() - SCHEDULE_WALL_QUERY_PAD_MS,
    )
    const scheduleRangeEnd = new Date(
      rangeEnd.getTime() + SCHEDULE_WALL_QUERY_PAD_MS,
    )
    const slots = await findManyRecords('crm_schedule', {
      filter: {
        _and: [
          { provider: { _in: practitionerIds } },
          { type: { _eq: 'intake' } },
          { date_start: { _lt: scheduleRangeEnd.toISOString() } },
          { date_end: { _gt: scheduleRangeStart.toISOString() } },
        ],
      },
      fields: ['id', 'provider', 'date_start', 'date_end', 'type'],
      limit: AVAILABILITY_ROW_LIMIT,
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
      limit: AVAILABILITY_ROW_LIMIT,
      access: { me },
    })

    const openWindows = slots.nodes
      .map((n) => {
        const pid = fkIdFromValue(n.provider)
        if (!pid) return null
        const start = parseScheduleInstant(n.date_start, timeZone)
        const end = parseScheduleInstant(n.date_end, timeZone)
        // Keep windows that overlap the caller range after TZ conversion.
        if (!(start < rangeEnd && end > rangeStart)) return null
        return {
          practitionerId: pid,
          start: start.toISOString(),
          end: end.toISOString(),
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

    const truncated =
      slots.nodes.length >= AVAILABILITY_ROW_LIMIT ||
      appointments.nodes.length >= AVAILABILITY_ROW_LIMIT

    return { openWindows, busy, durationMinutes, truncated, timeZone }
  })

  app.post('/api/v1/booking/appointments', async (request, reply) => {
    const me = await requireBookingMe(request, reply)
    if (!me) return
    const body = asObject(request.body)
    const practitionerId = String(body.practitionerId || '').trim()
    const serviceId = String(body.serviceId || '').trim()
    const locationId =
      body.locationId == null ? '' : String(body.locationId).trim()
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

    try {
      assertNotInPast(startsAt)
    } catch (error) {
      return reply.status(400).send({
        error: error instanceof Error ? error.message : 'Invalid start',
      })
    }

    const service = await findOneRecord('service', serviceId, null, { me })
    const durationMinutes = Number(service.duration_minutes ?? 30)
    try {
      assertDurationMatches(startsAt, endsAt, durationMinutes)
    } catch (error) {
      return reply.status(400).send({
        error: error instanceof Error ? error.message : 'Invalid duration',
      })
    }

    const allowedPractitioners = await resolvePractitionerIdsForService({
      serviceId,
      serviceProfileId:
        service.profile_id == null ? null : String(service.profile_id),
      me,
      practitionerId,
    })
    if (!allowedPractitioners.length) {
      return reply
        .status(400)
        .send({ error: 'Practitioner does not offer this service' })
    }

    const timeZone = await resolveOrgTimeZone()
    if (
      !(await intakeCoversSlot({
        me,
        practitionerId,
        startsAt,
        endsAt,
        timeZone,
      }))
    ) {
      return reply
        .status(400)
        .send({ error: 'Time is outside an open intake window' })
    }

    const scope = await resolveRegionScope(me)
    let regionStamp: Record<string, string> = {}
    let matchRegionId: string | null = null
    if (scope.mode === 'all') {
      if (!locationId) {
        return reply
          .status(400)
          .send({ error: 'locationId required for all-regions booking user' })
      }
      const regionId = await resolveRegionIdForLocation(locationId)
      if (!regionId) {
        return reply.status(400).send({
          error: 'No active region is linked to this location',
        })
      }
      regionStamp = { region_id: regionId }
      matchRegionId = regionId
    } else if (scope.mode === 'scoped' && scope.regionId) {
      matchRegionId = scope.regionId
      if (locationId) {
        const allowed = await locationAllowedForRegion(
          locationId,
          scope.regionId,
        )
        if (!allowed) {
          return reply.status(400).send({
            error: 'locationId is outside your region',
          })
        }
      }
    } else if (scope.mode === 'deny') {
      return reply.status(403).send({ error: 'Region scope denied' })
    }

    // Idempotent replay (unique index also covers concurrent same-key creates)
    const appointmentName = bookingAppointmentName(name, startsAt, timeZone)
    const existingByKey = await findManyRecords('appointment', {
      filter: { booking_idempotency_key: { _eq: idempotencyKey } },
      fields: [
        'id',
        'name',
        'patient_id',
        'booking_idempotency_key',
        'practitioner_id',
        'service_id',
        'starts_at',
        'ends_at',
        'location_id',
      ],
      limit: 1,
      access: { me },
    })
    if (existingByKey.nodes[0]) {
      const row = existingByKey.nodes[0]
      if (
        !idempotencyPayloadMatches(row, {
          practitionerId,
          serviceId,
          startsAt,
          endsAt,
          locationId,
        })
      ) {
        return reply.status(409).send({
          error:
            'Idempotency key already used with a different booking payload',
        })
      }
      return {
        appointmentId: String(row.id),
        patientId: String(row.patient_id ?? ''),
        appointmentName:
          String(row.name || '').trim() || appointmentName,
      }
    }

    // Look up patient before the practitioner lock so a later overlap 409 does
    // not leave a brand-new patient behind when contact already matched.
    let patientId: string | null = await findPatientIdByEmailCi(
      email,
      matchRegionId,
    )
    if (!patientId) {
      patientId = await findPatientIdByPhoneAndName(
        phone,
        name,
        matchRegionId,
      )
    }
    let createdNewPatient = false
    if (patientId) {
      await hydratePatientNameFields({ me, patientId, fullName: name })
    }

    // In-process per-practitioner lock (no reserved pool client). Overlap across
    // replicas / UI is enforced by appointment_practitioner_no_overlap.
    return withBookingPractitionerLock(practitionerId, async () => {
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

      if (!patientId) {
        const { first_name, last_name } = splitBookingPatientName(name)
        const createdPatient = await createRecord(
          'patient',
          { name, first_name, last_name, phone, email, ...regionStamp },
          ['id'],
          { access: { me } },
        )
        patientId = String(createdPatient.id)
        createdNewPatient = true
      }

      try {
        const created = await createRecord(
          'appointment',
          {
            name: appointmentName,
            starts_at: startsAt.toISOString(),
            ends_at: endsAt.toISOString(),
            patient_id: patientId,
            practitioner_id: practitionerId,
            service_id: serviceId,
            status: 'confirmed',
            booking_idempotency_key: idempotencyKey,
            ...(locationId ? { location_id: locationId } : {}),
            ...regionStamp,
          },
          ['id', 'patient_id', 'name'],
          { access: { me } },
        )
        return {
          appointmentId: String(created.id),
          patientId,
          appointmentName:
            String(created.name || '').trim() || appointmentName,
        }
      } catch (error) {
        if (isAppointmentOverlapConstraintError(error)) {
          if (createdNewPatient && patientId) {
            try {
              await softDeleteRecord('patient', patientId, new Set(), {
                access: { me },
              })
            } catch (cleanupErr) {
              request.log.warn(
                {
                  patientId,
                  err:
                    cleanupErr instanceof Error
                      ? cleanupErr.message
                      : String(cleanupErr),
                },
                'Booking overlap: failed to archive orphan patient',
              )
            }
          }
          return reply.status(409).send({ error: 'Slot no longer available' })
        }
        const message =
          error instanceof Error ? error.message : String(error)
        if (/unique|duplicate|idempotency/i.test(message)) {
          const again = await findManyRecords('appointment', {
            filter: { booking_idempotency_key: { _eq: idempotencyKey } },
            fields: [
              'id',
              'name',
              'patient_id',
              'practitioner_id',
              'service_id',
              'starts_at',
              'ends_at',
              'location_id',
            ],
            limit: 1,
            access: { me },
          })
          if (again.nodes[0]) {
            const row = again.nodes[0]
            if (
              !idempotencyPayloadMatches(row, {
                practitionerId,
                serviceId,
                startsAt,
                endsAt,
                locationId,
              })
            ) {
              return reply.status(409).send({
                error:
                  'Idempotency key already used with a different booking payload',
              })
            }
            return {
              appointmentId: String(row.id),
              patientId: String(row.patient_id ?? patientId),
              appointmentName:
                String(row.name || '').trim() || appointmentName,
            }
          }
        }
        throw error
      }
    })
  })

  app.log.info('Booking connector REST at /api/v1/booking/*')
}
