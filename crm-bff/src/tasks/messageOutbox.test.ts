import { describe, expect, it } from 'vitest'
import {
  buildMessageOutboxSql,
  DEFAULT_MESSAGE_MAX_ATTEMPTS,
  DEFAULT_MESSAGE_STALE_MINUTES,
  MESSAGE_STATUS_MANUAL_REVIEW,
  messageIdempotencyKey,
  readAttempts,
  resolveMessageOutboxPolicy,
  resolveMessageProviderIdempotencyKey,
} from './messageOutbox.js'

describe('resolveMessageOutboxPolicy', () => {
  const now = new Date('2026-01-01T00:15:00.000Z')

  it('defaults to 15 minutes and 5 attempts', () => {
    const policy = resolveMessageOutboxPolicy({}, now)
    expect(policy.staleMinutes).toBe(DEFAULT_MESSAGE_STALE_MINUTES)
    expect(policy.maxAttempts).toBe(DEFAULT_MESSAGE_MAX_ATTEMPTS)
    expect(policy.nowIso).toBe('2026-01-01T00:15:00.000Z')
    expect(policy.staleBeforeIso).toBe('2026-01-01T00:00:00.000Z')
  })

  it('clamps invalid knobs back to the defaults', () => {
    const policy = resolveMessageOutboxPolicy(
      { staleMinutes: 0, maxAttempts: -2 },
      now,
    )
    expect(policy.staleMinutes).toBe(DEFAULT_MESSAGE_STALE_MINUTES)
    expect(policy.maxAttempts).toBe(DEFAULT_MESSAGE_MAX_ATTEMPTS)
  })

  it('caps a stale window that is longer than a day', () => {
    const policy = resolveMessageOutboxPolicy({ staleMinutes: 5000, maxAttempts: 500 }, now)
    expect(policy.staleMinutes).toBe(24 * 60)
    expect(policy.maxAttempts).toBe(100)
  })

  it('accepts an override inside the allowed range', () => {
    const policy = resolveMessageOutboxPolicy(
      { staleMinutes: 30, maxAttempts: 3 },
      now,
    )
    expect(policy).toMatchObject({ staleMinutes: 30, maxAttempts: 3 })
    expect(policy.staleBeforeIso).toBe('2025-12-31T23:45:00.000Z')
  })
})

describe('readAttempts', () => {
  it('reads numeric and numeric-string counts', () => {
    expect(readAttempts(2)).toBe(2)
    expect(readAttempts('4')).toBe(4)
    expect(readAttempts(null)).toBe(0)
    expect(readAttempts('nope')).toBe(0)
  })
})

describe('resolveMessageProviderIdempotencyKey', () => {
  it('prefers the persisted provider key', () => {
    expect(
      resolveMessageProviderIdempotencyKey('m1', {
        provider_idempotency_key: 'ce-message-m1-uuid',
      }),
    ).toBe('ce-message-m1-uuid')
  })

  it('falls back to the stable per-message key', () => {
    expect(resolveMessageProviderIdempotencyKey('m1', {})).toBe(messageIdempotencyKey('m1'))
    expect(resolveMessageProviderIdempotencyKey('m1')).toBe('ce-message-m1')
  })
})

describe('buildMessageOutboxSql', () => {
  it('claims due queued only, mints a provider key, and expires leases to manual_review', () => {
    const sql = buildMessageOutboxSql({
      storage: 'jsonb',
      relationSql: 'public.business_records',
      promoted: [],
      hasDeleted: false,
    })
    expect(sql.claimSql).toContain('FOR UPDATE SKIP LOCKED')
    expect(sql.claimSql).toContain("= 'queued'")
    expect(sql.claimSql).not.toContain("status} = 'sending'")
    expect(sql.claimSql).toContain("data->>'attempts'")
    expect(sql.claimSql).toContain("data->>'sending_since'")
    expect(sql.claimSql).toContain("'{delivery_status}'")
    expect(sql.claimSql).toContain("'{attempts}'")
    expect(sql.claimSql).toContain("'{sending_since}'")
    expect(sql.claimSql).toContain("'{provider_idempotency_key}'")
    expect(sql.claimSql).toContain('gen_random_uuid()')
    expect(sql.claimSql).toContain('claimed AS')
    expect(sql.claimSql).not.toContain('"attempts"')
    expect(sql.claimSql).toContain('d.entity_api_name = $1')
    expect(sql.claimSql).toContain('m.entity_api_name = $1')
    expect(sql.claimSql).toContain('LIMIT $5')
    // No auto-reclaim of sending
    expect(sql.claimSql).not.toMatch(/OR \(\s*[\s\S]*?= 'sending'/)

    expect(sql.expireLeaseSql).toContain(`'${MESSAGE_STATUS_MANUAL_REVIEW}'::text`)
    expect(sql.expireLeaseSql).toContain("= 'sending'")
    expect(sql.expireLeaseSql).not.toContain('maxAttempts')
    expect(sql.expireLeaseSql).not.toContain("= 'queued'")
    expect(sql.expireLeaseSql).not.toContain("'failed'")

    expect(sql.releaseSql).toContain("'queued'")
    expect(sql.releaseSql).toContain("'failed'")
    expect(sql.releaseSql).toContain("IN ('sending', 'failed')")
    expect(sql.releaseSql).not.toContain("'sent'")
    expect(sql.releaseSql).toContain('m.record_id = $2')
  })

  it('writes promoted columns as well as the jsonb mirror', () => {
    const sql = buildMessageOutboxSql({
      storage: 'typed',
      relationSql: '"crm_schema"."message"',
      promoted: [
        'delivery_status',
        'sending_since',
        'attempts',
        'is_draft',
        'scheduled_send_at',
        'provider_idempotency_key',
      ],
      hasDeleted: true,
    })
    expect(sql.claimSql).toContain('"attempts" =')
    expect(sql.claimSql).toContain('"sending_since" = $1::timestamptz')
    expect(sql.claimSql).toContain(`"delivery_status" = 'sending'`)
    expect(sql.claimSql).toContain('"provider_idempotency_key" =')
    expect(sql.claimSql).toContain('is_deleted')
    expect(sql.claimSql).toContain('LIMIT $4')
    expect(sql.claimSql).not.toContain('entity_api_name')
    expect(sql.expireLeaseSql).toContain('"delivery_status" =')
    expect(sql.expireLeaseSql).toContain(MESSAGE_STATUS_MANUAL_REVIEW)
    expect(sql.releaseSql).toContain('m.record_id = $1')
  })
})
