import { describe, expect, it } from 'vitest'
import {
  renderConversationSummaryHtml,
  renderConversationSummaryPlainText,
} from './conversation-summary'
import type { ConversationSummaryData } from '../types'

describe('Conversation Summary Templates', () => {
  const sampleData: ConversationSummaryData = {
    conversationId: 'conv-123',
    accountId: 'acct-456',
    customerName: 'Alice <Script> Walker',
    customerPhone: '+14155550199',
    customerWaUsername: 'alicew',
    requirements: 'Wants to order customized gift boxes.',
    questions: ['Do you offer bulk pricing?', 'Can you include a printed card?'],
    preferences: 'Ribbon color: Gold; Delivery date: Nov 25th.',
    decisions: 'Approved quotation for 25 boxes.',
    outcome: 'Awaiting payment link; warehouse notified.',
    fullSummaryText: 'Full raw summary here...',
    turnCount: 8,
    trigger: 'idle',
    finishedAt: 'Nov 17, 2026, 10:30 AM',
  }

  it('renders HTML escaping dangerous characters and formatting sections', () => {
    const html = renderConversationSummaryHtml(sampleData, 'https://crm.myshop.com')

    // HTML escape verification
    expect(html).not.toContain('<Script>')
    expect(html).toContain('Alice &lt;Script&gt; Walker')

    // Contains key sections
    expect(html).toContain('Customer Requirements')
    expect(html).toContain('Wants to order customized gift boxes.')
    expect(html).toContain('Do you offer bulk pricing?')
    expect(html).toContain('Ribbon color: Gold')
    expect(html).toContain('Awaiting payment link')

    // Contains direct inbox CTA link
    expect(html).toContain('https://crm.myshop.com/inbox?conversationId=conv-123')
  })

  it('renders clean plain text alternative', () => {
    const text = renderConversationSummaryPlainText(sampleData, 'https://crm.myshop.com')

    expect(text).toContain('Alice <Script> Walker (+14155550199)')
    expect(text).toContain('1. CUSTOMER REQUIREMENTS:')
    expect(text).toContain('• Do you offer bulk pricing?')
    expect(text).toContain('https://crm.myshop.com/inbox?conversationId=conv-123')
  })
})
