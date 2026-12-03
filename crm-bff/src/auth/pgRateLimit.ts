/**
 * Postgres fixed-window rate limiter (shared across BFF replicas).
 * Companion to in-process `rateLimit.ts` for multi-instance auth guards.
 */
import { query } from '../db/pool.js'

export type RateLimitResult =
  | { ok: true }
  | { ok: false; retryAfterSec: number }

function retryAfterSec(resetAt: Date | string, nowMs: number = Date.now()): number {
  const resetMs =
    resetAt instanceof Date ? resetAt.getTime() : new Date(resetAt).getTime()
  return Math.max(1, Math.ceil((resetMs - nowMs) / 1000))
}

/** Read-only: is `key` currently over `limit`? Does not consume. */
export async function pgRateLimitPeek(
  key: string,
  limit: number,
): Promise<RateLimitResult> {
  const rows = await query<{ fail_count: number; reset_at: Date | string }>(
    `SELECT fail_count, reset_at
     FROM public.app_rate_limit_buckets
     WHERE bucket_key = $1
     LIMIT 1`,
    [key],
  )
  const row = rows[0]
  if (!row) return { ok: true }
  const resetAt = row.reset_at
  const resetMs =
    resetAt instanceof Date ? resetAt.getTime() : new Date(resetAt).getTime()
  if (!Number.isFinite(resetMs) || resetMs <= Date.now()) return { ok: true }
  if (row.fail_count < limit) return { ok: true }
  return { ok: false, retryAfterSec: retryAfterSec(resetAt) }
}

/** Increment failure count for `key` inside a fixed window. */
export async function pgRateLimitConsume(
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const window = Math.max(1, Math.floor(windowMs))
  const rows = await query<{ fail_count: number; reset_at: Date | string }>(
    `INSERT INTO public.app_rate_limit_buckets (bucket_key, fail_count, reset_at)
     VALUES ($1, 1, now() + ($2::bigint * interval '1 millisecond'))
     ON CONFLICT (bucket_key) DO UPDATE
     SET
       fail_count = CASE
         WHEN public.app_rate_limit_buckets.reset_at <= now() THEN 1
         ELSE public.app_rate_limit_buckets.fail_count + 1
       END,
       reset_at = CASE
         WHEN public.app_rate_limit_buckets.reset_at <= now()
           THEN now() + ($2::bigint * interval '1 millisecond')
         ELSE public.app_rate_limit_buckets.reset_at
       END,
       updated_at = now()
     RETURNING fail_count, reset_at`,
    [key, window],
  )
  const row = rows[0]
  if (!row) return { ok: true }
  if (row.fail_count <= limit) return { ok: true }
  return { ok: false, retryAfterSec: retryAfterSec(row.reset_at) }
}

export async function pgRateLimitReset(key: string): Promise<void> {
  await query(
    `DELETE FROM public.app_rate_limit_buckets WHERE bucket_key = $1`,
    [key],
  )
}

/** Drop expired buckets (lazy GC). Safe to call opportunistically. */
export async function pgRateLimitPruneExpired(): Promise<number> {
  const rows = await query<{ n: string }>(
    `WITH deleted AS (
       DELETE FROM public.app_rate_limit_buckets
       WHERE reset_at < now() - interval '1 hour'
       RETURNING 1
     )
     SELECT count(*)::text AS n FROM deleted`,
  )
  return Number(rows[0]?.n || 0)
}
