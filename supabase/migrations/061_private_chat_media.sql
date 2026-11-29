-- Preserve stored objects and replace message references before closing public access.
UPDATE public.messages AS m
SET media_url = '/api/chat-media/' || o.name
FROM storage.objects AS o, public.conversations AS c
WHERE o.bucket_id = 'chat-media'
  AND c.id = m.conversation_id
  AND left(o.name, length('account-' || c.account_id || '/')) = 'account-' || c.account_id || '/'
  AND m.media_url ~ '^https?://[^/]+/storage/v1/object/public/chat-media/'
  AND substring(m.media_url FROM '/storage/v1/object/public/chat-media/(.*)$') = o.name;

UPDATE storage.buckets SET public = false WHERE id = 'chat-media';
DROP POLICY IF EXISTS "Chat media is publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Members can read chat media" ON storage.objects;
DROP POLICY IF EXISTS "Members can update chat media" ON storage.objects;
DROP POLICY IF EXISTS "Members can delete chat media" ON storage.objects;

-- Browser upload is still allowed by the existing agent-scoped INSERT policy.
-- Downloads and cleanup now go through the app so account membership alone
-- cannot bypass the message/draft checks.
CREATE INDEX IF NOT EXISTS idx_messages_private_media_url
  ON public.messages (media_url) WHERE media_url IS NOT NULL;

CREATE FUNCTION public.can_discard_chat_upload(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM storage.objects o
    JOIN public.profiles p ON p.user_id = auth.uid() AND public.is_account_member(p.account_id, 'agent')
    WHERE o.bucket_id = 'chat-media' AND o.name = p_path AND o.owner_id = auth.uid()::text
      AND left(o.name, length('account-' || p.account_id || '/')) = 'account-' || p.account_id || '/'
      AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.media_url = '/api/chat-media/' || o.name)
      AND NOT EXISTS (SELECT 1 FROM public.message_templates t
        WHERE right(t.header_media_url, length('/chat-media/' || o.name)) = '/chat-media/' || o.name)
  )
$$;
REVOKE ALL ON FUNCTION public.can_discard_chat_upload(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_discard_chat_upload(text) TO authenticated;
