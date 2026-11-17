import nodemailer from 'nodemailer'
import type { SmtpConfig } from './types'

export interface SendEmailOptions {
  to: string
  subject: string
  html: string
  text?: string
}

export interface SendEmailResult {
  success: boolean
  messageId?: string
  error?: string
}

/**
 * Creates a Nodemailer transport instance from an SmtpConfig.
 */
export function createTransport(config: SmtpConfig) {
  // If port is 465, implicit TLS is required (secure = true).
  // If port is 587 or 25, STARTTLS is used (secure = false).
  const isSecure =
    typeof config.secure === 'boolean'
      ? (config.port === 465 ? true : (config.port === 587 ? false : config.secure))
      : config.port === 465

  const options: Record<string, unknown> = {
    host: config.host,
    port: config.port,
    secure: isSecure,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
    tls: {
      minVersion: 'TLSv1.2',
    },
  }

  if (config.username && config.password) {
    options.auth = {
      user: config.username,
      pass: config.password,
    }
  }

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
    const transporter = createTransport(config)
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
  try {
    const transporter = createTransport(config)
    const fromAddress = config.fromName
      ? `"${config.fromName.replace(/"/g, '')}" <${config.fromEmail}>`
      : config.fromEmail

    const info = await transporter.sendMail({
      from: fromAddress,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text,
    })

    return {
      success: true,
      messageId: info.messageId,
    }
  } catch (err: unknown) {
    const errorMsg = (err as Error)?.message ?? 'Failed to send email via SMTP'
    console.error('[smtp-client] Failed to send email:', errorMsg)
    return {
      success: false,
      error: errorMsg,
    }
  }
}
