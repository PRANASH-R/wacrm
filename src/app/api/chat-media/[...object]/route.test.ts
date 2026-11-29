import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

const h = vi.hoisted(() => ({
  account: vi.fn(),
  download: vi.fn(),
  message: vi.fn(),
}))
vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: h.account,
  toErrorResponse: () => new Response(null, { status: 401 }),
}))
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({ storage: { from: () => ({ download: h.download }) } }),
}))

const path = 'account-abc/1234-photo.png'
const params = { params: Promise.resolve({ object: path.split('/') }) }
const request = (headers?: HeadersInit) => new Request('https://stage.example/api/chat-media/' + path, { headers })

beforeEach(() => {
  vi.resetAllMocks()
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(), maybeSingle: h.message,
  }
  h.account.mockResolvedValue({ accountId: 'abc', supabase: { from: () => query } })
  h.message.mockResolvedValue({ data: { id: 'allowed' } })
  h.download.mockResolvedValue({ data: new Blob(['abc'], { type: 'image/png' }) })
})

describe('private chat media', () => {
  it('rejects requests without a session', async () => {
    h.account.mockRejectedValue(new Error('Unauthorized'))
    expect((await GET(request(), params)).status).toBe(401)
    expect(h.download).not.toHaveBeenCalled()
  })

  it('rejects a different account before reading storage', async () => {
    h.account.mockResolvedValue({ accountId: 'other' })
    expect((await GET(request(), params)).status).toBe(404)
    expect(h.download).not.toHaveBeenCalled()
  })

  it('serves a range through authenticated, non-cached access', async () => {
    const response = await GET(request({ Range: 'bytes=1-2' }), params)
    expect(response.status).toBe(206)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('content-range')).toBe('bytes 1-2/3')
    expect(await response.text()).toBe('bc')
  })
})
