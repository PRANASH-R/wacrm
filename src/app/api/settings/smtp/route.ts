import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadSmtpConfig, sanitizeSmtpConfig, saveSmtpConfig } from '@/lib/email/smtp-config'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseSmtpInput } from '@/lib/email/smtp-input'
import { resolveSmtpEndpoint } from '@/lib/email/smtp-endpoint'

/**
 * GET /api/settings/smtp
 *
 * Reads the account's SMTP settings. Passwords are never returned;
 * returns `hasPassword: true/false`.
 */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const config = await loadSmtpConfig(supabaseAdmin(), accountId)
    return NextResponse.json({
      configured: !!config,
      config: sanitizeSmtpConfig(config),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/settings/smtp  (admin+)
 *
 * Upserts the account's SMTP settings. Stored password is encrypted
 * using server-side AES-256-GCM.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`smtp-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const input = parseSmtpInput(await request.json().catch(() => null))
    if (!input) return NextResponse.json({ error: 'Invalid SMTP settings' }, { status: 400 })
    try {
      await resolveSmtpEndpoint(input.host, input.port)
    } catch {
      return NextResponse.json({ error: 'SMTP destination is unavailable or outside the operator policy' }, { status: 400 })
    }
    const saved = await saveSmtpConfig(supabaseAdmin(), accountId, input)

    return NextResponse.json({ success: true, config: saved })
  } catch (err) {
    return toErrorResponse(err)
  }
}
