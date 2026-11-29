export const CHAT_MEDIA_BUCKET = 'chat-media'
export const CHAT_MEDIA_PREFIX = '/api/chat-media/'

const objectPath = /^account-[a-f0-9-]+\/(?:inbound\/)?[a-zA-Z0-9_-]+\.[a-zA-Z0-9]{1,16}$/

export function chatMediaHref(path: string): string {
  return CHAT_MEDIA_PREFIX + path
}

export function chatMediaPath(url: string, storageOrigin?: string): string | null {
  let path: string
  if (url.startsWith(CHAT_MEDIA_PREFIX)) {
    path = url.slice(CHAT_MEDIA_PREFIX.length)
  } else {
    if (!storageOrigin) return null
    const prefix = storageOrigin.replace(/\/$/, '') + '/storage/v1/object/public/chat-media/'
    if (!url.startsWith(prefix)) return null
    path = url.slice(prefix.length)
  }
  return objectPath.test(path) ? path : null
}

export function isAccountChatMedia(path: string, accountId: string): boolean {
  return objectPath.test(path) && path.startsWith(`account-${accountId}/`)
}

export function chatMediaDisplayUrl(url: string): string {
  const path = chatMediaPath(url, process.env.NEXT_PUBLIC_SUPABASE_URL)
  return path ? chatMediaHref(path) : url
}
