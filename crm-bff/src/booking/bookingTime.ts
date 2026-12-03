import { getOrgSetting } from '../services/orgSettingsService.js'

const CIVIL_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/i

/** Company Information timezone (Setup → General), default UTC. */
export async function resolveOrgTimeZone(): Promise<string> {
  const profile = await getOrgSetting('company_profile')
  if (profile && typeof profile === 'object' && !Array.isArray(profile)) {
    const row = profile as Record<string, unknown>
    const raw =
      (typeof row.timeZone === 'string' && row.timeZone) ||
      (typeof row.timezone === 'string' && row.timezone) ||
      ''
    if (raw.trim()) {
      try {
        Intl.DateTimeFormat('en-US', { timeZone: raw.trim() }).format(new Date())
        return raw.trim()
      } catch {
        // fall through
      }
    }
  }
  return 'UTC'
}

export function zonedWallParts(
  date: Date,
  timeZone: string,
): {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
} {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const mapped: Record<string, string> = {}
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== 'literal') mapped[part.type] = part.value
  }
  return {
    year: Number(mapped.year),
    month: Number(mapped.month),
    day: Number(mapped.day),
    hour: Number(mapped.hour),
    minute: Number(mapped.minute),
    second: Number(mapped.second),
  }
}

export type CivilDateTime = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

/**
 * Extract civil Y-M-D H:M:S from schedule values.
 * `crm_schedule` walls were historically written without TZ and stored as if UTC
 * (`10:30` → `10:30Z`). Always take the clock-face digits (UTC getters / ISO
 * body), never the host-local reinterpretation.
 */
export function extractCivilDateTime(value: unknown): CivilDateTime | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return {
      year: value.getUTCFullYear(),
      month: value.getUTCMonth() + 1,
      day: value.getUTCDate(),
      hour: value.getUTCHours(),
      minute: value.getUTCMinutes(),
      second: value.getUTCSeconds(),
    }
  }

  const raw = String(value ?? '').trim()
  if (!raw) return null
  const match = CIVIL_RE.exec(raw)
  if (!match) return null
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] || '0'),
  }
}

/** Convert org-local wall clock parts to a UTC Date. */
export function wallClockToUtc(parts: CivilDateTime, timeZone: string): Date {
  const { year, month, day, hour, minute, second } = parts
  let utcMs = Date.UTC(year, month - 1, day, hour, minute, second)
  for (let i = 0; i < 3; i += 1) {
    const seen = zonedWallParts(new Date(utcMs), timeZone)
    const asWallUtc = Date.UTC(
      seen.year,
      seen.month - 1,
      seen.day,
      seen.hour,
      seen.minute,
      seen.second,
    )
    const wantedUtc = Date.UTC(year, month - 1, day, hour, minute, second)
    utcMs += wantedUtc - asWallUtc
  }
  return new Date(utcMs)
}

/**
 * Parse a `crm_schedule` instant: timezone-less / UTC-stored walls are treated
 * as clock face in Company Information timezone.
 */
export function parseScheduleInstant(
  value: unknown,
  timeZone: string,
): Date {
  const parts = extractCivilDateTime(value)
  if (!parts) return new Date(String(value ?? ''))
  return wallClockToUtc(parts, timeZone)
}

/** Format wall `YYYY-MM-DDTHH:mm:ss` in org TZ as UTC ISO for writes. */
export function orgWallToUtcIso(
  wallLocal: string,
  timeZone: string,
): string {
  return parseScheduleInstant(wallLocal, timeZone).toISOString()
}

/** Patient-facing appointment label in Company Information timezone. */
export function formatOrgWallLabel(date: Date, timeZone: string): string {
  const p = zonedWallParts(date, timeZone)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(p.day)}.${pad(p.month)}.${p.year} ${pad(p.hour)}:${pad(p.minute)}`
}

/** Default appointment `name` for booking creates (Display Name, not UUID). */
export function bookingAppointmentName(
  patientName: string,
  startsAt: Date,
  timeZone: string,
): string {
  const who = patientName.trim() || 'Patient'
  return `${who} · ${formatOrgWallLabel(startsAt, timeZone)}`
}
