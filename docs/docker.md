# Running with Docker

The repo ships a multi-stage `Dockerfile` (Next.js standalone output,
runs as a non-root user) and a `docker-compose.yml` with a single
`app` service. Supabase is external — point the app at your hosted
(or self-hosted) Supabase project via env vars; no database container
is included.

## Quick start

1. Copy the env template and fill it in:

   ```bash
   cp .env.local.example .env.local
   ```

2. Build and start (the `--env-file` flag is required — Compose only
   reads `.env` by default for `${VAR}` substitution, and this project
   keeps its config in `.env.local`):

   ```bash
   docker compose --env-file .env.local up --build -d
   ```

3. The app is served on [http://localhost:3000](http://localhost:3000)
   (publish it elsewhere with `HOST_PORT=8080` in `.env.local`).

> Use `HOST_PORT`, not `PORT`, to move the published port. `PORT` is
> what the server listens on _inside_ the container, and `env_file`
> would inject it there — leaving the app on a port the mapping and
> the healthcheck don't target. Compose pins it to 3000 for that
> reason.

## Build-time vs runtime variables

- `NEXT_PUBLIC_*` variables are **inlined into the client bundle at
  build time**. They are passed as Docker build args by
  `docker-compose.yml`. If you change any of them, rebuild:
  `docker compose --env-file .env.local up --build -d`. This includes
  `NEXT_PUBLIC_APP_LOCALE` (`en | ko | pt | es`), so the UI language is
  fixed per image.
- Everything else (`SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`,
  `META_APP_SECRET`, …) is read at **runtime** from `.env.local` via
  `env_file` and is never baked into the image — safe to change with
  just a container restart.

## Plain Docker (no Compose)

```bash
docker build \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co \
  --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key \
  --build-arg NEXT_PUBLIC_SITE_URL=https://crm.example.com \
  -t Seivio .

docker run -d --env-file .env.local -e PORT=3000 -p 3000:3000 Seivio
```

## Notes

- Database migrations under `supabase/` are **not** run by the
  container — apply them with the Supabase CLI as described in the
  README. Coordinate the `061` private-media cutover with the matching
  image, and verify `062` before scheduling the summary worker. See the
  [Foundation staging checklist](./foundation-staging.md).
- Received attachments are copied into the private `chat-media` Supabase
  Storage bucket, because Meta deletes media roughly 30 days after it
  arrives and the copy is the only thing that outlives that. It grows
  with inbound volume, so it's worth watching your project's storage
  quota. Turn it off per account under Settings → WhatsApp →
  Attachment Storage; attachments received while it's off become
  unviewable once Meta drops them. Files over 16 MB (the bucket's
  limit) are never copied.

## Scheduled jobs

Run an external scheduler that makes these separate requests every minute to the running app. Send `AUTOMATION_CRON_SECRET` as the `x-cron-secret` header with each request.

| Endpoint | Work |
| --- | --- |
| `GET /api/automations/cron` | Resume automation Wait steps |
| `GET /api/flows/cron` | Handle flow timeouts |
| `GET /api/summaries/cron` | Queue eligible idle summaries and process pending summary jobs |

Keep the scheduler secret in its environment or secret store. Allow up to 90 seconds for a summary request. Verify the summary endpoint returns HTTP 401 with an invalid secret and HTTP 200 with `queued` and `outcomes` with the correct secret. The endpoint returns HTTP 503 when the server secret is unset.

Enable the account's SMTP settings for idle delivery. Set `NEXT_PUBLIC_SITE_URL` to the deployment URL at build time so summary emails point to the correct Inbox. Restrict the container's outbound SMTP traffic to approved relay destinations and ports. The app defaults to ports 465 and 587 and requires TLS with a valid certificate. `SMTP_ALLOWED_HOSTS` can allow exact private relay hostnames. To override the default ports, set `SMTP_ALLOWED_PORTS` to the full list of approved submission ports. Verify delivery in a test inbox before enabling customer summaries.
