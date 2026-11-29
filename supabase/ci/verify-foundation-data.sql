DO $$
DECLARE
  fixture_user uuid := gen_random_uuid();
  account uuid;
  contact uuid;
  conversation uuid;
  watermark uuid;
  summary_job uuid;
  claimed public.conversation_summary_jobs;
BEGIN
  IF EXISTS (SELECT 1 FROM auth.users WHERE email = 'upgrade@example.test') AND NOT EXISTS (
    SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.id = '20000000-0000-0000-0000-000000000003'
      AND m.media_url = '/api/chat-media/account-' || c.account_id || '/test.png'
  ) THEN
    RAISE EXCEPTION 'legacy attachment was not migrated';
  END IF;

  INSERT INTO auth.users (id, email) VALUES (fixture_user, fixture_user || '@example.test');
  SELECT account_id INTO STRICT account FROM public.profiles WHERE user_id = fixture_user;
  INSERT INTO public.contacts (user_id, account_id, phone)
  VALUES (fixture_user, account, '15550000002') RETURNING id INTO contact;
  INSERT INTO public.conversations (user_id, account_id, contact_id)
  VALUES (fixture_user, account, contact) RETURNING id INTO conversation;
  INSERT INTO public.messages (conversation_id, sender_type, content_text, created_at)
  SELECT conversation, 'customer', 'Message ' || i, now() + i * interval '1 second'
  FROM generate_series(1, 120) AS g(i);
  SELECT id INTO STRICT watermark FROM public.messages WHERE conversation_id = conversation
    ORDER BY created_at DESC, id DESC LIMIT 1;

  IF public.enqueue_conversation_summary(gen_random_uuid(), conversation, 'manual') IS NOT NULL THEN
    RAISE EXCEPTION 'cross-account enqueue succeeded';
  END IF;
  summary_job := public.enqueue_conversation_summary(account, conversation, 'handoff');
  IF summary_job IS NULL OR public.enqueue_conversation_summary(account, conversation, 'manual') <> summary_job THEN
    RAISE EXCEPTION 'duplicate triggers did not converge';
  END IF;
  SELECT * INTO STRICT claimed FROM public.claim_conversation_summary_job();
  IF claimed.watermark_id <> watermark OR claimed.transcript->119->>'content_text' <> 'Message 120'
     OR EXISTS (SELECT 1 FROM public.claim_conversation_summary_job()) THEN
    RAISE EXCEPTION 'incorrect snapshot or duplicate lease';
  END IF;

  INSERT INTO public.messages (conversation_id, sender_type, content_text, created_at)
  VALUES (conversation, 'customer', 'New decision', now() + interval '121 seconds');
  UPDATE public.conversation_summary_jobs
  SET lease_until = now() - interval '1 second' WHERE id = summary_job;
  SELECT * INTO STRICT claimed FROM public.claim_conversation_summary_job();
  IF claimed.attempts <> 2 OR claimed.watermark_id <> watermark THEN
    RAISE EXCEPTION 'claim did not recover the original immutable snapshot';
  END IF;
  UPDATE public.conversation_summary_jobs SET state = 'delivering' WHERE id = summary_job;
  IF NOT public.accept_conversation_summary_job(summary_job, claimed.lease_token, '<test@example.test>') THEN
    RAISE EXCEPTION 'SMTP acceptance did not update the leased job';
  END IF;
  IF public.enqueue_conversation_summary(account, conversation, 'manual') IS NOT DISTINCT FROM summary_job THEN
    RAISE EXCEPTION 'new message was skipped when the earlier summary completed';
  END IF;
  SELECT * INTO STRICT claimed FROM public.claim_conversation_summary_job();
  UPDATE public.conversation_summary_jobs SET state = 'delivering', lease_until = now() - interval '1 second'
  WHERE id = claimed.id;
  PERFORM id FROM public.claim_conversation_summary_job();
  IF FOUND THEN
    RAISE EXCEPTION 'expired delivery was incorrectly reclaimed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.conversation_summary_jobs WHERE id = claimed.id AND state = 'ambiguous') THEN
    RAISE EXCEPTION 'expired delivery was not quarantined';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.conversation_summary_attempts
    WHERE job_id = claimed.id AND outcome = 'ambiguous' AND delivery_started_at IS NOT NULL) THEN
    RAISE EXCEPTION 'delivery attempt history missing';
  END IF;

  -- Roll back the fixture and its account together. The account owns a
  -- restrictive foreign key to the auth user, so a user-only delete fails.
  RAISE SQLSTATE 'PZ001' USING MESSAGE = 'Foundation assertions passed';
EXCEPTION
  WHEN SQLSTATE 'PZ001' THEN
    RAISE NOTICE 'Foundation data assertions passed';
END
$$;
