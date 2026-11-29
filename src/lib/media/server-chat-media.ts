import { supabaseAdmin } from '@/lib/automations/admin-client'
import { CHAT_MEDIA_BUCKET, chatMediaPath, isAccountChatMedia } from './chat-media'

export async function resolveLegacyChatLink(link: string, accountId?: string): Promise<string> {
  const path = chatMediaPath(link, process.env.NEXT_PUBLIC_SUPABASE_URL)
  if (!path) return link
  if (!accountId || !isAccountChatMedia(path, accountId)) {
    throw new Error('Template attachment is outside this account')
  }
  const { data, error } = await supabaseAdmin().storage.from(CHAT_MEDIA_BUCKET).createSignedUrl(path, 300)
  if (error || !data) throw new Error('Template attachment is unavailable')
  return data.signedUrl
}
