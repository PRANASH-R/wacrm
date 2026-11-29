import type { SupabaseClient } from '@supabase/supabase-js'
import { loadSmtpConfig, resolveRecipientEmail } from './smtp-config'
import { sendEmail } from './smtp-client'
import { generateConversationSummary, type SummaryMessage } from './summarizer'
import { renderConversationSummaryHtml, renderConversationSummaryPlainText } from './templates/conversation-summary'
import type { ConversationSummaryData, SummaryTrigger } from './types'

const MAX_ATTEMPTS = 5
const LEASE_MS = 180_000

interface Job {
  id: string
  account_id: string
  conversation_id: string
  trigger: SummaryTrigger
  lease_token: string
  attempts: number
  transcript: SummaryMessage[]
  truncated: boolean
  generated_summary: ConversationSummaryData | null
  message_id: string | null
}

interface ManualJob {
  id: string
  accountId: string
  conversationId: string
  state: string
  attempts: number
}

export async function enqueueSummary(
  db: SupabaseClient, accountId: string, conversationId: string, trigger: SummaryTrigger,
) {
  const { data, error } = await db.rpc('enqueue_conversation_summary', {
    p_account: accountId, p_conversation: conversationId, p_trigger: trigger,
  })
  if (error) throw error
  return data as string | null
}

async function transition(db: SupabaseClient, job: Job, from: string, fields: Record<string, unknown>) {
  const { data, error } = await db.from('conversation_summary_jobs')
    .update(fields).eq('id', job.id).eq('lease_token', job.lease_token)
    .eq('state', from).gt('lease_until', 'now').select('id').maybeSingle()
  if (error) throw error
  return !!data
}

async function fail(
  db: SupabaseClient, job: Job, from: string, reason: string, disposition: 'retry' | 'failed' | 'ambiguous',
) {
  const retry = disposition === 'retry' && job.attempts < MAX_ATTEMPTS
  return transition(db, job, from, {
    state: retry ? 'queued' : disposition === 'ambiguous' ? 'ambiguous' : 'failed',
    lease_until: null, lease_token: null, last_error: reason,
    available_at: new Date(Date.now() + 60_000 * 2 ** (job.attempts - 1)).toISOString(),
  })
}

export async function processNextSummary(db: SupabaseClient): Promise<'empty' | 'accepted' | 'pending'> {
  const { data, error } = await db.rpc('claim_conversation_summary_job')
  if (error) throw error
  const job = (data as Job[] | null)?.[0]
  if (!job) return 'empty'
  return processClaimedSummary(db, job)
}

export async function processManualSummary(
  db: SupabaseClient, job: ManualJob, resendAfterAttempt?: number,
): Promise<'accepted' | 'pending' | 'unchanged'> {
  const resend = job.state === 'accepted' && job.attempts === resendAfterAttempt
  if (!resend && (job.attempts >= MAX_ATTEMPTS || !['queued', 'generating'].includes(job.state))) {
    return 'unchanged'
  }

  const now = new Date()
  // Match both the state and attempt count so a competing click or cron
  // worker can claim this job only once. An expired generation can be reclaimed.
  const claim = db.from('conversation_summary_jobs').update({
    state: 'generating',
    attempts: job.attempts + 1,
    lease_token: crypto.randomUUID(),
    lease_until: new Date(now.getTime() + LEASE_MS).toISOString(),
    ...(resend ? { message_id: null } : {}),
  }).eq('id', job.id).eq('account_id', job.accountId).eq('conversation_id', job.conversationId)
    .eq('state', job.state).eq('attempts', job.attempts)

  const { data, error } = await (resend
    ? claim.not('generated_summary', 'is', null)
    // Postgres also sets available_at, so use its clock to decide when a job is ready.
    : claim.lte(job.state === 'queued' ? 'available_at' : 'lease_until', 'now'))
    .select('id,account_id,conversation_id,trigger,lease_token,attempts,transcript,truncated,generated_summary,message_id')
    .maybeSingle()
  if (error) throw error
  if (!data) return 'unchanged'
  return processClaimedSummary(db, data as Job)
}

async function processClaimedSummary(db: SupabaseClient, job: Job): Promise<'accepted' | 'pending'> {
  const config = await loadSmtpConfig(db, job.account_id)
  const recipient = config?.isEnabled ? await resolveRecipientEmail(db, job.account_id, config) : null
  if (!config || !recipient) {
    await fail(db, job, 'generating', 'SMTP settings or recipient unavailable', 'retry')
    return 'pending'
  }

  const summary = job.generated_summary ?? (await generateConversationSummary({
    db, accountId: job.account_id, conversationId: job.conversation_id,
    trigger: job.trigger, messages: job.transcript, truncated: job.truncated,
  })).data
  if (!summary) {
    await fail(db, job, 'generating', 'Summary generation failed', 'retry')
    return 'pending'
  }

  const siteUrl = URL.parse(process.env.NEXT_PUBLIC_SITE_URL ?? '')
  if (!siteUrl || !/^https?:$/.test(siteUrl.protocol)) {
    await fail(db, job, 'generating', 'Site URL is not configured', 'retry')
    return 'pending'
  }
  const attemptSuffix = job.attempts === 1 ? '' : `-${job.attempts}`
  const messageId = job.message_id ?? `<summary-${job.id}${attemptSuffix}@${siteUrl.hostname}>`
  const email = {
    to: recipient,
    subject: `[AI Summary] Customer Chat: ${summary.customerName} (${summary.customerPhone})`,
    html: renderConversationSummaryHtml(summary, siteUrl.origin),
    text: renderConversationSummaryPlainText(summary, siteUrl.origin),
    messageId,
  }
  if (!await transition(db, job, 'generating', {
    state: 'delivering', generated_summary: summary, message_id: messageId,
    lease_until: new Date(Date.now() + LEASE_MS).toISOString(),
  })) return 'pending'

  const delivery = await sendEmail(config, email)
  if (!delivery.success) {
    await fail(db, job, 'delivering', delivery.ambiguous ? 'SMTP acceptance is unknown' : 'SMTP rejected or unavailable',
      delivery.ambiguous ? 'ambiguous' : delivery.retryable ? 'retry' : 'failed')
    return 'pending'
  }

  // A failed write leaves the job in delivering. The database expires it to
  // ambiguous instead of replaying an email the relay may already have.
  const { data: accepted, error: acceptError } = await db.rpc('accept_conversation_summary_job', {
    p_job: job.id, p_lease: job.lease_token, p_message_id: messageId,
  })
  if (acceptError) throw acceptError
  return accepted ? 'accepted' : 'pending'
}
