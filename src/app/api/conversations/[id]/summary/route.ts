import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { dispatchConversationSummaryIfEligible } from '@/lib/email/summary-dispatcher'

/**
 * POST /api/conversations/[id]/summary  (agent+)
 *
 * Manually generates a structured AI summary of the conversation and emails
 * it to the shop owner.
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

    const result = await dispatchConversationSummaryIfEligible({
      db: supabase,
      accountId,
      conversationId,
      trigger: 'manual',
      force: true, // Manual requests bypass the unread/inactivity timer checks
    })

    if (!result.success) {
      console.warn('[conversation-summary-api] Summary dispatch failed for conv:', conversationId, result)
      return NextResponse.json(
        { error: result.error || result.skipped || 'Failed to send summary email' },
        { status: 400 },
      )
    }

    return NextResponse.json({
      success: true,
      summary: result.summary,
      messageId: result.messageId,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
