import type { SupabaseClient } from '@supabase/supabase-js'
import { loadSmtpConfig, resolveRecipientEmail } from './smtp-config'
import { sendEmail } from './smtp-client'
import { generateConversationSummary } from './summarizer'
import {
  renderConversationSummaryHtml,
  renderConversationSummaryPlainText,
} from './templates/conversation-summary'
import type { DispatchSummaryResult, SummaryTrigger } from './types'

export interface DispatchArgs {
  db: SupabaseClient
  accountId: string
  conversationId: string
  trigger: SummaryTrigger
  /** If true, skips the "already sent for this message batch" check (for manual testing/trigger). */
  force?: boolean
}

/**
 * Dispatches an AI conversation summary email to the shop owner if all
 * eligibility gates pass.
 *
 * Never throws — returns a structured result. Safe to invoke asynchronously
 * inside Next.js `after()` or detached background promises.
 */
export async function dispatchConversationSummaryIfEligible(
  args: DispatchArgs,
): Promise<DispatchSummaryResult> {
  const { db, accountId, conversationId, trigger, force = false } = args

  try {
    // 1. Check if SMTP is configured and enabled
    const smtpConfig = await loadSmtpConfig(db, accountId)
    if (!smtpConfig || !smtpConfig.isEnabled) {
      return { success: false, skipped: 'SMTP not configured or disabled' }
    }

    // 2. Resolve target recipient email for the shop owner
    const recipientEmail = await resolveRecipientEmail(db, accountId, smtpConfig)
    if (!recipientEmail) {
      return { success: false, skipped: 'No recipient email configured for shop owner' }
    }

    // 3. Load conversation timestamps to ensure idempotency
    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select('id, last_message_at, ai_summary_sent_at, ai_reply_count')
      .eq('id', conversationId)
      .maybeSingle()

    if (convErr || !conv) {
      return { success: false, error: 'Conversation not found' }
    }

    // Only summarize conversations where the AI actually engaged (unless forced)
    if (!force && (conv.ai_reply_count ?? 0) <= 0) {
      return { success: false, skipped: 'No AI replies in conversation' }
    }

    // Idempotency: Don't re-summarize if no new messages have arrived since last summary
    if (!force && conv.ai_summary_sent_at && conv.last_message_at) {
      const sentTime = new Date(conv.ai_summary_sent_at).getTime()
      const lastMsgTime = new Date(conv.last_message_at).getTime()
      if (sentTime >= lastMsgTime) {
        return { success: false, skipped: 'Summary already sent for latest messages' }
      }
    }

    // 4. Generate structured summary using configured AI
    const summaryResult = await generateConversationSummary({
      db,
      accountId,
      conversationId,
      trigger,
    })

    if (!summaryResult.data || summaryResult.error) {
      console.warn('[summary-dispatcher] Summarization failed:', summaryResult.error)
      return {
        success: false,
        error: summaryResult.error || 'Failed to generate conversation summary',
      }
    }

    const summaryData = summaryResult.data

    // 5. Render HTML & Plain Text templates
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://crm.example.com'
    const html = renderConversationSummaryHtml(summaryData, siteUrl)
    const text = renderConversationSummaryPlainText(summaryData, siteUrl)

    const subject = `[AI Summary] Customer Chat: ${summaryData.customerName} (${summaryData.customerPhone})`

    // 6. Send email via SMTP
    const sendResult = await sendEmail(smtpConfig, {
      to: recipientEmail,
      subject,
      html,
      text,
    })

    if (!sendResult.success) {
      return {
        success: false,
        error: sendResult.error || 'SMTP delivery failed',
      }
    }

    // 7. Update conversation row to mark summary as sent
    const nowIso = new Date().toISOString()
    await db
      .from('conversations')
      .update({
        ai_summary_sent_at: nowIso,
        ai_last_summary: summaryData.fullSummaryText,
      })
      .eq('id', conversationId)

    return {
      success: true,
      messageId: sendResult.messageId,
      summary: summaryData.fullSummaryText,
    }
  } catch (err: unknown) {
    const errorMsg = (err as Error)?.message ?? 'Unexpected error in summary dispatch'
    console.error('[summary-dispatcher] Error:', errorMsg)
    return { success: false, error: errorMsg }
  }
}

/**
 * Sweeps conversations that have completed an AI session due to customer
 * inactivity (idle timeout reached with no new inbound).
 *
 * Safe to call from scheduled cron routes.
 */
export async function sweepIdleAiConversations(args: {
  db: SupabaseClient
  defaultTimeoutMinutes?: number
}): Promise<{ checked: number; summarized: number }> {
  const { db, defaultTimeoutMinutes = 15 } = args
  let summarized = 0

  // 1. Fetch active accounts with SMTP enabled
  const { data: configs, error: configErr } = await db
    .from('smtp_configs')
    .select('account_id, idle_timeout_minutes, is_enabled')
    .eq('is_enabled', true)

  if (configErr || !configs || configs.length === 0) {
    return { checked: 0, summarized: 0 }
  }

  let checked = 0

  for (const config of configs) {
    const timeoutMin = config.idle_timeout_minutes || defaultTimeoutMinutes
    const cutoffDate = new Date(Date.now() - timeoutMin * 60 * 1000).toISOString()

    // Find conversations where AI responded, message is older than cutoff, and no summary sent since
    const { data: convs, error: convErr } = await db
      .from('conversations')
      .select('id, last_message_at, ai_summary_sent_at')
      .eq('account_id', config.account_id)
      .gt('ai_reply_count', 0)
      .lt('last_message_at', cutoffDate)
      .limit(10)

    if (convErr || !convs) continue
    checked += convs.length

    for (const c of convs) {
      if (c.ai_summary_sent_at && c.last_message_at) {
        if (new Date(c.ai_summary_sent_at).getTime() >= new Date(c.last_message_at).getTime()) {
          continue
        }
      }

      const outcome = await dispatchConversationSummaryIfEligible({
        db,
        accountId: config.account_id,
        conversationId: c.id,
        trigger: 'idle',
      })

      if (outcome.success) {
        summarized++
      }
    }
  }

  return { checked, summarized }
}
