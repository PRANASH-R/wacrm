import nodemailer from 'nodemailer'
import type { SmtpConfig } from './types'
import { resolveSmtpEndpoint } from './smtp-endpoint'

export interface SendEmailOptions {
  to: string
  subject: string
  html: string
  text?: string
  messageId?: string
}

export interface SendEmailResult {
  success: boolean
  messageId?: string
  error?: string
  retryable?: boolean
  ambiguous?: boolean
}

/**
 * Creates a Nodemailer transport instance from an SmtpConfig.
 */
async function createTransport(config: SmtpConfig) {
  const { address, servername } = await resolveSmtpEndpoint(config.host, config.port)
  if (Boolean(config.username) !== Boolean(config.password)) throw new Error('SMTP requires both username and password')
  // If port is 465, implicit TLS is required (secure = true).
  // If port is 587 or 25, STARTTLS is used (secure = false).
  const isSecure =
    typeof config.secure === 'boolean'
      ? (config.port === 465 ? true : (config.port === 587 ? false : config.secure))
      : config.port === 465

  const options: Record<string, unknown> = {
    host: address,
    servername,
    port: config.port,
    secure: isSecure,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    },
  }

  if (config.username && config.password) {
    options.auth = {
      user: config.username,
      pass: config.password,
    }
  }

  // Authenticated submission must not silently fall back to plaintext when
  // STARTTLS is unavailable. Port 465 already uses implicit TLS above.
  if (!isSecure) options.requireTLS = true

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return nodemailer.createTransport(options as any)
}

/**
 * Tests connection and authentication with the configured SMTP server.
 * Returns { ok: true } on success, or { ok: false, error: string } on failure.
 */
export async function verifySmtpConnection(
  config: SmtpConfig,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const transporter = await createTransport(config)
    await transporter.verify()
    return { ok: true }
  } catch (err: unknown) {
    const errorMsg = (err as Error)?.message ?? 'Unknown SMTP verification failure'
    console.error('[smtp-client] Verification failed:', errorMsg)
    return { ok: false, error: errorMsg }
  }
}

/**
 * Dispatches an email message using the specified SMTP configuration.
 * Never throws — returns a structured result so background operations cannot crash.
 */
export async function sendEmail(
  config: SmtpConfig,
  options: SendEmailOptions,
): Promise<SendEmailResult> {
  let sending = false
  try {
    const transporter = await createTransport(config)
    sending = true

    const info = await transporter.sendMail({
      from: { name: config.fromName ?? '', address: config.fromEmail },
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text,
      messageId: options.messageId,
    })

    if (!Array.isArray(info.accepted) || !info.accepted.length) {
      return { success: false, error: 'SMTP did not confirm recipient acceptance', ambiguous: true }
    }

    return {
      success: true,
      messageId: info.messageId,
    }
  } catch (err: unknown) {
    const failure = err as { responseCode?: number; command?: string; message?: string }
    const code = failure.responseCode ?? 0
    const beforeData = /^(CONN|EHLO|HELO|STARTTLS|AUTH(?: .*)?|MAIL FROM|RCPT TO)$/.test(failure.command ?? '')
    return {
      success: false,
      error: 'SMTP submission failed',
      retryable: !sending || (code >= 400 && code < 500) || (code === 0 && beforeData),
      ambiguous: sending && !code && !beforeData,
    }
  }
}
