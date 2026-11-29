import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { enqueueSummary, processManualSummary } from '@/lib/email/summary-jobs'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadSmtpConfig } from '@/lib/email/smtp-config'

export const maxDuration = 90

/**
 * POST /api/conversations/[id]/summary  (agent+)
 *
 * Queues and processes the requested snapshot. An explicit resend references
 * the accepted attempt so a repeat of that request cannot send it twice.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: conversationId } = await params
    const { supabase, accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`conv-summary:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { data: conversation, error } = await supabase.from('conversations').select('id')
      .eq('id', conversationId).eq('account_id', accountId).maybeSingle()
    if (error) throw error
    if (!conversation) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    const db = supabaseAdmin()
    if (!(await loadSmtpConfig(db, accountId))?.isEnabled) {
      return NextResponse.json({ error: 'SMTP is not enabled for this account' }, { status: 409 })
    }
    const body = await request.json().catch(() => null) as {
      resendJobId?: string
      resendAfterAttempt?: number
    } | null
    const resend = body?.resendJobId !== undefined || body?.resendAfterAttempt !== undefined
    if (resend && (typeof body?.resendJobId !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.resendJobId) ||
      !Number.isSafeInteger(body.resendAfterAttempt))) {
      return NextResponse.json({ error: 'Invalid summary resend request' }, { status: 400 })
    }

    const jobId = resend ? body?.resendJobId : await enqueueSummary(db, accountId, conversationId, 'manual')
    if (!jobId) return NextResponse.json({ error: 'No messages to summarize' }, { status: 409 })
    const status = () => db.from('conversation_summary_jobs').select('state,attempts')
      .eq('id', jobId).eq('account_id', accountId).eq('conversation_id', conversationId).maybeSingle()
    const { data: job, error: jobError } = await status()
    if (jobError) throw jobError
    if (!job) return NextResponse.json({ error: 'Summary not found' }, { status: 404 })
    const outcome = await processManualSummary(db, { id: jobId, accountId, conversationId, ...job }, body?.resendAfterAttempt)
    if (outcome === 'accepted') {
      return NextResponse.json({ jobId, state: 'accepted' }, { status: 202 })
    }
    const { data: current, error: statusError } = await status()
    if (statusError) throw statusError
    if (!current) return NextResponse.json({ error: 'Summary not found' }, { status: 404 })
    return NextResponse.json({
      jobId, state: current.state, attempts: current.attempts, alreadyAccepted: current.state === 'accepted',
    }, { status: 202 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
