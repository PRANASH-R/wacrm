import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { chatMediaHref, CHAT_MEDIA_BUCKET, isAccountChatMedia } from '@/lib/media/chat-media'
import { mediaProxyHeaders } from '@/lib/media/proxy-response-headers'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export async function GET(request: Request, { params }: { params: Promise<{ object: string[] }> }) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()
    const limit = checkRateLimit(`chat-media:${userId}`, RATE_LIMITS.whatsappMedia)
    if (!limit.success) return rateLimitResponse(limit)
    const path = (await params).object.join('/')
    if (!isAccountChatMedia(path, accountId)) return new Response(null, { status: 404 })

    const { data: message, error } = await supabase.from('messages')
      .select('id, conversations!inner(account_id)')
      .eq('conversations.account_id', accountId)
      .eq('media_url', chatMediaHref(path))
      .limit(1)
      .maybeSingle()
    if (error) throw error
    if (!message) {
      const origin = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')
      if (!origin) return new Response(null, { status: 404 })
      const { data: template, error: templateError } = await supabase.from('message_templates')
        .select('id').eq('account_id', accountId)
        .eq('header_media_url', `${origin}/storage/v1/object/public/chat-media/${path}`)
        .limit(1).maybeSingle()
      if (templateError) throw templateError
      if (!template) return new Response(null, { status: 404 })
    }

    const { data, error: storageError } = await supabaseAdmin().storage
      .from(CHAT_MEDIA_BUCKET).download(path)
    if (storageError || !data) return new Response(null, { status: 404 })

    const headers = new Headers(mediaProxyHeaders('attachment', data.type))
    headers.set('Cache-Control', 'private, no-store')

    // Media elements can seek with a single HTTP byte range.
    const range = request.headers.get('range')
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      const start = match?.[1] ? Number(match[1]) : Math.max(0, data.size - Number(match?.[2]))
      const end = match?.[1] && match[2] ? Math.min(Number(match[2]), data.size - 1) : data.size - 1
      if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start > end) {
        headers.set('Content-Range', `bytes */${data.size}`)
        return new Response(null, { status: 416, headers })
      }
      headers.set('Content-Range', `bytes ${start}-${end}/${data.size}`)
      headers.set('Accept-Ranges', 'bytes')
      headers.set('Content-Length', String(end - start + 1))
      return new Response(data.slice(start, end + 1), { status: 206, headers })
    }
    headers.set('Accept-Ranges', 'bytes')
    headers.set('Content-Length', String(data.size))
    return new Response(data, { headers })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ object: string[] }> }) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const path = (await params).object.join('/')
    if (!isAccountChatMedia(path, accountId)) return new Response(null, { status: 404 })
    const { data: allowed, error } = await supabase.rpc('can_discard_chat_upload', { p_path: path })
    if (error) throw error
    if (!allowed) return new Response(null, { status: 404 })
    const { error: removalError } = await supabaseAdmin().storage.from(CHAT_MEDIA_BUCKET).remove([path])
    if (removalError) throw removalError
    return new Response(null, { status: 204 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
