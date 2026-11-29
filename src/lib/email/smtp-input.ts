import type { SmtpConfig } from './types'

export function parseSmtpInput(input: unknown, existing?: SmtpConfig | null) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null
  const body = input as Record<string, unknown>
  const stringFields = ['host', 'fromEmail', 'username', 'password', 'fromName', 'toEmail'] as const
  for (const key of stringFields) {
    const value = body[key]
    if (value == null) continue
    if (typeof value !== 'string' || value.length > (key === 'password' ? 4096 : 254)) return null
    if (key !== 'password' && /[\r\n\x00]/.test(value)) return null
  }
  const host = (body.host as string | undefined)?.trim() ?? existing?.host ?? ''
  const fromEmail = (body.fromEmail as string | undefined)?.trim() ?? existing?.fromEmail ?? ''
  const toEmail = (body.toEmail as string | undefined)?.trim() ?? existing?.toEmail ?? null
  const mailbox = /^[^\s@<>,;":()\\]+@[^\s@<>,;":()\\]+\.[^\s@<>,;":()\\]+$/
  if (!host || !mailbox.test(fromEmail) || (toEmail && !mailbox.test(toEmail))) return null
  const port = body.port ?? existing?.port ?? 587
  const idleTimeoutMinutes = body.idleTimeoutMinutes ?? existing?.idleTimeoutMinutes ?? 15
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return null
  if (typeof idleTimeoutMinutes !== 'number' || !Number.isInteger(idleTimeoutMinutes) || idleTimeoutMinutes < 1 || idleTimeoutMinutes > 1440) return null
  const secure = body.secure ?? existing?.secure ?? false
  const isEnabled = body.isEnabled ?? existing?.isEnabled ?? false
  if (typeof secure !== 'boolean' || typeof isEnabled !== 'boolean') return null
  const username = (body.username as string | undefined)?.trim() ?? existing?.username ?? null
  const password = (body.password as string | undefined) || existing?.password || null
  const fromName = (body.fromName as string | undefined)?.trim() ?? existing?.fromName ?? null
  return { host, port, secure, username, password, fromName, fromEmail, toEmail, isEnabled, idleTimeoutMinutes }
}
