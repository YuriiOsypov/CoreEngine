/**
 * Booking create helpers: region-scoped patient match + idempotency payload check.
 */

export function patientMatchLocationSql(
  locationId: string | null | undefined,
  paramIndex = 2,
): {
  sql: string
  params: string[]
} {
  const id = String(locationId || '').trim()
  if (!id) return { sql: '', params: [] }
  return { sql: ` AND location_id = $${paramIndex}`, params: [id] }
}

/** @deprecated Use patientMatchLocationSql (partition stamp). */
export const patientMatchRegionSql = patientMatchLocationSql

/** Digits only; strip a leading international `00` prefix (`0039…` → `39…`). */
export function normalizePhoneDigits(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '')
  if (digits.startsWith('00')) return digits.slice(2)
  return digits
}

/**
 * Exact digit match after normalize, or country-code prefix (±1–3 digits) when
 * the national number is at least 8 digits (`+39…` vs local / `0039…`).
 */
export function phonesMatchNormalized(a: string, b: string): boolean {
  const na = normalizePhoneDigits(a)
  const nb = normalizePhoneDigits(b)
  if (!na || !nb) return false
  if (na === nb) return true
  const [longer, shorter] = na.length >= nb.length ? [na, nb] : [nb, na]
  return (
    shorter.length >= 8 &&
    longer.length - shorter.length <= 3 &&
    longer.endsWith(shorter)
  )
}

/** Split hub full name into patient first/last (Display Template fields). */
export function splitBookingPatientName(fullName: string): {
  first_name: string
  last_name: string
} {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) {
    return { first_name: fullName, last_name: fullName }
  }
  if (parts.length === 1) {
    return { first_name: parts[0]!, last_name: parts[0]! }
  }
  return {
    first_name: parts.slice(0, -1).join(' '),
    last_name: parts[parts.length - 1]!,
  }
}

/** Phone-only match must also agree on first+last or the stored display name. */
export function patientNameMatchesBooking(
  row: {
    first_name?: unknown
    last_name?: unknown
    name?: unknown
  },
  fullName: string,
): boolean {
  const want = splitBookingPatientName(fullName)
  const wantFirst = want.first_name.trim().toLowerCase()
  const wantLast = want.last_name.trim().toLowerCase()
  const wantFull = String(fullName || '').trim().toLowerCase()
  const rowFirst = String(row.first_name ?? '').trim().toLowerCase()
  const rowLast = String(row.last_name ?? '').trim().toLowerCase()
  const rowName = String(row.name ?? '').trim().toLowerCase()
  if (wantFirst && wantLast && rowFirst && rowLast) {
    if (rowFirst === wantFirst && rowLast === wantLast) return true
  }
  if (wantFull && rowName && rowName === wantFull) return true
  return false
}

/** SQL expression: normalize stored phone the same way as normalizePhoneDigits. */
export const SQL_NORMALIZE_PHONE = `CASE
  WHEN regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') LIKE '00%'
  THEN substr(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 3)
  ELSE regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')
END`

export type IdempotencyAppointmentRow = {
  practitioner_id?: unknown
  service_id?: unknown
  starts_at?: unknown
  ends_at?: unknown
  /** Catalog region FK on appointment. */
  region_id?: unknown
}

export function idempotencyPayloadMatches(
  existing: IdempotencyAppointmentRow,
  expected: {
    practitionerId: string
    serviceId: string
    startsAt: Date
    endsAt: Date
    regionId: string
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
  const existingRegion = fk(existing.region_id)
  const wantRegion = String(expected.regionId || '').trim()
  if (wantRegion || existingRegion) {
    if (existingRegion !== wantRegion) return false
  }
  return true
}

export function isAppointmentOverlapConstraintError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const constraint = String(
      (error as { constraint?: unknown }).constraint || '',
    )
    if (/appointment_practitioner_no_overlap/i.test(constraint)) return true
  }
  const message = error instanceof Error ? error.message : String(error)
  // Constraint name only — do not match bare "exclude" / "overlap".
  return /appointment_practitioner_no_overlap/i.test(message)
}
