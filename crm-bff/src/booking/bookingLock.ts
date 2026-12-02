/**
 * In-process per-practitioner mutex for booking creates.
 * Does not hold a Postgres pool client (avoids starvation with withAdvisoryLock).
 * Cross-replica / UI double-book is covered by the appointment exclusion constraint.
 */

const tails = new Map<string, Promise<unknown>>()

export async function withBookingPractitionerLock<T>(
  practitionerId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = `ce:booking:practitioner:${String(practitionerId || '').trim()}`
  if (!String(practitionerId || '').trim()) {
    throw new Error('practitionerId is required for booking lock')
  }

  const previous = tails.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const next = previous.catch(() => undefined).then(() => gate)
  tails.set(key, next)

  await previous.catch(() => undefined)
  try {
    return await fn()
  } finally {
    release()
    if (tails.get(key) === next) tails.delete(key)
  }
}

/** Test helper — clear pending chains. */
export function clearBookingPractitionerLocks(): void {
  tails.clear()
}
