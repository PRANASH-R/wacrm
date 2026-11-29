import { conversationHref } from '@/lib/notifications/browser-notify'
import type { ConversationSummaryData } from '../types'

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

/**
 * Format markdown bullet points or newlines into clean HTML paragraphs/lists.
 */
function formatContentToHtml(content: string): string {
  const trimmed = content.trim()
  if (!trimmed) return '<p style="color: #8C7E7E; margin: 0; font-style: italic;">None reported</p>'

  const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean)
  const isBulletList = lines.some((l) => l.startsWith('- ') || l.startsWith('* ') || l.startsWith('• '))

  if (isBulletList) {
    const listItems = lines
      .map((l) => {
        const cleaned = l.replace(/^[-*•]\s*/, '')
        return `<li style="margin-bottom: 6px; line-height: 1.5; color: #2D2526;">${escapeHtml(cleaned)}</li>`
      })
      .join('')
    return `<ul style="margin: 0; padding-left: 20px; list-style-type: disc;">${listItems}</ul>`
  }

  return lines
    .map((l) => `<p style="margin: 0 0 8px 0; line-height: 1.5; color: #2D2526;">${escapeHtml(l)}</p>`)
    .join('')
}

export function renderConversationSummaryHtml(
  data: ConversationSummaryData,
  siteUrl: string = 'https://crm.example.com',
): string {
  const inboxUrl = new URL(conversationHref(data.conversationId), siteUrl).href

  const triggerLabels: Record<string, string> = {
    idle: 'Customer Inactivity (Session Ended)',
    handoff: 'AI Agent Hand-off to Human',
    closed: 'Conversation Closed',
    manual: 'Manual Summary Request',
  }
  const triggerLabel = triggerLabels[data.trigger] ?? 'Completed AI Conversation'

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Conversation Summary - ${escapeHtml(data.customerName)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #F7F0E6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #2D2526;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #F7F0E6; padding: 30px 15px;">
    <tr>
      <td align="center">
        <!-- Main Card -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width: 620px; background-color: #FFFFFF; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 16px rgba(0,0,0,0.06); border: 1px solid #EADBCE;">
          
          <!-- Brand Header -->
          <tr>
            <td style="background-color: #7B1E3A; padding: 24px 30px; text-align: left;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <span style="font-size: 11px; font-weight: 700; letter-spacing: 1px; color: #D8A7B1; text-transform: uppercase;">Seivio CRM · AI Conversation Summary</span>
                    <h1 style="margin: 6px 0 0 0; font-size: 20px; font-weight: 700; color: #FFFFFF;">${escapeHtml(data.customerName)}</h1>
                    <p style="margin: 4px 0 0 0; font-size: 13px; color: #F7F0E6; opacity: 0.9;">WhatsApp: ${escapeHtml(data.customerPhone)}${data.customerWaUsername ? ` (@${escapeHtml(data.customerWaUsername)})` : ''}</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Meta Pills Row -->
          <tr>
            <td style="background-color: #FAF5EE; padding: 12px 30px; border-bottom: 1px solid #EADBCE;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="font-size: 12px; color: #6E5D5F;">
                    <strong>Trigger:</strong> ${escapeHtml(triggerLabel)} &nbsp;·&nbsp; 
                    <strong>Turns:</strong> ${data.turnCount} msgs &nbsp;·&nbsp;
                    <strong>Time:</strong> ${escapeHtml(data.finishedAt)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Summary Body -->
          <tr>
            <td style="padding: 24px 30px;">
              
              <!-- Section 1: Customer Requirements -->
              <div style="margin-bottom: 20px;">
                <div style="display: flex; align-items: center; margin-bottom: 8px;">
                  <span style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #7B1E3A;">📋 Customer Requirements</span>
                </div>
                <div style="background-color: #FDFBF7; border-left: 3px solid #7B1E3A; padding: 12px 16px; border-radius: 0 6px 6px 0; font-size: 14px;">
                  ${formatContentToHtml(data.requirements)}
                </div>
              </div>

              <!-- Section 2: Questions Asked -->
              <div style="margin-bottom: 20px;">
                <div style="display: flex; align-items: center; margin-bottom: 8px;">
                  <span style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #7B1E3A;">❓ Questions Asked</span>
                </div>
                <div style="background-color: #FDFBF7; border-left: 3px solid #D8A7B1; padding: 12px 16px; border-radius: 0 6px 6px 0; font-size: 14px;">
                  ${
                    data.questions.length > 0
                      ? `<ul style="margin: 0; padding-left: 20px;">${data.questions
                          .map((q) => `<li style="margin-bottom: 6px; line-height: 1.4; color: #2D2526;">${escapeHtml(q)}</li>`)
                          .join('')}</ul>`
                      : '<p style="color: #8C7E7E; margin: 0; font-style: italic;">No specific questions recorded.</p>'
                  }
                </div>
              </div>

              <!-- Section 3: Preferences & Constraints -->
              <div style="margin-bottom: 20px;">
                <div style="display: flex; align-items: center; margin-bottom: 8px;">
                  <span style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #7B1E3A;">🎯 Customer Preferences &amp; Constraints</span>
                </div>
                <div style="background-color: #FDFBF7; border-left: 3px solid #7B1E3A; padding: 12px 16px; border-radius: 0 6px 6px 0; font-size: 14px;">
                  ${formatContentToHtml(data.preferences)}
                </div>
              </div>

              <!-- Section 4: Decisions & Agreements -->
              <div style="margin-bottom: 20px;">
                <div style="display: flex; align-items: center; margin-bottom: 8px;">
                  <span style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #7B1E3A;">🤝 Decisions &amp; Agreements</span>
                </div>
                <div style="background-color: #FDFBF7; border-left: 3px solid #D8A7B1; padding: 12px 16px; border-radius: 0 6px 6px 0; font-size: 14px;">
                  ${formatContentToHtml(data.decisions)}
                </div>
              </div>

              <!-- Section 5: Final Outcome -->
              <div style="margin-bottom: 24px;">
                <div style="display: flex; align-items: center; margin-bottom: 8px;">
                  <span style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #7B1E3A;">🏁 Final Outcome &amp; Recommended Next Steps</span>
                </div>
                <div style="background-color: #FDF4F6; border-left: 3px solid #7B1E3A; padding: 12px 16px; border-radius: 0 6px 6px 0; font-size: 14px; color: #561127;">
                  ${formatContentToHtml(data.outcome)}
                </div>
              </div>

              <!-- Action Button -->
              <div style="text-align: center; margin-top: 30px; margin-bottom: 10px;">
                ${data.truncated ? '<p>This summary covers recent messages. Older messages or parts of long messages were omitted.</p>' : ''}
                <a href="${escapeHtml(inboxUrl)}" target="_blank" style="display: inline-block; background-color: #7B1E3A; color: #FFFFFF; font-size: 14px; font-weight: 600; text-decoration: none; padding: 12px 28px; border-radius: 6px; box-shadow: 0 2px 4px rgba(123, 30, 58, 0.2);">Open Conversation in Seivio Inbox →</a>
              </div>

            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color: #FAF5EE; padding: 16px 30px; text-align: center; border-top: 1px solid #EADBCE; font-size: 12px; color: #8C7E7E;">
              Generated automatically by Seivio WhatsApp CRM AI Assistant.
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

export function renderConversationSummaryPlainText(
  data: ConversationSummaryData,
  siteUrl: string = 'https://crm.example.com',
): string {
  const inboxUrl = new URL(conversationHref(data.conversationId), siteUrl).href

  return `[SEIVIO CRM] NEW CONVERSATION SUMMARY
==================================================
Customer: ${data.customerName} (${data.customerPhone})
Finished: ${data.finishedAt}
Trigger: ${data.trigger}
Messages: ${data.turnCount} turns
${data.truncated ? 'This summary covers recent messages. Older messages or parts of long messages were omitted.\n' : ''}

1. CUSTOMER REQUIREMENTS:
${data.requirements}

2. QUESTIONS ASKED:
${data.questions.map((q) => `• ${q}`).join('\n')}

3. PREFERENCES & CONSTRAINTS:
${data.preferences}

4. DECISIONS & AGREEMENTS:
${data.decisions}

5. FINAL OUTCOME & NEXT STEPS:
${data.outcome}

View full chat in Seivio Inbox:
${inboxUrl}
`
}
