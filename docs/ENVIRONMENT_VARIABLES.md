# Environment Variables

Every variable used by the workspace is listed here. `.env.example` at the repository root contains the same names with safe local defaults (no real secrets). Variable schemas are validated at startup (`packages/validation/src/env.ts`): API and worker refuse to start with an invalid environment and print which variable failed.

Legend: **R** = required for that app; **O** = optional with default; **–** = not used.

## Core / API (`apps/api`)

| Variable | API | Web | Worker | Default / example | Notes |
| --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | O | O | O | `development` | `development` \| `test` \| `production` |
| `API_PORT` | O | – | – | `3001` | API listen port |
| `API_HOST` | O | – | – | `0.0.0.0` | API bind address |
| `DATABASE_URL` | **R** | – | **R** | `postgresql://scaleos:scaleos@localhost:5432/scaleos?schema=public` | Runtime DB connection |
| `REDIS_URL` | O | – | **R** | `redis://localhost:6379` | Valkey/Redis-protocol server; when unset API reports queue `not_configured` in `/readyz` |
| `CORS_ORIGINS` | O | – | – | `http://localhost:3000` | Comma-separated allowlist; empty = same-origin only |
| `LOG_LEVEL` | O | – | O | `info` | `fatal` \| `error` \| `warn` \| `info` \| `debug` \| `trace` |
| `TRUST_PROXY` | O | – | – | `false` | Enable when one reverse proxy sits in front and sets `X-Forwarded-For`. Only that single hop is trusted (client IP for rate limits, audit and e-signatures) |
| `RATE_LIMIT_TTL_MS` | O | – | – | `60000` | Global rate-limit window |
| `RATE_LIMIT_LIMIT` | O | – | – | `300` | Requests per window per client |
| `PLATFORM_PRODUCT_NAME` | O | – | – | `ScaleOs` | Default seeded into `platform_settings` |
| `PLATFORM_SUPPORT_EMAIL` | O | – | – | `support@example.com` | Placeholder seeded into platform settings |
| `DEFAULT_LOCALE` | O | – | – | `en-IN` | HTTP `Accept-Language` fallback |
| `DEFAULT_TIMEZONE` | O | – | – | `Asia/Kolkata` | Used when creating organization settings |
| `DEFAULT_CURRENCY` | O | – | – | `INR` | Used when creating organization settings |
| `APP_ENCRYPTION_KEY` | O (R in prod for integrations) | – | O | empty | Base64 32-byte key: `openssl rand -base64 32`; encrypts connector credentials |

## Sessions & auth (implemented in P1; names reserved now)

| Variable | Default | Notes |
| --- | --- | --- |
| `SESSION_COOKIE_NAME` | `scaleos_session` | Cookie name |
| `SESSION_IDLE_TIMEOUT_MINUTES` | `480` | Sliding idle expiry |
| `SESSION_ABSOLUTE_TIMEOUT_DAYS` | `30` | Hard cap |
| `AUTH_MAX_LOGIN_ATTEMPTS` | `5` | Lockout threshold |
| `OAUTH_GOOGLE_CLIENT_ID` / `OAUTH_GOOGLE_CLIENT_SECRET` | empty | Optional OAuth |
| `OAUTH_MICROSOFT_CLIENT_ID` / `OAUTH_MICROSOFT_CLIENT_SECRET` | empty | Optional OAuth |

## Web (`apps/web`)

| Variable | Web | Default | Notes |
| --- | --- | --- | --- |
| `API_INTERNAL_URL` | O | `http://localhost:3001` | Server-side rewrite target for `/api/*` (not exposed to browser) |
| `NEXT_PUBLIC_APP_NAME` | O | `ScaleOs` | Browser-visible product name fallback; authoritative name comes from `/api/v1/system/info` |
| `NEXT_PUBLIC_API_BASE_URL` | O | `/api/v1` | Browser base path (same-origin proxy) |
| `PORT` | O | `3000` | Next.js port |

## Worker (`apps/worker`)

| Variable | Default | Notes |
| --- | --- | --- |
| `REDIS_URL` | – (**R**) | Queue connection |
| `WORKER_CONCURRENCY` | `5` | Jobs processed per worker |
| `OUTBOX_POLL_INTERVAL_MS` | `2000` | Outbox dispatcher poll interval |
| `JOB_MAX_ATTEMPTS` | `5` | Retry cap before dead-letter |

## Storage (P1/P2)

| Variable | Default | Notes |
| --- | --- | --- |
| `STORAGE_DRIVER` | `local` | `local` \| `s3` |
| `STORAGE_LOCAL_PATH` | `./.data/uploads` | Local driver root (git-ignored) |
| `STORAGE_S3_ENDPOINT` | empty | S3-compatible endpoint |
| `STORAGE_S3_REGION` | empty | Region |
| `STORAGE_S3_BUCKET` | empty | Bucket |
| `STORAGE_S3_ACCESS_KEY_ID` / `STORAGE_S3_SECRET_ACCESS_KEY` | empty | Credentials (secret) |

## Email (P1/P3)

| Variable | Default | Notes |
| --- | --- | --- |
| `SMTP_HOST` | empty | When empty, development logs emails to console |
| `SMTP_PORT` | `587` | |
| `SMTP_SECURE` | `false` | `true` for implicit TLS (465) |
| `SMTP_USER` / `SMTP_PASSWORD` | empty | Secret |
| `EMAIL_FROM` | `ScaleOs <no-reply@scaleos.local>` | Sender |

## AI & voice (P5; reserved)

| Variable | Default | Notes |
| --- | --- | --- |
| `AI_PROVIDER` | `ollama` | `ollama` \| `openai-compatible` |
| `AI_BASE_URL` | `http://localhost:11434/v1` | OpenAI-compatible base URL |
| `AI_API_KEY` | empty | Optional; secret |
| `AI_CHAT_MODEL` | empty | e.g. a local open-weight model |
| `AI_EMBEDDING_MODEL` | empty | Optional |
| `AI_REQUEST_TIMEOUT_MS` | `30000` | First-token timeout |
| `VOICE_ENABLED` | `false` | Feature switch |
| `STT_BASE_URL` | empty | Self-hosted speech-to-text adapter URL |
| `TTS_BASE_URL` | empty | Self-hosted text-to-speech adapter URL |

## Testing & CI

| Variable | Notes |
| --- | --- |
| `TEST_DATABASE_URL` | Database used by `database` and API integration tests; migrate + seed before running. When unset, DB-backed suites are reported as skipped. |
| `TEST_REDIS_URL` | Optional for queue integration tests (CI provides Valkey service). |

## Security notes

- Never commit `.env` (git-ignored) or print its values. Use the Vault/secret manager in hosted environments.
- Rotating `APP_ENCRYPTION_KEY` requires re-encrypting stored integration credentials with a migration script (P5).

## Authentication and platform-core variables (Prompt 1)

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_WEB_URL` | `http://localhost:3000` | Allowed origin for same-origin CSRF check; base for links in emails (invitations, resets) |
| `API_INTERNAL_URL` | `http://localhost:3001` | Next.js rewrite target for `/api/*` (web app) |
| `AUTH_SESSION_TTL_HOURS` | `168` | Session lifetime (absolute expiry) |
| `AUTH_SESSION_COOKIE_NAME` | `scaleos_session` | Session cookie name |
| `AUTH_COOKIE_SECURE` | `false` | Set `true` behind HTTPS in production |
| `AUTH_COOKIE_DOMAIN` | empty | Optional cookie domain |
| `AUTH_LOGIN_MAX_ATTEMPTS` | `5` | Failed logins before per-account lockout |
| `AUTH_LOCKOUT_BASE_SECONDS` | `60` | Base lockout, doubling per further failure |
| `AUTH_PASSWORD_RESET_TTL_MINUTES` | `30` | Reset token lifetime |
| `AUTH_INVITATION_TTL_HOURS` | `168` | Invitation lifetime |
| `AUTH_DEV_RETURN_TOKENS` | `false` | Development only (ignored in production): return reset token / invitation URL in API responses when no email provider is configured |
| `EMAIL_PROVIDER` | `none` | `none` or `resend`. With `none`, password-reset and invitation emails are reported as not configured |
| `RESEND_API_KEY` | empty | Required when `EMAIL_PROVIDER=resend` |
| `EMAIL_FROM` | `ScaleOs <no-reply@example.com>` | Sender address when email is enabled |

Invitation and password-reset delivery requires `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` and `EMAIL_FROM`; until configured the UI states that email is not set up instead of claiming an email was sent.
