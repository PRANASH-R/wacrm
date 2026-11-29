# Foundation Phase 0 staging verification

Use a separate Supabase project and restricted Meta, AI and SMTP credentials. Configure an approved WhatsApp test number and an SMTP inbox owned by the test team. Seed two accounts with distinct synthetic users and a uniquely named conversation in the first account. Set the application site URL to the exact staging origin.

## Migrations and media cutover

Run the migrations workflow against disposable Postgres. It checks both a clean replay and an upgrade from migration 060 with a retained attachment reference. In staging, take a backup and apply the migrations and compatible app build in the same maintenance window. Pause old senders while the bucket changes. New chat uploads use private Storage, and the inbox sends their bytes to Meta and uses the returned media ID. Keep public template samples in `flow-media` and verify one older template too.

Check retained attachments through the app and reject anonymous and cross-account downloads. Purge any CDN or reverse-proxy cache that served old Storage public URLs. If purge is unavailable, wait for the configured cache TTL and verify representative old URLs from an unauthenticated session before reopening service. Copies already downloaded by prior recipients cannot be revoked. Keep the bucket private during rollback.

## Summary worker and SMTP

Schedule `GET /api/summaries/cron` every minute with the existing `x-cron-secret` header. Keep the automation and flow schedules. Verify the summaries endpoint gives 401 with a wrong secret and reports job outcomes with valid credentials.

An enabled per-account config opts into idle emails. An absent account row can still use server SMTP settings for manual and handoff sends. A disabled account row opts out. Account recipient overrides take precedence, followed by the owner's profile address. Set both `SMTP_FALLBACK_ACCOUNT_ID` and `SMTP_TO` only to permit a server-level fallback for that account. Require TLS with a valid certificate. The default ports are 465 and 587. Use `SMTP_ALLOWED_PORTS` to set explicit submission ports and `SMTP_ALLOWED_HOSTS` to allow exact operator-approved private hosts. Restrict network egress from the worker at the deployment layer as well.

Validate manual enqueue, an AI handoff and an idle conversation with at least 60 messages. Trigger the same snapshot twice and verify one job ID and one message in the test inbox. Add a new message while generation is underway and verify it appears in a later job. Verify a temporary relay failure retries and records an attempt, and a permanent rejection requires operator review. If a delivery lease expires or the relay disconnects at an uncertain point, compare the persisted Message-ID with relay logs before any manual replay. SMTP acceptance does not guarantee inbox delivery.

## Browser checks

Install the pinned packages with `npm ci` and the Chromium browser with `npx playwright install chromium`. Set these variables in the test runner's environment, using only isolated staging credentials.

- `FOUNDATION_STAGING_URL`
- `FOUNDATION_MEMBER_EMAIL` and `FOUNDATION_MEMBER_PASSWORD`
- `FOUNDATION_OUTSIDER_EMAIL` and `FOUNDATION_OUTSIDER_PASSWORD`
- `FOUNDATION_CONVERSATION_NAME` and `FOUNDATION_ATTACHMENT_PATH`, using a retained attachment in the first tenant
- `FOUNDATION_OLD_MEDIA_URL`, its previous public Supabase URL
- `FOUNDATION_EMAIL_LINK`, the conversation link extracted from the test inbox

Run `npx playwright test -c playwright.foundation.config.ts`. Then use the owner dashboard to invite a synthetic agent and confirm the agent can sign in, open the retained attachment and send one approved test attachment to the staging WhatsApp number. Recheck the launch after a worker restart and confirm terminal jobs are visible in the service-side job table without displaying transcripts or credentials in logs. A staged release requires these checks and the production build to pass.
