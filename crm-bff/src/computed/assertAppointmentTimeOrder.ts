/**
 * Appointment starts_at / ends_at must form a non-empty forward range.
 * Protects UI creates from raw Postgres tstzrange / CHECK errors.
 */

export const APPOINTMENT_ENDS_AFTER_STARTS_CONSTRAINT =
  'appointment_ends_after_starts'

export function assertAppointmentTimeOrder(
  entityApiName: string,
  data: Record<string, unknown>,
): void {
  if (String(entityApiName || '').trim().toLowerCase() !== 'appointment') {
    return
  }
  if (!('starts_at' in data) && !('ends_at' in data)) return
  const startRaw = data.starts_at
  const endRaw = data.ends_at
  if (startRaw == null || endRaw == null) return
  const startMs = new Date(String(startRaw)).getTime()
  const endMs = new Date(String(endRaw)).getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    throw new Error('Appointment start and end must be valid datetimes')
  }
  if (endMs <= startMs) {
    throw new Error('Appointment end must be after start')
  }
}

/** Map CHECK / range data errors to a friendly message (never echo PG detail). */
export function formatAppointmentTimeOrderError(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null
  const pg = err as { code?: string; constraint?: string; message?: string }
  const constraint = String(pg.constraint || '')
  const message = String(pg.message || '')
  if (
    pg.code === '23514' &&
    constraint.toLowerCase().includes(APPOINTMENT_ENDS_AFTER_STARTS_CONSTRAINT)
  ) {
    return 'Appointment end must be after start'
  }
  if (
    (pg.code === '22000' || /data exception/i.test(message)) &&
    /range lower bound/i.test(message)
  ) {
    return 'Appointment end must be after start'
  }
  if (message.toLowerCase().includes(APPOINTMENT_ENDS_AFTER_STARTS_CONSTRAINT)) {
    return 'Appointment end must be after start'
  }
  return null
}
