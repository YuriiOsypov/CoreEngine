import { pool } from './pool.js'

export type AdvisoryLockOptions = {
  /**
   * `try` (default): non-blocking; returns acquired:false if held.
   * `block`: wait up to lockTimeoutMs (via SET LOCAL lock_timeout).
   */
  mode?: 'try' | 'block'
  /** Used when mode=block. Default 5000ms. */
  lockTimeoutMs?: number
}

/**
 * Session-scoped Postgres advisory lock on a dedicated client.
 * Must unlock on the same connection (pool-safe).
 * Prefer in-process locks for long work that opens more pool queries
 * (see bookingLock) — holding this client while calling `query()` can starve the pool.
 */
export async function withAdvisoryLock<T>(
  lockKey: string,
  fn: () => Promise<T>,
  options?: AdvisoryLockOptions,
): Promise<{ acquired: false } | { acquired: true; value: T }> {
  const key = String(lockKey || '').trim()
  if (!key) throw new Error('advisory lock key is required')
  const mode = options?.mode === 'block' ? 'block' : 'try'
  const timeoutMs = Math.max(
    100,
    Math.min(60_000, Number(options?.lockTimeoutMs ?? 5000) || 5000),
  )

  const client = await pool.connect()
  try {
    if (mode === 'block') {
      // Session-scoped on this client only (SET LOCAL needs a transaction).
      // audit-ignore: SQL-DYNAMIC timeoutMs is clamped to 100..60000 ms integer, never user SQL
      await client.query(`SET lock_timeout = '${timeoutMs}ms'`)
      try {
        try {
          await client.query(
            `SELECT pg_advisory_lock(hashtextextended($1, 0))`,
            [key],
          )
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error)
          if (
            /lock_timeout|canceling statement due to lock timeout/i.test(
              message,
            )
          ) {
            return { acquired: false }
          }
          throw error
        }
      } finally {
        try {
          await client.query('RESET lock_timeout')
        } catch {
          /* ignore */
        }
      }
    } else {
      const tried = await client.query<{ ok: boolean }>(
        `SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok`,
        [key],
      )
      if (!tried.rows[0]?.ok) {
        return { acquired: false }
      }
    }
    try {
      const value = await fn()
      return { acquired: true, value }
    } finally {
      try {
        await client.query(
          `SELECT pg_advisory_unlock(hashtextextended($1, 0))`,
          [key],
        )
      } catch (error) {
        console.warn('[advisoryLock] unlock failed', error)
      }
    }
  } finally {
    client.release()
  }
}

/** Stable lock namespace for scheduled tasks. */
export function scheduledTaskLockKey(taskId: string): string {
  return `ce:scheduled_task:${String(taskId).trim()}`
}
