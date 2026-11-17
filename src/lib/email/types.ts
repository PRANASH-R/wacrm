/**
 * Type definitions for the SMTP email and AI conversation summarizer subsystem.
 */

export interface SmtpConfig {
  id?: string
  accountId: string
  host: string
  port: number
  secure: boolean
  username?: string | null
  password?: string | null
  fromName?: string | null
  fromEmail: string
  /** Custom recipient for the shop owner. If unset, falls back to the account owner's email. */
  toEmail?: string | null
  isEnabled: boolean
  idleTimeoutMinutes: number
  createdAt?: string
  updatedAt?: string
}

/** Sanitized config safe to return to the client browser (password masked). */
export interface SafeSmtpConfig extends Omit<SmtpConfig, 'password'> {
  hasPassword: boolean
}

export type SummaryTrigger = 'idle' | 'handoff' | 'closed' | 'manual'

export interface ConversationSummaryData {
  conversationId: string
  accountId: string
  customerName: string
  customerPhone: string
  customerWaUsername?: string | null
  requirements: string
  questions: string[]
  preferences: string
  decisions: string
  outcome: string
  fullSummaryText: string
  turnCount: number
  trigger: SummaryTrigger
  finishedAt: string
}

export interface DispatchSummaryResult {
  success: boolean
  skipped?: string
  error?: string
  messageId?: string
  summary?: string
}
