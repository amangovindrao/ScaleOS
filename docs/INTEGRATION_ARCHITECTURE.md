# Integration Architecture

Related module: M31 (`docs/modules/08-automation-and-platform.md`). Foundation table: `integration_connections` (+ general outbox/job infrastructure).

## 1. Goals

- One governed mechanism for outbound and inbound third-party integrations: connectors declared in code, credentials stored securely, sync jobs checkpointed, webhooks verified.
- Organizations enable only what they need; a failing integration never breaks core modules.
- Free-first: the platform works fully without any external integration; email via SMTP is the only foundational external dependency and even that degrades to console logging in development.

## 2. Connector model

```ts
interface ConnectorManifest {
  key: string;                       // 'smtp', 'google_calendar', 'razorpay', 'meta', ...
  name: string;
  category: 'email' | 'calendar' | 'payments' | 'social' | 'storage' | 'accounting' | 'webhook';
  authType: 'oauth2' | 'api_key' | 'smtp' | 'webhook_only';
  capabilities: string[];            // e.g. ['send_email'], ['sync_calendar'], ['payments']
  configSchema: ZodType;             // non-secret configuration
  secretSchema: ZodType;             // secret fields (encrypted)
  testConnection(config, secret): Promise<{ ok: boolean; message?: string }>;
  webhookVerifier?: (req) => { valid: boolean; eventId: string; type: string };
  sync?: (ctx, checkpoint) => Promise<{ nextCheckpoint?: string; stats }>;
}
```

Connectors live in `apps/api/src/modules/integrations/connectors/*` (registry pattern) and are consumed by capability interfaces (e.g., `EmailSender`, `CalendarSyncProvider`, `PaymentGateway`).

## 3. Connection lifecycle & storage

- `integration_connections`: `organization_id`, `provider_key`, `name`, `status` (`connected` | `disconnected` | `error`), `config` jsonb (non-secret), `secret_ref` (secret-manager reference) or `encrypted_credentials` (AES-256-GCM ciphertext + iv + tag, keyed from `APP_ENCRYPTION_KEY`), `scopes`, `connected_by`, `last_synced_at`, `last_error`, timestamps.
- API never returns secrets — only `{ configured: true, hint: "••••1234" }` for the UI.
- Disconnect: revoke tokens where provider supports it, purge encrypted credentials, mark `disconnected`, emit event.
- Connection `error`: token refresh failed/permission revoked → notification to admins, scheduled retries with backoff, auto-recover on reconnect.

## 4. OAuth flow (outbound provider auth)

1. `POST /integrations/connections/oauth/start` → API builds authorization URL with `state` (random, hashed & stored with expiry and initiating user/org, single-use) and PKCE verifier.
2. User completes consent at provider → redirect to `GET /api/v1/integrations/oauth/callback?code&state`.
3. API validates state, exchanges code (server-side, with timeout), fetches account identity, encrypts tokens, creates connection row inside `withTenant`, emits `integrations.connection.connected`.
4. Redirect back to web settings page with result flag (no tokens in URL).

## 5. Inbound webhooks

- Public endpoint `/api/v1/webhooks/:providerKey` (platform-level callback) or `/api/v1/webhooks/integrations/:connectionId` with a per-connection token path segment; always verify signature with the connection's secret.
- Raw body captured for signature verification; timestamp tolerance ±5 minutes; event id recorded in `integration_webhook_events` (unique per provider event id) for replay protection; unknown/invalid signature → 401 without details.
- Valid events are enqueued (outbox/job) and processed asynchronously; response 200 within seconds.

## 6. Sync jobs & rate limits

- Sync run = one job per connection per capability with checkpoint (`cursor`, `pageToken`, `lastSyncedAt`) in `integration_sync_runs`.
- Every provider adapter defines `rateLimitPolicy` (requests/min, burst) and handles HTTP 429/`Retry-After` with backoff and resume.
- Sync jobs never hold DB transactions across network calls: fetch pages → apply each page in a short tenant transaction (idempotent upsert by external id).
- Field mapping is explicit per connector; conflicts follow documented policy (external-wins or local-wins per entity type).
- Integration usage is metered where relevant (emails sent, AI minutes) under entitlements (M35).

## 7. Planned connectors (by phase)

| Phase | Connector | Capability | Notes |
| --- | --- | --- | --- |
| P1 | SMTP email | `send_email` | Nodemailer (MIT); dev logs to console |
| P3 | Social platforms | `social_publish` | Publish/schedule posts; provider apps configured per org or platform |
| P4 | Calendar (CalDAV / Google / Microsoft) | `calendar_sync` | Two-way sync with loop prevention |
| P4 | Accounting CSV export | export | No paid dependency |
| P5 | Payment gateways (India-first: Razorpay/UPI-friendly, Stripe optional) | `payments` | Signature-verified webhooks; gateway-agnostic adapter |
| P5 | Messaging (WhatsApp Business / SMS) | `sms` | Optional per org |
| P5 | Custom outbound webhooks | `webhook` | Workflow action, SSRF-guarded, signed with org secret |

## 8. Outbound webhooks (org-configured)

- URL must be HTTPS (except local dev allowlist), resolved IP checked against private/link-local/metadata ranges before each request (SSRF guard), 10 s timeout, max 3 retries with jitter and backoff, signature header `X-ScaleOs-Signature: t=<ts>,v1=<hmac-sha256(t + "." + body)>`, secret per endpoint/org, auto-disable after repeated failures with notification.

## 9. Failure isolation

- Each connector wrapped with circuit breaker (per connection); failures emit `integrations.sync.failed`/`connection.error`, never propagate to core modules.
- Core modules depend on capability interfaces, not on connectors; when no connector is configured, capabilities return `NOT_CONFIGURED` handled gracefully (e.g., email falls back to console in dev, user-facing error in production).

## 10. Testing

- Connector contract test suite with mock HTTP server (auth, rate limit, pagination, error mapping).
- Webhook signature + replay tests; OAuth state validation tests; secret encryption round-trip; SSRF guard tests; tenant isolation for connections; no-secret-leak tests on API responses and logs.
