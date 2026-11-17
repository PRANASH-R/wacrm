-- ============================================================
-- 060_smtp_and_ai_summary.sql — SMTP settings & AI conversation summaries
--
-- Enables accounts to configure their own SMTP email credentials
-- (or fall back to server-level env vars) and records when customer
-- AI conversations are summarized and emailed to the shop owner.
--
-- What this migration does:
--   1. Creates `smtp_configs` table with account tenancy, storing host,
--      port, security mode, sender details, custom recipient override,
--      idle timeout, and AES-256-GCM-encrypted SMTP password.
--   2. Adds RLS policies so viewers can inspect status while only
--      admin+ can manage credentials.
--   3. Adds `ai_summary_sent_at` and `ai_last_summary` to `conversations`
--      so completed AI conversations can be tracked and idempotently
--      summarized without duplicate emails.
--   4. Adds a partial index on conversations for the idle conversation
--      summary sweep.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS smtp_configs (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id           UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  host                 TEXT NOT NULL,
  port                 INTEGER NOT NULL DEFAULT 587,
  secure               BOOLEAN NOT NULL DEFAULT false,
  username             TEXT,
  password             TEXT, -- AES-256-GCM-encrypted using server ENCRYPTION_KEY
  from_name            TEXT,
  from_email           TEXT NOT NULL,
  to_email             TEXT, -- Shop owner recipient override; falls back to account owner's profile email
  is_enabled           BOOLEAN NOT NULL DEFAULT false,
  idle_timeout_minutes INTEGER NOT NULL DEFAULT 15,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT smtp_configs_account_unique UNIQUE (account_id)
);

CREATE INDEX IF NOT EXISTS idx_smtp_configs_account_id
  ON smtp_configs (account_id);

ALTER TABLE smtp_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS smtp_configs_select ON smtp_configs;
CREATE POLICY smtp_configs_select ON smtp_configs FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS smtp_configs_insert ON smtp_configs;
CREATE POLICY smtp_configs_insert ON smtp_configs FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS smtp_configs_update ON smtp_configs;
CREATE POLICY smtp_configs_update ON smtp_configs FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS smtp_configs_delete ON smtp_configs;
CREATE POLICY smtp_configs_delete ON smtp_configs FOR DELETE
  USING (is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_smtp_configs_updated_at ON smtp_configs;
CREATE TRIGGER set_smtp_configs_updated_at
  BEFORE UPDATE ON smtp_configs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- Tracking on `conversations`
-- ============================================================
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_summary_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ai_last_summary TEXT;

CREATE INDEX IF NOT EXISTS idx_conversations_ai_summary_sweep
  ON conversations (account_id, last_message_at, ai_summary_sent_at)
  WHERE ai_reply_count > 0;

-- ============================================================
-- Update redeem_invitation to guard smtp_configs
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM smtp_configs WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

