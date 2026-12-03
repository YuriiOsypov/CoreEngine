import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db/pool.js', () => ({
  query: vi.fn(),
}))

import { query } from '../db/pool.js'
import {
  pgRateLimitConsume,
  pgRateLimitPeek,
  pgRateLimitReset,
} from './pgRateLimit.js'

const queryMock = vi.mocked(query)

describe('pgRateLimit', () => {
  beforeEach(() => {
    queryMock.mockReset()
  })

  it('peek allows missing or expired buckets', async () => {
    queryMock.mockResolvedValueOnce([])
    await expect(pgRateLimitPeek('booking-auth:1.1.1.1', 30)).resolves.toEqual({
      ok: true,
    })

    queryMock.mockResolvedValueOnce([
      { fail_count: 99, reset_at: new Date(Date.now() - 1000) },
    ])
    await expect(pgRateLimitPeek('booking-auth:1.1.1.1', 30)).resolves.toEqual({
      ok: true,
    })
  })

  it('peek locks when fail_count >= limit inside the window', async () => {
    const resetAt = new Date(Date.now() + 60_000)
    queryMock.mockResolvedValueOnce([{ fail_count: 30, reset_at: resetAt }])
    const result = await pgRateLimitPeek('booking-auth:1.1.1.1', 30)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.retryAfterSec).toBeGreaterThanOrEqual(1)
  })

  it('consume returns locked once count exceeds limit', async () => {
    const resetAt = new Date(Date.now() + 60_000)
    queryMock.mockResolvedValueOnce([{ fail_count: 31, reset_at: resetAt }])
    const result = await pgRateLimitConsume('k', 30, 15 * 60_000)
    expect(result.ok).toBe(false)
    expect(String(queryMock.mock.calls[0]?.[0])).toMatch(/INSERT INTO public\.app_rate_limit_buckets/)
  })

  it('reset deletes the bucket row', async () => {
    queryMock.mockResolvedValueOnce([])
    await pgRateLimitReset('booking-auth:9.9.9.9')
    expect(queryMock.mock.calls[0]?.[1]).toEqual(['booking-auth:9.9.9.9'])
  })
})
