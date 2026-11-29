import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import type { SmtpConfig, SafeSmtpConfig } from './types'

interface SmtpConfigRow {
  id: string
  account_id: string
  host: string
  port: number
  secure: boolean
  username: string | null
  password: string | null
  from_name: string | null
  from_email: string
  to_email: string | null
  is_enabled: boolean
  idle_timeout_minutes: number
  created_at: string
  updated_at: string
}

/**
 * Load the account's SMTP configuration.
 *
 * Checks database row first. If no row exists or database config is disabled,
 * falls back to environment variables (if SMTP_HOST and SMTP_FROM are defined).
 * Stored passwords are AES-256-GCM decrypted using the server's ENCRYPTION_KEY.
 */
export async function loadSmtpConfig(
  db: SupabaseClient,
  accountId: string,
): Promise<SmtpConfig | null> {
  const { data, error } = await db
    .from('smtp_configs')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle()

  if (error) {
    console.error('[smtp-config] Error loading config from database:', error)
    throw new Error('Could not load SMTP configuration')
  }

  if (data) {
    const row = data as SmtpConfigRow
    let decryptedPassword: string | null = null
    if (row.password) {
      try {
        decryptedPassword = decrypt(row.password)
      } catch (err) {
        console.error('[smtp-config] Failed to decrypt stored SMTP password:', err)
        decryptedPassword = null
      }
    }

    return {
      id: row.id,
      accountId: row.account_id,
      host: row.host,
      port: row.port,
      secure: row.secure,
      username: row.username,
      password: decryptedPassword,
      fromName: row.from_name,
      fromEmail: row.from_email,
      toEmail: row.to_email,
      isEnabled: row.is_enabled,
      idleTimeoutMinutes: row.idle_timeout_minutes ?? 15,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  // Fall back to server environment variables if available
  const envHost = process.env.SMTP_HOST
  const envFrom = process.env.SMTP_FROM || process.env.SMTP_USER
  if (envHost && envFrom) {
    const port = Number(process.env.SMTP_PORT) || 587
    const secure = process.env.SMTP_SECURE === 'true' || port === 465
    return {
      accountId,
      host: envHost,
      port,
      secure,
      username: process.env.SMTP_USER || null,
      password: process.env.SMTP_PASS || null,
      fromName: process.env.SMTP_FROM_NAME || 'Seivio CRM',
      fromEmail: envFrom,
      toEmail: null,
      isEnabled: process.env.SMTP_ENABLED !== 'false',
      idleTimeoutMinutes: Number(process.env.SMTP_IDLE_TIMEOUT_MINUTES) || 15,
    }
  }

  return null
}

/**
 * Returns a sanitized view of the SMTP config safe for client-side forms.
 * Never leaks the plaintext password — returns `hasPassword: true/false`.
 */
export function sanitizeSmtpConfig(config: SmtpConfig | null): SafeSmtpConfig | null {
  if (!config) return null
  const { password, ...safe } = config
  return {
    ...safe,
    hasPassword: !!password,
  }
}

/**
 * Resolves the destination email address for conversation summaries.
 * Priority order:
 *  1. Custom `toEmail` configured in SMTP settings
 *  2. Email of the account owner (from accounts -> profiles)
 *  3. Fallback to process.env.SMTP_TO
 */
export async function resolveRecipientEmail(
  db: SupabaseClient,
  accountId: string,
  smtpConfig?: SmtpConfig | null,
): Promise<string | null> {
  if (smtpConfig?.toEmail && smtpConfig.toEmail.trim()) {
    return smtpConfig.toEmail.trim()
  }

  // Look up account owner's profile email
  try {
    const { data: acct, error: acctErr } = await db
      .from('accounts')
      .select('owner_user_id')
      .eq('id', accountId)
      .maybeSingle()

    if (!acctErr && acct?.owner_user_id) {
      const { data: profile } = await db
        .from('profiles')
        .select('email')
        .eq('user_id', acct.owner_user_id)
        .maybeSingle()

      if (profile?.email && profile.email.trim()) {
        return profile.email.trim()
      }
    }
  } catch (err) {
    console.warn('[smtp-config] Failed to resolve owner email from profile:', err)
  }

  return process.env.SMTP_FALLBACK_ACCOUNT_ID === accountId ? process.env.SMTP_TO?.trim() || null : null
}

/**
 * Save or update the account's SMTP config in the database.
 * If a new password is provided, encrypts it with AES-256-GCM.
 * If omitted, preserves the existing encrypted password.
 */
export async function saveSmtpConfig(
  db: SupabaseClient,
  accountId: string,
  params: {
    host: string
    port: number
    secure: boolean
    username?: string | null
    password?: string | null
    fromName?: string | null
    fromEmail: string
    toEmail?: string | null
    isEnabled: boolean
    idleTimeoutMinutes?: number
  },
): Promise<SafeSmtpConfig> {
  let encryptedPassword: string | null = null

  if (params.password) {
    // Password whitespace is valid for some SMTP credentials. Preserve it;
    // the settings UI can explicitly clear a password with a dedicated flow.
    encryptedPassword = encrypt(params.password)
  } else {
    // Retain existing password if row already exists
    const { data: existing, error } = await db
      .from('smtp_configs')
      .select('password, host, port, username, secure')
      .eq('account_id', accountId)
      .maybeSingle()

    if (error) throw error
    if (params.username && existing?.password && existing.host === params.host &&
        existing.port === params.port && existing.username === params.username && existing.secure === params.secure) {
      encryptedPassword = existing.password
    }
  }

  const payload = {
    account_id: accountId,
    host: params.host.trim(),
    port: params.port,
    secure: params.secure,
    username: params.username?.trim() || null,
    password: encryptedPassword,
    from_name: params.fromName?.trim() || null,
    from_email: params.fromEmail.trim(),
    to_email: params.toEmail?.trim() || null,
    is_enabled: params.isEnabled,
    idle_timeout_minutes: params.idleTimeoutMinutes ?? 15,
    updated_at: new Date().toISOString(),
  }

  const { data, error } = await db
    .from('smtp_configs')
    .upsert(payload, { onConflict: 'account_id' })
    .select('*')
    .single()

  if (error) {
    console.error('[smtp-config] Failed to upsert smtp_configs:', error)
    throw new Error(error.message)
  }

  return sanitizeSmtpConfig({
    id: data.id,
    accountId: data.account_id,
    host: data.host,
    port: data.port,
    secure: data.secure,
    username: data.username,
    password: encryptedPassword,
    fromName: data.from_name,
    fromEmail: data.from_email,
    toEmail: data.to_email,
    isEnabled: data.is_enabled,
    idleTimeoutMinutes: data.idle_timeout_minutes,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
  })!
}
