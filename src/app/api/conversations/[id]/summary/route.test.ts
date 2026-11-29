import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'

const h = vi.hoisted(() => ({
  requireRole: vi.fn(), admin: vi.fn(), enqueue: vi.fn(), process: vi.fn(),
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.requireRole,
  toErrorResponse: () => Response.json({ error: 'Internal server error' }, { status: 500 }),
}))
vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: h.admin }))
vi.mock('@/lib/email/smtp-config', () => ({ loadSmtpConfig: async () => ({ isEnabled: true }) }))
vi.mock('@/lib/email/summary-jobs', () => ({ enqueueSummary: h.enqueue, processManualSummary: h.process }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: () => ({ success: true }), RATE_LIMITS: { send: {} } }))

const jobId = '00000000-0000-4000-8000-000000000001'
const conversationId = '00000000-0000-4000-8000-000000000002'
const params = Promise.resolve({ id: conversationId })

function query(data: unknown) {
  return {
    from: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
  }
}

function request(body?: { resendJobId: string; resendAfterAttempt: number }) {
  return new Request('http://localhost/api/conversations/' + conversationId + '/summary', {
    method: 'POST', body: body && JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.requireRole.mockResolvedValue({ supabase: query({ id: conversationId }), accountId: 'account', userId: 'agent' })
  h.enqueue.mockResolvedValue(jobId)
  h.process.mockResolvedValue('accepted')
})

describe('Inbox AI summary', () => {
  it('starts delivery as part of the same request when the conversation has a queued summary', async () => {
    const db = query({ state: 'queued', attempts: 1 })
    h.admin.mockReturnValue(db)

    const response = await POST(request(), { params })

    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ jobId, state: 'accepted' })
    expect(h.enqueue).toHaveBeenCalledWith(db, 'account', conversationId, 'manual')
    expect(h.process).toHaveBeenCalledWith(db, { id: jobId, accountId: 'account', conversationId, state: 'queued', attempts: 1 }, undefined)
  })

  it('returns the prior acceptance separately so the interface can offer a resend', async () => {
    h.admin.mockReturnValue(query({ state: 'accepted', attempts: 1 }))
    h.process.mockResolvedValue('unchanged')

    const response = await POST(request(), { params })

    expect(await response.json()).toEqual({ jobId, state: 'accepted', attempts: 1, alreadyAccepted: true })
  })

  it('uses the exact conversation and job for a resend without enqueuing a snapshot', async () => {
    const db = query({ state: 'accepted', attempts: 1 })
    h.admin.mockReturnValue(db)

    const response = await POST(request({ resendJobId: jobId, resendAfterAttempt: 1 }), { params })

    expect(await response.json()).toEqual({ jobId, state: 'accepted' })
    expect(h.enqueue).not.toHaveBeenCalled()
    expect(db.eq.mock.calls).toEqual([['id', jobId], ['account_id', 'account'], ['conversation_id', conversationId]])
    expect(h.process).toHaveBeenCalledWith(db, { id: jobId, accountId: 'account', conversationId, state: 'accepted', attempts: 1 }, 1)
  })

  it('returns 404 without processing a job outside the verified scope', async () => {
    h.admin.mockReturnValue(query(null))

    const response = await POST(request({ resendJobId: jobId, resendAfterAttempt: 1 }), { params })

    expect(response.status).toBe(404)
    expect(h.process).not.toHaveBeenCalled()
  })
})
