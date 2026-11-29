import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { processManualSummary, processNextSummary } from './summary-jobs'

const h = vi.hoisted(() => ({ sendEmail: vi.fn(), generate: vi.fn() }))
vi.mock('./smtp-client', () => ({ sendEmail: h.sendEmail }))
vi.mock('./smtp-config', () => ({
  loadSmtpConfig: async () => ({ isEnabled: true }),
  resolveRecipientEmail: async () => 'owner@example.test',
}))
vi.mock('./summarizer', () => ({ generateConversationSummary: h.generate }))

const transcript = [{ id: 'last', content_text: 'Order confirmed' }]
const summary = {
  conversationId: 'conversation', customerName: 'Customer', customerPhone: '1234',
  questions: [], turnCount: 60, trigger: 'manual', fullSummaryText: 'Order confirmed',
  requirements: '', preferences: '', decisions: '', outcome: '', finishedAt: '',
}

const job = {
  id: 'job', account_id: 'account', conversation_id: 'conversation', trigger: 'manual',
  lease_token: 'lease', attempts: 1, transcript, generated_summary: null, message_id: null,
}
const manual = { id: job.id, accountId: job.account_id, conversationId: job.conversation_id }

function database() {
  const mock = {
    update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(), not: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'job' } }),
    from: vi.fn().mockReturnThis(),
    rpc: vi.fn().mockResolvedValueOnce({ data: [job] }).mockResolvedValueOnce({ data: true }),
  }
  return { mock, db: mock as unknown as SupabaseClient }
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://stage.example')
  h.generate.mockResolvedValue({ data: summary })
  h.sendEmail.mockResolvedValue({ success: true })
})

describe('summary delivery from the inbox', () => {
  it('claims just the requested queued summary and sends it without invoking the cron claim', async () => {
    const { db, mock } = database()
    mock.maybeSingle.mockResolvedValueOnce({ data: job })
    mock.rpc.mockReset().mockResolvedValue({ data: true })

    expect(await processManualSummary(db, { ...manual, state: 'queued', attempts: 0 })).toBe('accepted')

    expect(mock.update).toHaveBeenNthCalledWith(1, expect.objectContaining({ state: 'generating', attempts: 1 }))
    expect(mock.eq.mock.calls.slice(0, 5)).toEqual([
      ['id', 'job'], ['account_id', 'account'], ['conversation_id', 'conversation'], ['state', 'queued'], ['attempts', 0],
    ])
    expect(mock.lte).toHaveBeenCalledWith('available_at', 'now')
    expect(mock.gt).toHaveBeenCalledWith('lease_until', 'now')
    expect(h.sendEmail).toHaveBeenCalledTimes(1)
    expect(mock.rpc).toHaveBeenCalledTimes(1)
    expect(mock.rpc).toHaveBeenCalledWith('accept_conversation_summary_job', expect.objectContaining({ p_job: 'job' }))
  })

  it('leaves a job alone when another request already claimed it', async () => {
    const { db, mock } = database()
    mock.maybeSingle.mockResolvedValueOnce({ data: null })

    expect(await processManualSummary(db, { ...manual, state: 'queued', attempts: 0 })).toBe('unchanged')
    expect(h.sendEmail).not.toHaveBeenCalled()
  })

  it('delivers a queued resend with its saved summary and existing Message-ID', async () => {
    const { db, mock } = database()
    const messageId = '<queued-resend@example.test>'
    mock.maybeSingle.mockResolvedValueOnce({
      data: { ...job, attempts: 2, transcript: [], generated_summary: summary, message_id: messageId },
    })
    mock.rpc.mockReset().mockResolvedValue({ data: true })

    expect(await processManualSummary(db, { ...manual, state: 'queued', attempts: 1 })).toBe('accepted')

    expect(h.generate).not.toHaveBeenCalled()
    expect(h.sendEmail).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ messageId }))
  })

  it('resends the saved summary with a distinct Message-ID after an explicit resend', async () => {
    const { db, mock } = database()
    mock.maybeSingle.mockResolvedValueOnce({ data: { ...job, attempts: 2, transcript: [], generated_summary: summary } })
    mock.rpc.mockReset().mockResolvedValue({ data: true })

    expect(await processManualSummary(db, { ...manual, state: 'accepted', attempts: 1 }, 1)).toBe('accepted')

    expect(mock.update).toHaveBeenNthCalledWith(1, expect.objectContaining({ attempts: 2, message_id: null }))
    expect(h.generate).not.toHaveBeenCalled()
    expect(h.sendEmail).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      messageId: '<summary-job-2@stage.example>',
    }))
  })

  it.each([undefined, 1])('does not resend an accepted second attempt with resend version %s', async (resendAttempt) => {
    const { db, mock } = database()

    expect(await processManualSummary(db, { ...manual, state: 'accepted', attempts: 2 }, resendAttempt)).toBe('unchanged')
    expect(mock.update).not.toHaveBeenCalled()
    expect(h.sendEmail).not.toHaveBeenCalled()
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('summary worker', () => {
  it('uses the leased transcript and tracks SMTP acceptance with a stable Message-ID', async () => {
    const { db, mock } = database()
    expect(await processNextSummary(db)).toBe('accepted')
    expect(h.generate).toHaveBeenCalledWith(expect.objectContaining({ messages: transcript, accountId: 'account' }))
    expect(h.sendEmail).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      messageId: '<summary-job@stage.example>',
      text: expect.stringContaining('/inbox?c=conversation'),
    }))
    expect(mock.rpc).toHaveBeenLastCalledWith('accept_conversation_summary_job', {
      p_job: 'job', p_lease: 'lease', p_message_id: '<summary-job@stage.example>',
    })
  })

  it.each([
    [{ success: false, retryable: true }, 'queued'],
    [{ success: false, ambiguous: true }, 'ambiguous'],
    [{ success: false }, 'failed'],
  ])('records the delivery outcome %o in state %s', async (result, state) => {
    const { db, mock } = database()
    h.sendEmail.mockResolvedValue(result)
    expect(await processNextSummary(db)).toBe('pending')
    expect(mock.update).toHaveBeenLastCalledWith(expect.objectContaining({ state }))
    expect(mock.rpc).toHaveBeenCalledTimes(1)
  })

  it('does not send once the lease is lost', async () => {
    const { db, mock } = database()
    mock.maybeSingle.mockResolvedValue({ data: null })
    expect(await processNextSummary(db)).toBe('pending')
    expect(h.sendEmail).not.toHaveBeenCalled()
  })
})
