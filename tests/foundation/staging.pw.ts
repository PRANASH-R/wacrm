import { expect, test, type Page } from '@playwright/test'

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name} to run against the isolated Foundation staging environment`)
  return value
}

const staging = new URL(required('FOUNDATION_STAGING_URL'))
if (staging.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(staging.hostname)) {
  throw new Error('Foundation staging must use HTTPS or local loopback')
}
const attachment = required('FOUNDATION_ATTACHMENT_PATH')
if (!attachment.startsWith('/api/chat-media/')) throw new Error('Use a private CRM attachment path')
const emailLink = new URL(required('FOUNDATION_EMAIL_LINK'))
if (emailLink.origin !== staging.origin || emailLink.pathname !== '/inbox' || !emailLink.searchParams.get('c')) {
  throw new Error('Use the link extracted from a summary email sent by this staging deployment')
}
const conversationName = required('FOUNDATION_CONVERSATION_NAME')

async function signIn(page: Page, prefix: 'MEMBER' | 'OUTSIDER') {
  await page.locator('#email').fill(required(`FOUNDATION_${prefix}_EMAIL`))
  await page.locator('#password').fill(required(`FOUNDATION_${prefix}_PASSWORD`))
  await page.locator('form button[type="submit"]').click()
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/)
}

test('anonymous visitors cannot read a private attachment', async ({ request }) => {
  expect((await request.get(attachment)).status()).toBe(401)
  const oldUrl = new URL(required('FOUNDATION_OLD_MEDIA_URL'))
  expect(oldUrl.pathname).toContain('/storage/v1/object/public/chat-media/')
  expect((await request.get(oldUrl.href)).ok()).toBe(false)
})

test('a member follows a real email link through sign-in and can read private media', async ({ page }) => {
  await page.goto(emailLink.href)
  await expect(page).toHaveURL(/\/login\?c=/)
  await signIn(page, 'MEMBER')
  await expect(page).toHaveURL(emailLink.href)
  await expect(page.getByText(conversationName, { exact: true }).first()).toBeVisible()
  const media = await page.request.get(attachment)
  expect(media.status()).toBe(200)
  expect(media.headers()['cache-control']).toContain('no-store')
  expect((await page.request.get(attachment, { headers: { Range: 'bytes=0-0' } })).status()).toBe(206)
})

test('a different tenant cannot open the conversation or download its media', async ({ page }) => {
  await page.goto(emailLink.href)
  await signIn(page, 'OUTSIDER')
  await expect(page.getByText(conversationName, { exact: true })).toHaveCount(0)
  expect((await page.request.get(attachment)).status()).toBe(404)
})
