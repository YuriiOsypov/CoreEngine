/**
 * Message outbox claim policy and SQL.
 * Pure module: no database import, so tests can load it without a pool.
 *
 * A claim takes a due queued row → delivery_status=sending, sending_since=now
 * (lease), attempts=attempts+1, and a stable provider_idempotency_key (minted
 * once if empty). Stale sending rows are NOT reclaimed — past the lease they
 * move to manual_review for a human to decide. A caught failure returns the
 * row to queued and keeps sending_since as backoff so a persistent error does
 * not retry every tick.
 */

export const DEFAULT_MESSAGE_STALE_MINUTES = 15
export const DEFAULT_MESSAGE_MAX_ATTEMPTS = 5
export const MESSAGE_STATUS_MANUAL_REVIEW = 'manual_review'

export type MessageOutboxPolicy = {
  nowIso: string
  staleMinutes: number
  maxAttempts: number
  staleBeforeIso: string
}

export type MessageOutboxSqlInput = {
  storage: 'typed' | 'jsonb'
  relationSql: string
  promoted: ReadonlySet<string> | readonly string[]
  hasDeleted: boolean
}

export type MessageOutboxSql = {
  claimSql: string
  /** Past-lease sending → manual_review (never auto-resend). */
  expireLeaseSql: string
  releaseSql: string
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n < min) return fallback
  return Math.min(max, Math.floor(n))
}

export function resolveMessageOutboxPolicy(
  params: Record<string, unknown>,
  now = new Date(),
): MessageOutboxPolicy {
  const staleMinutes = clampInt(
    params.staleMinutes,
    DEFAULT_MESSAGE_STALE_MINUTES,
    1,
    24 * 60,
  )
  const maxAttempts = clampInt(params.maxAttempts, DEFAULT_MESSAGE_MAX_ATTEMPTS, 1, 100)
  const nowIso = now.toISOString()
  const staleBeforeIso = new Date(now.getTime() - staleMinutes * 60_000).toISOString()
  return { nowIso, staleMinutes, maxAttempts, staleBeforeIso }
}

export function readAttempts(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.floor(n)
}

export function messageIdempotencyKey(messageId: string): string {
  return `ce-message-${String(messageId).trim()}`
}

/** Prefer the persisted provider key; fall back to the stable per-message key. */
export function resolveMessageProviderIdempotencyKey(
  messageId: string,
  record?: Record<string, unknown> | null,
): string {
  const fromRecord = record?.provider_idempotency_key
  if (typeof fromRecord === 'string' && fromRecord.trim()) return fromRecord.trim()
  return messageIdempotencyKey(messageId)
}

function asPromoted(promoted: ReadonlySet<string> | readonly string[]): Set<string> {
  return promoted instanceof Set ? promoted : new Set(promoted)
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`
}

function statusExpr(alias: string, promoted: Set<string>): string {
  if (promoted.has('delivery_status')) {
    return `COALESCE(${alias}.${quoteIdent('delivery_status')}, '')`
  }
  return `COALESCE(${alias}.data->>'delivery_status', '')`
}

function attemptsExpr(alias: string, promoted: Set<string>): string {
  const fromJson = `NULLIF(${alias}.data->>'attempts', '')::bigint`
  if (promoted.has('attempts')) {
    return `COALESCE(${alias}.${quoteIdent('attempts')}, ${fromJson}, 0)`
  }
  return `COALESCE(${fromJson}, 0)`
}

function sendingSinceExpr(alias: string, promoted: Set<string>): string {
  const fromJson = `NULLIF(${alias}.data->>'sending_since', '')::timestamptz`
  if (promoted.has('sending_since')) {
    return `COALESCE(${alias}.${quoteIdent('sending_since')}, ${fromJson})`
  }
  return fromJson
}

function providerKeyExpr(alias: string, promoted: Set<string>): string {
  const fromJson = `NULLIF(${alias}.data->>'provider_idempotency_key', '')`
  if (promoted.has('provider_idempotency_key')) {
    return `NULLIF(COALESCE(${alias}.${quoteIdent('provider_idempotency_key')}, ${fromJson}), '')`
  }
  return fromJson
}

function draftOkExpr(alias: string, promoted: Set<string>): string {
  const raw = promoted.has('is_draft')
    ? `COALESCE((${alias}.${quoteIdent('is_draft')})::text, 'false')`
    : `COALESCE(${alias}.data->>'is_draft', 'false')`
  return `${raw} NOT IN ('true', '1', 't')`
}

function scheduledExpr(alias: string, promoted: Set<string>): string {
  if (promoted.has('scheduled_send_at')) {
    return `${alias}.${quoteIdent('scheduled_send_at')}`
  }
  return `NULLIF(${alias}.data->>'scheduled_send_at', '')`
}

function deletedSql(hasDeleted: boolean): string {
  return hasDeleted ? `AND COALESCE(is_deleted, false) = false` : ''
}

/** Mirror outbox keys into data jsonb and into promoted columns when present. */
function assignStatus(alias: string, promoted: Set<string>, statusSql: string): string {
  const parts = [
    `data = jsonb_set(COALESCE(${alias}.data, '{}'::jsonb), '{delivery_status}', to_jsonb(${statusSql}), true)`,
  ]
  if (promoted.has('delivery_status')) {
    parts.push(`${quoteIdent('delivery_status')} = ${statusSql}`)
  }
  parts.push('updated_at = now()')
  return parts.join(',\n         ')
}

/**
 * Mint once per send intent: reuse an existing provider key so a later manual
 * retry can still dedupe at the channel; otherwise ce-message-{id}-{uuid}.
 * Evaluated in a claim CTE so jsonb + promoted columns share one UUID.
 */
function mintProviderKeySql(alias: string, promoted: Set<string>): string {
  const existing = providerKeyExpr(alias, promoted)
  return `COALESCE(
           ${existing},
           'ce-message-' || ${alias}.record_id::text || '-' || gen_random_uuid()::text
         )`
}

function assignClaimFromCte(
  alias: string,
  cteAlias: string,
  promoted: Set<string>,
  nowParam: string,
): string {
  const nextAttempts = `${cteAlias}.next_attempts`
  const providerKey = `${cteAlias}.provider_key`
  const dataExpr = `jsonb_set(
           jsonb_set(
             jsonb_set(
               jsonb_set(COALESCE(${alias}.data, '{}'::jsonb), '{delivery_status}', '"sending"'::jsonb, true),
               '{sending_since}', to_jsonb(${nowParam}::text), true
             ),
             '{attempts}', to_jsonb(${nextAttempts}), true
           ),
           '{provider_idempotency_key}', to_jsonb(${providerKey}), true
         )`
  const parts = [`data = ${dataExpr}`]
  if (promoted.has('delivery_status')) {
    parts.push(`${quoteIdent('delivery_status')} = 'sending'`)
  }
  if (promoted.has('sending_since')) {
    parts.push(`${quoteIdent('sending_since')} = ${nowParam}::timestamptz`)
  }
  if (promoted.has('attempts')) {
    parts.push(`${quoteIdent('attempts')} = ${nextAttempts}`)
  }
  if (promoted.has('provider_idempotency_key')) {
    parts.push(`${quoteIdent('provider_idempotency_key')} = ${providerKey}`)
  }
  parts.push('updated_at = now()')
  return parts.join(',\n         ')
}

/** Due queued only — never auto-reclaim sending (lease expiry → manual_review). */
function dueQueued(
  alias: string,
  promoted: Set<string>,
  nowParam: string,
  staleParam: string,
  maxParam: string,
): string {
  const status = statusExpr(alias, promoted)
  const attempts = attemptsExpr(alias, promoted)
  const since = sendingSinceExpr(alias, promoted)
  const scheduled = scheduledExpr(alias, promoted)
  const backoffElapsed = `(${since} IS NULL OR ${since} <= ${staleParam}::timestamptz)`
  return `${draftOkExpr(alias, promoted)}
           AND ${status} = 'queued'
           AND ${scheduled} IS NOT NULL
           AND (${scheduled})::timestamptz <= ${nowParam}::timestamptz
           AND ${attempts} < ${maxParam}::bigint
           AND ${backoffElapsed}`
}

/**
 * Claim params (typed): $1 now, $2 staleBefore, $3 maxAttempts, $4 limit.
 * Claim params (jsonb): $1 collection, $2 now, $3 staleBefore, $4 maxAttempts, $5 limit.
 * Expire-lease params (typed): $1 staleBefore.
 * Expire-lease params (jsonb): $1 collection, $2 staleBefore.
 * Release params (typed): $1 id, $2 maxAttempts.
 * Release params (jsonb): $1 collection, $2 id, $3 maxAttempts.
 */
export function buildMessageOutboxSql(input: MessageOutboxSqlInput): MessageOutboxSql {
  const promoted = asPromoted(input.promoted)
  const relation = input.relationSql
  const deleted = deletedSql(input.hasDeleted)
  const jsonb = input.storage === 'jsonb'
  const claimNow = jsonb ? '$2' : '$1'
  const claimStale = jsonb ? '$3' : '$2'
  const claimMax = jsonb ? '$4' : '$3'
  const claimLimit = jsonb ? '$5' : '$4'
  const expireStale = jsonb ? '$2' : '$1'
  const releaseId = jsonb ? '$2' : '$1'
  const releaseMax = jsonb ? '$3' : '$2'
  const entityFilter = jsonb ? `d.entity_api_name = $1 AND ` : ''
  const claimEntity = jsonb ? `m.entity_api_name = $1 AND ` : ''
  const expireEntity = jsonb ? `m.entity_api_name = $1 AND ` : ''
  const releaseEntity = jsonb ? `m.entity_api_name = $1 AND ` : ''

  const since = sendingSinceExpr('d', promoted)
  const scheduled = scheduledExpr('d', promoted)
  const releaseStatus = `CASE WHEN ${attemptsExpr('m', promoted)} >= ${releaseMax}::bigint THEN 'failed' ELSE 'queued' END`
  const manualReview = `'${MESSAGE_STATUS_MANUAL_REVIEW}'::text`

  const claimSql = `WITH due AS (
       SELECT d.record_id
       FROM ${relation} AS d
       WHERE ${entityFilter}${dueQueued('d', promoted, claimNow, claimStale, claimMax)}
         ${deleted}
       ORDER BY COALESCE(${since}, (${scheduled})::timestamptz) ASC NULLS LAST
       FOR UPDATE SKIP LOCKED
       LIMIT ${claimLimit}
     ),
     claimed AS (
       SELECT m.record_id,
              (${attemptsExpr('m', promoted)} + 1) AS next_attempts,
              (${mintProviderKeySql('m', promoted)}) AS provider_key
       FROM ${relation} AS m
       INNER JOIN due ON due.record_id = m.record_id
       WHERE ${claimEntity}${statusExpr('m', promoted)} = 'queued'
     )
     UPDATE ${relation} AS m
     SET ${assignClaimFromCte('m', 'c', promoted, claimNow)}
     FROM claimed AS c
     WHERE ${claimEntity}m.record_id = c.record_id
       AND ${statusExpr('m', promoted)} = 'queued'
     RETURNING m.*`

  const expireLeaseSql = `UPDATE ${relation} AS m
     SET ${assignStatus('m', promoted, manualReview)}
     WHERE ${expireEntity}${draftOkExpr('m', promoted)}
       AND ${statusExpr('m', promoted)} = 'sending'
       AND (
         ${sendingSinceExpr('m', promoted)} IS NULL
         OR ${sendingSinceExpr('m', promoted)} <= ${expireStale}::timestamptz
       )
       ${deleted}
     RETURNING m.record_id`

  const releaseSql = `UPDATE ${relation} AS m
     SET ${assignStatus('m', promoted, releaseStatus)}
     WHERE ${releaseEntity}m.record_id = ${releaseId}
       AND ${statusExpr('m', promoted)} IN ('sending', 'failed')
       AND NOT (
         ${statusExpr('m', promoted)} = 'failed'
         AND ${attemptsExpr('m', promoted)} >= ${releaseMax}::bigint
       )
     RETURNING m.*`

  return { claimSql, expireLeaseSql, releaseSql }
}
