import { beforeEach, describe, expect, it, vi } from 'vitest'

const claimDueQueuedMessages = vi.fn()
const expireStaleSendingLeases = vi.fn()
const releaseClaimedMessage = vi.fn()
const runLocalFlow = vi.fn()

vi.mock('./claimQueuedMessages.js', () => ({
  claimDueQueuedMessages: (...args: unknown[]) => claimDueQueuedMessages(...args),
  expireStaleSendingLeases: (...args: unknown[]) => expireStaleSendingLeases(...args),
  releaseClaimedMessage: (...args: unknown[]) => releaseClaimedMessage(...args),
}))

vi.mock('../flows/localFlows.js', () => ({
  runLocalFlow: (...args: unknown[]) => runLocalFlow(...args),
}))

import { dispatchDueMessages } from './dispatchDueMessages.js'

describe('dispatchDueMessages', () => {
  beforeEach(() => {
    claimDueQueuedMessages.mockReset()
    expireStaleSendingLeases.mockReset()
    releaseClaimedMessage.mockReset()
    runLocalFlow.mockReset()
    expireStaleSendingLeases.mockResolvedValue(0)
    claimDueQueuedMessages.mockResolvedValue([])
  })

  it('expires past-lease sending and does not release a successful send', async () => {
    claimDueQueuedMessages.mockResolvedValue([
      {
        id: 'm1',
        attempts: 1,
        idempotencyKey: 'ce-message-m1-abc',
        record: {
          id: 'm1',
          delivery_status: 'sending',
          attempts: 1,
          provider_idempotency_key: 'ce-message-m1-abc',
        },
      },
    ])
    runLocalFlow.mockResolvedValue({ ok: true })

    const result = await dispatchDueMessages({ limit: 10, maxAttempts: 5, staleMinutes: 15 })

    expect(expireStaleSendingLeases).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'message' }),
    )
    expect(claimDueQueuedMessages).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'message', limit: 10, maxAttempts: 5 }),
    )
    expect(runLocalFlow).toHaveBeenCalledWith(
      'dispatch_outbound_message',
      expect.objectContaining({
        recordId: 'm1',
        idempotencyKey: 'ce-message-m1-abc',
        record: expect.objectContaining({
          provider_idempotency_key: 'ce-message-m1-abc',
        }),
      }),
      { kind: 'system' },
    )
    expect(releaseClaimedMessage).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      dispatched: 1,
      failed: 0,
      requeued: 0,
      leaseExpired: 0,
      exhausted: 0,
    })
  })

  it('releases a thrown send instead of forcing queued', async () => {
    expireStaleSendingLeases.mockResolvedValue(2)
    claimDueQueuedMessages.mockResolvedValue([
      {
        id: 'm2',
        attempts: 2,
        idempotencyKey: 'ce-message-m2-xyz',
        record: { id: 'm2' },
      },
    ])
    runLocalFlow.mockRejectedValue(new Error('smtp down'))
    releaseClaimedMessage.mockResolvedValue('requeued')

    const result = await dispatchDueMessages({})

    expect(releaseClaimedMessage).toHaveBeenCalledWith({
      collection: 'message',
      id: 'm2',
      maxAttempts: 5,
    })
    expect(result).toMatchObject({
      dispatched: 0,
      failed: 1,
      requeued: 1,
      leaseExpired: 2,
      exhausted: 2,
    })
    expect(result.errors).toEqual(['m2: smtp down'])
  })

  it('prefers connectionKey over legacy flowKey', async () => {
    claimDueQueuedMessages.mockResolvedValue([
      {
        id: 'm4',
        attempts: 1,
        idempotencyKey: 'ce-message-m4',
        record: { id: 'm4' },
      },
    ])
    runLocalFlow.mockResolvedValue({ ok: true })

    const result = await dispatchDueMessages({
      connectionKey: 'custom_connection',
      flowKey: 'legacy_flow',
    })

    expect(runLocalFlow).toHaveBeenCalledWith(
      'custom_connection',
      expect.anything(),
      { kind: 'system' },
    )
    expect(result).toMatchObject({ connectionKey: 'custom_connection', dispatched: 1 })
  })

  it('keeps going when the release itself throws', async () => {
    claimDueQueuedMessages.mockResolvedValue([
      { id: 'm3', attempts: 5, idempotencyKey: 'ce-message-m3', record: { id: 'm3' } },
    ])
    runLocalFlow.mockRejectedValue(new Error('boom'))
    releaseClaimedMessage.mockRejectedValue(new Error('db'))

    const result = await dispatchDueMessages({})

    expect(result.failed).toBe(1)
    expect(result.requeued).toBe(0)
    expect(result.errors).toEqual(['m3: boom', 'm3: release failed: db'])
  })
})
