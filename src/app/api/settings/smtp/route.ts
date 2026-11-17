import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadSmtpConfig, sanitizeSmtpConfig, saveSmtpConfig } from '@/lib/email/smtp-config'

/**
 * GET /api/settings/smtp
 *
 * Reads the account's SMTP settings. Passwords are never returned;
 * returns `hasPassword: true/false`.
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const config = await loadSmtpConfig(supabase, accountId)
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
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`smtp-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json()
    const {
      host,
      port = 587,
      secure = false,
      username,
      password,
      fromName,
      fromEmail,
      toEmail,
      isEnabled = false,
      idleTimeoutMinutes = 15,
    } = body

    if (!host || typeof host !== 'string' || !host.trim()) {
      return NextResponse.json({ error: 'SMTP host is required' }, { status: 400 })
    }
    if (!fromEmail || typeof fromEmail !== 'string' || !fromEmail.includes('@')) {
      return NextResponse.json({ error: 'Valid From email address is required' }, { status: 400 })
    }

    const saved = await saveSmtpConfig(supabase, accountId, {
      host: host.trim(),
      port: Number(port) || 587,
      secure: Boolean(secure),
      username: username ? String(username).trim() : null,
      password: password ? String(password).trim() : null,
      fromName: fromName ? String(fromName).trim() : null,
      fromEmail: fromEmail.trim(),
      toEmail: toEmail ? String(toEmail).trim() : null,
      isEnabled: Boolean(isEnabled),
      idleTimeoutMinutes: Math.max(1, Math.min(1440, Number(idleTimeoutMinutes) || 15)),
    })

    return NextResponse.json({ success: true, config: saved })
  } catch (err) {
    return toErrorResponse(err)
  }
}
