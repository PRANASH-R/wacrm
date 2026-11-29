ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'summary'));

-- Credential rows, including ciphertext, are available to server routes only.
REVOKE ALL ON public.smtp_configs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.smtp_configs TO service_role;

ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_summary_account_key UNIQUE (account_id, id);

CREATE TABLE public.conversation_summary_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  first_message_id uuid NOT NULL,
  watermark_id uuid NOT NULL,
  watermark_at timestamptz NOT NULL,
  captured_activity_at timestamptz NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('manual', 'handoff', 'idle', 'closed')),
  transcript jsonb NOT NULL CHECK (jsonb_typeof(transcript) = 'array'),
  truncated boolean NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (
    state IN ('queued', 'generating', 'delivering', 'accepted', 'failed', 'ambiguous')
  ),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  generated_summary jsonb,
  message_id text,
  last_error text,
  CONSTRAINT summary_job_tenant_fk FOREIGN KEY (account_id, conversation_id)
    REFERENCES public.conversations (account_id, id) ON DELETE CASCADE,
  UNIQUE (account_id, conversation_id, watermark_id)
);

ALTER TABLE public.conversation_summary_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conversation_summary_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversation_summary_jobs TO service_role;
CREATE INDEX summary_jobs_ready ON public.conversation_summary_jobs (available_at, id)
  WHERE state IN ('queued', 'generating');
CREATE INDEX summary_jobs_active_leases ON public.conversation_summary_jobs (lease_until)
  WHERE state IN ('generating', 'delivering');
CREATE INDEX messages_summary_watermark ON public.messages (conversation_id, created_at DESC, id DESC);

CREATE TABLE public.conversation_summary_attempts (
  job_id uuid NOT NULL REFERENCES public.conversation_summary_jobs(id) ON DELETE CASCADE,
  attempt integer NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  delivery_started_at timestamptz,
  finished_at timestamptz,
  outcome text,
  PRIMARY KEY (job_id, attempt)
);
ALTER TABLE public.conversation_summary_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conversation_summary_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.conversation_summary_attempts TO service_role;

CREATE FUNCTION public.record_summary_attempt()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.attempts > OLD.attempts THEN
    UPDATE public.conversation_summary_attempts
    SET finished_at = now(), outcome = 'generation_lease_expired'
    WHERE job_id = NEW.id AND attempt = OLD.attempts AND finished_at IS NULL;
    INSERT INTO public.conversation_summary_attempts (job_id, attempt)
    VALUES (NEW.id, NEW.attempts);
  ELSIF NEW.state = 'delivering' THEN
    UPDATE public.conversation_summary_attempts SET delivery_started_at = now()
    WHERE job_id = NEW.id AND attempt = NEW.attempts;
  ELSIF NEW.state IN ('queued', 'accepted', 'failed', 'ambiguous') THEN
    UPDATE public.conversation_summary_attempts
    SET finished_at = now(), outcome = CASE WHEN NEW.state = 'queued' THEN 'retry' ELSE NEW.state END
    WHERE job_id = NEW.id AND attempt = NEW.attempts;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.record_summary_attempt() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER record_summary_attempt AFTER UPDATE OF state, attempts ON public.conversation_summary_jobs
FOR EACH ROW EXECUTE FUNCTION public.record_summary_attempt();

CREATE FUNCTION public.enqueue_conversation_summary(p_account uuid, p_conversation uuid, p_trigger text)
RETURNS uuid LANGUAGE sql SET search_path = '' AS $$
  WITH recent AS MATERIALIZED (
    SELECT m.id, m.created_at, m.sender_type, m.content_type,
           left(m.content_text, 600) AS content_text,
           length(m.content_text) > 600 AS clipped,
           left(m.interactive_reply_id, 120) AS interactive_reply_id
    FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.account_id = p_account AND c.id = p_conversation AND m.created_at IS NOT NULL
    ORDER BY m.created_at DESC, m.id DESC LIMIT 121
  ), bounded AS MATERIALIZED (
    SELECT * FROM recent ORDER BY created_at DESC, id DESC LIMIT 120
  ), inserted AS (
    INSERT INTO public.conversation_summary_jobs (
      account_id, conversation_id, trigger, transcript, first_message_id,
      watermark_id, watermark_at, captured_activity_at, truncated
    )
    SELECT p_account, p_conversation, p_trigger,
      (SELECT jsonb_agg(b ORDER BY b.created_at, b.id) FROM bounded b),
      (SELECT id FROM bounded ORDER BY created_at, id LIMIT 1),
      latest.id, latest.created_at,
      greatest(c.last_message_at, latest.created_at),
      (SELECT count(*) > 120 OR coalesce(bool_or(clipped), false) FROM recent)
    FROM (SELECT * FROM bounded ORDER BY created_at DESC, id DESC LIMIT 1) latest
    JOIN public.conversations c ON c.id = p_conversation AND c.account_id = p_account
    WHERE p_trigger = 'manual' OR c.ai_reply_count > 0 OR p_trigger = 'handoff'
    ON CONFLICT (account_id, conversation_id, watermark_id) DO UPDATE
      SET watermark_id = excluded.watermark_id
    RETURNING id
  )
  SELECT id FROM inserted
$$;

CREATE FUNCTION public.enqueue_idle_conversation_summaries(p_limit integer)
RETURNS integer LANGUAGE sql SET search_path = '' AS $$
  WITH candidates AS MATERIALIZED (
    SELECT c.account_id, c.id
    FROM public.conversations c
    JOIN public.smtp_configs s ON s.account_id = c.account_id AND s.is_enabled
    CROSS JOIN LATERAL (
      SELECT m.id FROM public.messages m WHERE m.conversation_id = c.id AND m.created_at IS NOT NULL
      ORDER BY m.created_at DESC, m.id DESC LIMIT 1
    ) latest
    WHERE c.ai_reply_count > 0
      AND c.last_message_at <= now() - make_interval(mins => s.idle_timeout_minutes)
      AND (c.ai_summary_sent_at IS NULL OR c.last_message_at > c.ai_summary_sent_at OR EXISTS (
        SELECT 1 FROM public.conversation_summary_jobs previous
        WHERE previous.account_id = c.account_id AND previous.conversation_id = c.id
          AND previous.state = 'accepted'
      ))
      AND NOT EXISTS (
        SELECT 1 FROM public.conversation_summary_jobs j
        WHERE j.account_id = c.account_id AND j.conversation_id = c.id AND j.watermark_id = latest.id
      )
    ORDER BY c.last_message_at, c.id
    LIMIT greatest(0, least(p_limit, 50))
  )
  SELECT count(public.enqueue_conversation_summary(account_id, id, 'idle'))::integer
  FROM candidates
$$;

CREATE FUNCTION public.claim_conversation_summary_job()
RETURNS SETOF public.conversation_summary_jobs LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  WITH expired AS (
    SELECT id FROM public.conversation_summary_jobs
    WHERE lease_until <= now()
      AND (state = 'delivering' OR (state = 'generating' AND attempts >= 5))
    ORDER BY lease_until LIMIT 50 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.conversation_summary_jobs j
  SET state = CASE WHEN state = 'delivering' THEN 'ambiguous' ELSE 'failed' END,
      last_error = CASE WHEN state = 'delivering' THEN 'SMTP acceptance unknown after lease expiry'
                        ELSE 'Generation lease expired after final attempt' END,
      lease_token = NULL, lease_until = NULL
  FROM expired WHERE expired.id = j.id;

  RETURN QUERY
  WITH next_job AS (
    SELECT id FROM public.conversation_summary_jobs
    WHERE attempts < 5 AND (
      (state = 'queued' AND available_at <= now())
      OR (state = 'generating' AND lease_until <= now())
    )
    ORDER BY available_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.conversation_summary_jobs j
  SET state = 'generating', attempts = j.attempts + 1,
      lease_token = gen_random_uuid(), lease_until = now() + interval '3 minutes'
  FROM next_job WHERE j.id = next_job.id RETURNING j.*;
END
$$;

CREATE FUNCTION public.accept_conversation_summary_job(p_job uuid, p_lease uuid, p_message_id text)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE accepted public.conversation_summary_jobs;
BEGIN
  UPDATE public.conversation_summary_jobs
  SET state = 'accepted', message_id = p_message_id, last_error = NULL,
      lease_token = NULL, lease_until = NULL, transcript = '[]'
  WHERE id = p_job AND lease_token = p_lease AND state = 'delivering'
  RETURNING * INTO accepted;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.conversations
  SET ai_summary_sent_at = accepted.captured_activity_at,
      ai_last_summary = accepted.generated_summary->>'fullSummaryText'
  WHERE id = accepted.conversation_id AND account_id = accepted.account_id
    AND (ai_summary_sent_at IS NULL OR ai_summary_sent_at <= accepted.captured_activity_at);
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION public.enqueue_conversation_summary(uuid, uuid, text),
  public.enqueue_idle_conversation_summaries(integer), public.claim_conversation_summary_job(),
  public.accept_conversation_summary_job(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_conversation_summary(uuid, uuid, text),
  public.enqueue_idle_conversation_summaries(integer), public.claim_conversation_summary_job(),
  public.accept_conversation_summary_job(uuid, uuid, text) TO service_role;
