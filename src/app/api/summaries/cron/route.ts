import { timingSafeEqual } from 'node:crypto'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { processNextSummary } from '@/lib/email/summary-jobs'

export const maxDuration = 90

export async function GET(request: Request) {
  const secret = process.env.AUTOMATION_CRON_SECRET
  if (!secret) return Response.json({ error: 'Cron not configured' }, { status: 503 })
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const expected = Buffer.from(secret)
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = supabaseAdmin()
  try {
    const { data: queued, error } = await db.rpc('enqueue_idle_conversation_summaries', { p_limit: 25 })
    if (error) throw error
    const outcomes = await Promise.all(Array.from({ length: 3 }, () => processNextSummary(db)))
    return Response.json({ queued, outcomes })
  } catch (error) {
    console.error('[summary-cron] processing failed', error)
    return Response.json({ error: 'Summary worker failed' }, { status: 500 })
  }
}
