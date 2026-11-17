import { describe, expect, it } from 'vitest'
import { sanitizeSmtpConfig } from './smtp-config'
import type { SmtpConfig } from './types'

describe('sanitizeSmtpConfig', () => {
  it('masks plaintext password and exposes hasPassword flag', () => {
    const config: SmtpConfig = {
      id: 'cfg-1',
      accountId: 'acc-1',
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      username: 'user@example.com',
      password: 'super-secret-password',
      fromName: 'Store Bot',
      fromEmail: 'bot@example.com',
      toEmail: 'owner@example.com',
      isEnabled: true,
      idleTimeoutMinutes: 15,
    }

    const safe = sanitizeSmtpConfig(config)
    expect(safe).not.toBeNull()
    expect(safe!.hasPassword).toBe(true)
    // Ensure password property is not present in safe config
    expect('password' in safe!).toBe(false)
    expect(safe!.host).toBe('smtp.example.com')
    expect(safe!.toEmail).toBe('owner@example.com')
  })

  it('handles configs without password', () => {
    const config: SmtpConfig = {
      accountId: 'acc-2',
      host: 'localhost',
      port: 25,
      secure: false,
      fromEmail: 'local@example.com',
      isEnabled: false,
      idleTimeoutMinutes: 30,
      password: null,
    }

    const safe = sanitizeSmtpConfig(config)
    expect(safe!.hasPassword).toBe(false)
  })

  it('returns null for null config', () => {
    expect(sanitizeSmtpConfig(null)).toBeNull()
  })
})
