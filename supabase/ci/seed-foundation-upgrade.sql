DO $$
DECLARE
  fixture_user uuid := '20000000-0000-0000-0000-000000000001';
  fixture_contact uuid := '20000000-0000-0000-0000-000000000002';
  fixture_conversation uuid := '20000000-0000-0000-0000-000000000003';
  fixture_account uuid;
  fixture_path text;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (fixture_user, 'upgrade@example.test');
  SELECT account_id INTO STRICT fixture_account FROM public.profiles WHERE user_id = fixture_user;
  INSERT INTO public.contacts (id, user_id, account_id, phone)
  VALUES (fixture_contact, fixture_user, fixture_account, '15550000001');
  INSERT INTO public.conversations (id, contact_id, user_id, account_id)
  VALUES (fixture_conversation, fixture_contact, fixture_user, fixture_account);
  fixture_path := 'account-' || fixture_account || '/test.png';
  INSERT INTO storage.objects (bucket_id, name) VALUES ('chat-media', fixture_path);
  INSERT INTO public.messages (conversation_id, sender_type, content_type, media_url)
  VALUES (fixture_conversation, 'customer', 'image',
    'https://storage.example.test/storage/v1/object/public/chat-media/' || fixture_path);
END
$$;
