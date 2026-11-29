import { describe, expect, it } from 'vitest'
import { parseStructuredSummary } from './summarizer'

describe('parseStructuredSummary', () => {
  it('parses standard 5-part AI summary output', () => {
    const raw = `
### 1. Customer Requirements
Customer wants size 9 Velvet Espresso Chelsea boots and checked in-store availability.

### 2. Questions Asked
- Are the boots in stock in size 9?
- Are they water-resistant?
- What is the return policy?

### 3. Preferences & Constraints
- Specific color: Velvet Espresso
- Preferred location: Downtown store
- Time constraint: Pickup today by 4 PM

### 4. Decisions & Agreements
- Agreed to in-store hold under name Sarah Jenkins.
- Customer will pick up in person rather than ordering online.

### 5. Final Outcome & Recommended Next Steps
- Reserved 1 pair of Size 9 boots at Downtown branch until 5 PM today.
- Floor staff should place item behind the counter.
`
    const parsed = parseStructuredSummary(raw)

    expect(parsed.requirements).toContain('Velvet Espresso Chelsea boots')
    expect(parsed.questions).toHaveLength(3)
    expect(parsed.questions[0]).toBe('Are the boots in stock in size 9?')
    expect(parsed.questions[1]).toBe('Are they water-resistant?')
    expect(parsed.preferences).toContain('Downtown store')
    expect(parsed.decisions).toContain('Sarah Jenkins')
    expect(parsed.outcome).toContain('Downtown branch until 5 PM today')
  })

  it('handles variations in markdown headers and numbering', () => {
    const raw = `
1. Customer Requirements:
Looking for bulk order discounts on cotton t-shirts.

2. Questions Asked:
• Can you deliver 100 units by Friday?
• Do you offer custom embroidery?

3. Preferences & Constraints:
Needs black and navy colors only.

4. Key Decisions & Agreements:
Provided quote of $850. Customer agreed to send logo file.

5. Final Outcome:
Awaiting vector logo file to generate digital proof.
`
    const parsed = parseStructuredSummary(raw)

    expect(parsed.requirements).toContain('bulk order discounts')
    expect(parsed.questions).toHaveLength(2)
    expect(parsed.questions[0]).toBe('Can you deliver 100 units by Friday?')
    expect(parsed.preferences).toContain('black and navy')
    expect(parsed.decisions).toContain('$850')
    expect(parsed.outcome).toContain('Awaiting vector logo file')
  })

  it('falls back gracefully if headings are missing', () => {
    const raw = 'The customer called asking for directions to the showroom. We guided them.'
    const parsed = parseStructuredSummary(raw)

    expect(parsed.requirements).toBe(raw)
    expect(parsed.questions).toHaveLength(0)
    expect(parsed.outcome).toBe('No outcome was identified.')
  })
})
