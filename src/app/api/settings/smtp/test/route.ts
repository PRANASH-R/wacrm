import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadSmtpConfig, resolveRecipientEmail } from '@/lib/email/smtp-config'
import { verifySmtpConnection, sendEmail } from '@/lib/email/smtp-client'

/**
 * POST /api/settings/smtp/test  (admin+)
 *
 * Validates the SMTP connection with the mail server, and sends a test email
 * to the shop owner's recipient address.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`smtp-test:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    // Check if test credentials were provided in body (testing before save) or load stored
    const body = await request.json().catch(() => ({}))
    const stored = await loadSmtpConfig(supabase, accountId)

    const host = body.host?.trim() || stored?.host
    const port = Number(body.port) || stored?.port || 587
    const secure = body.secure !== undefined ? Boolean(body.secure) : stored?.secure ?? false
    const username = body.username?.trim() ?? stored?.username
    // If password provided in test body use it, otherwise use stored decrypted
    const password = body.password?.trim() || stored?.password
    const fromName = body.fromName?.trim() || stored?.fromName || 'Seivio CRM Test'
    const fromEmail = body.fromEmail?.trim() || stored?.fromEmail

    if (!host || !fromEmail) {
      return NextResponse.json(
        { error: 'Incomplete SMTP settings (host and from email required)' },
        { status: 400 },
      )
    }

    const testConfig = {
      accountId,
      host,
      port,
      secure,
      username: username || null,
      password: password || null,
      fromName: fromName || null,
      fromEmail,
      isEnabled: true,
      idleTimeoutMinutes: 15,
    }

    // 1. Verify connection
    const verifyResult = await verifySmtpConnection(testConfig)
    if (!verifyResult.ok) {
      return NextResponse.json(
        { ok: false, error: `Connection test failed: ${verifyResult.error}` },
        { status: 400 },
      )
    }

    // 2. Resolve recipient to send test message
    const toEmail = body.toEmail?.trim() || (await resolveRecipientEmail(supabase, accountId, testConfig))
    if (!toEmail) {
      return NextResponse.json(
        { ok: true, message: 'SMTP connection verified successfully (no recipient email to send test message).' },
      )
    }

    // 3. Dispatch test email
    const sendResult = await sendEmail(testConfig, {
      to: toEmail,
      subject: '[Seivio CRM] SMTP Configuration Test Email',
      text: 'Congratulations! Your SMTP settings in Seivio are correctly configured and working.',
      html: `
        <div style="font-family: sans-serif; padding: 20px; background-color: #F7F0E6; color: #2D2526;">
          <div style="max-width: 500px; margin: 0 auto; background: #fff; padding: 24px; border-radius: 8px; border: 1px solid #EADBCE;">
            <h2 style="color: #7B1E3A; margin-top: 0;">Seivio CRM · SMTP Test</h2>
            <p>Congratulations! Your SMTP settings in Seivio are correctly configured.</p>
            <p style="font-size: 13px; color: #6E5D5F;">Future customer AI conversation summaries will be sent to this email address.</p>
            <hr style="border: none; border-top: 1px solid #EADBCE; margin: 20px 0;">
            <p style="font-size: 11px; color: #8C7E7E; margin-bottom: 0;">Sent automatically from your Seivio deployment.</p>
          </div>
        </div>
      `,
    })

    if (!sendResult.success) {
      return NextResponse.json(
        { ok: false, error: `Connection verified, but test email delivery failed: ${sendResult.error}` },
        { status: 400 },
      )
    }

    return NextResponse.json({
      ok: true,
      message: `SMTP connection verified and test email sent to ${toEmail}`,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
