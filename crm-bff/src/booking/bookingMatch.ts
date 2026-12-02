/**
 * Booking create helpers: region-scoped patient match + idempotency payload check.
 */

export function patientMatchRegionSql(regionId: string | null | undefined): {
  sql: string
  params: string[]
} {
  const id = String(regionId || '').trim()
  if (!id) return { sql: '', params: [] }
  // crm_schema.region_id is text (system UUID field).
  return { sql: ' AND region_id = $2', params: [id] }
}

export type IdempotencyAppointmentRow = {
  practitioner_id?: unknown
  service_id?: unknown
  starts_at?: unknown
  ends_at?: unknown
  location_id?: unknown
}

export function idempotencyPayloadMatches(
  existing: IdempotencyAppointmentRow,
  expected: {
    practitionerId: string
    serviceId: string
    startsAt: Date
    endsAt: Date
    locationId: string
  },
): boolean {
  const fk = (value: unknown): string => {
    if (value == null) return ''
    if (typeof value === 'object' && value && 'id' in value) {
      return String((value as { id: unknown }).id ?? '').trim()
    }
    return String(value).trim()
  }
  const sameInstant = (raw: unknown, when: Date): boolean => {
    const t = new Date(String(raw ?? '')).getTime()
    return Number.isFinite(t) && t === when.getTime()
  }
  if (fk(existing.practitioner_id) !== expected.practitionerId) return false
  if (fk(existing.service_id) !== expected.serviceId) return false
  if (!sameInstant(existing.starts_at, expected.startsAt)) return false
  if (!sameInstant(existing.ends_at, expected.endsAt)) return false
  const existingLoc = fk(existing.location_id)
  const wantLoc = String(expected.locationId || '').trim()
  if (wantLoc || existingLoc) {
    if (existingLoc !== wantLoc) return false
  }
  return true
}

export function isAppointmentOverlapConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /appointment_practitioner_no_overlap|no_overlap|exclude|overlap/i.test(
    message,
  )
}
