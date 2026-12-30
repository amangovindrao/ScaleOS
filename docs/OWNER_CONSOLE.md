# Owner Console

The Owner Console is where the single product owner controls ScaleOs. It implements section 12 of `dual_panel_plan_v2.md`. It is a separate system from the customer app:

| Part | Location | Default address |
| --- | --- | --- |
| Console web app | `apps/console` (`@scaleos/console`) | `http://localhost:3200` |
| Console API | `apps/api/src/console` (own Nest process, never mounted in `AppModule`) | `127.0.0.1:3002`, routes under `/api/v1/console` |
| Database login | `DATABASE_URL_CONSOLE`, member of `scaleos_console_ro` and `scaleos_rls_bypass` | |

## What it can do

- Turn any feature on or off globally. Global off beats every other setting.
- Change the features and limits included in each plan.
- Override a feature or limit for one workspace, optionally with an expiry, and remove the override.
- Move a workspace's live subscription to another active plan.
- Suspend and restore a workspace.
- Review the owner audit log and verify its hash chain.
- Manage security keys, recovery codes and sessions.

The main API enforces these settings through `FeatureService`. Feature changes take effect within `FEATURE_CACHE_TTL_MS` (default 10 seconds). Suspension takes effect on the next request. Turning something off never deletes data.

## Customer privacy

The console shows account details (workspace name, slug, status, type, plan) and usage counts. It cannot show customer content. The database enforces this with column grants in migration `20261229000500_owner_console`, so even a bug in the console API cannot read client names, invoices, users or the customer audit log. The app and platform logins cannot read the owner tables.

## Setup

1. Apply migrations and seed the catalogue (`pnpm db:migrate:deploy`, `pnpm db:seed`).
2. Create a dedicated database login and give it only these groups:
   ```sql
   CREATE ROLE scaleos_console LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD '...';
   GRANT CONNECT ON DATABASE scaleos TO scaleos_console;
   GRANT scaleos_console_ro, scaleos_rls_bypass TO scaleos_console;
   ```
3. Set `DATABASE_URL_CONSOLE` and the `CONSOLE_*` variables described in `.env.example`. In production the API refuses to start without `DATABASE_URL_CONSOLE` and an `https` `CONSOLE_WEB_ORIGIN`. Give the console process only the settings it needs, and leave out the migration, app and platform database URLs.
4. Configure `EMAIL_PROVIDER`, `RESEND_API_KEY` and `EMAIL_FROM` so the owner is alerted on every sign-in, recovery and new key. Without them the API logs `owner_alert_not_delivered`.
5. Start both processes. In development `pnpm dev:console` starts both. In production build first, then run `pnpm start:console` (or `node dist/console/main.js`) and `pnpm --filter @scaleos/console start`. `CONSOLE_API_INTERNAL_URL` is fixed when the web app is built.
6. Create the owner from a shell on the server:
   ```sh
   pnpm owner:create -- --email owner@example.com --name "Owner Name"
   ```
   In the production image, which has no `tsx`, run `node dist/console/cli.js create --email ... --name ...`. The command uses `DATABASE_URL_CONSOLE`, or `DATABASE_URL` when that is unset.
7. Open the printed link and register two hardware security keys. Store the recovery codes offline. The link and codes are shown once.

There is no signup. A unique index allows only one owner account.

In development, open the console at `localhost`. Browsers do not accept an IP address such as `127.0.0.1` for WebAuthn.

## Sign-in and sessions

- WebAuthn only, with user verification (PIN or biometric) required. Credentials that report themselves as synced are refused. Challenges are single use and expire after 5 minutes.
- Sign-in works only while at least two keys are active. Up to five keys can be registered. Revoking a key signs out every other session.
- The session cookie is `HttpOnly`, `SameSite=Strict` and `Path=/`. Over HTTPS it is `Secure` and named `__Host-scaleos_owner`. Only a hash of the token is stored.
- Sessions end after 15 idle minutes or 8 hours by default.
- Every state-changing request must carry the exact console `Origin` and, once signed in, the `x-csrf-token` header. The browser keeps that token in memory only.
- Every control change and every security change needs a fresh key confirmation. Sign-in does not count. One confirmation covers `CONSOLE_REVERIFY_MINUTES` (default 5). Without it the API returns `403 REVERIFY_REQUIRED`.

## Domain separation

- Host the console on its own registrable domain, for example `scaleos-owner.example` alongside `scaleos.example`. A subdomain of the customer domain is same-site, which weakens cookie isolation.
- Keep `CONSOLE_RP_ID` equal to the console host. Security keys are bound to it, so changing it later means resetting all keys.
- Do not add the console origin to the customer API's `CORS_ORIGINS`, and do not set a cookie domain that covers it.
- Run the console on separate infrastructure or at least under a separate service identity, with its own secrets.

## VPN and zero-trust access

The console should not be reachable from the public internet. Put it behind a VPN or an identity-aware zero-trust gateway that itself requires a hardware key.

- Keep the console API on loopback or a private network. Only the console web app or your reverse proxy should reach port 3002.
- `CONSOLE_IP_ALLOWLIST` adds a second filter using IPs or CIDR ranges.
- Set `CONSOLE_TRUST_PROXY_HOPS` to the number of proxies that append to `X-Forwarded-For`. The Next.js rewrite forwards that header as received and does not add one. The recommended layout is a reverse proxy that overwrites `X-Forwarded-For` and sends `/api/` straight to the console API, with `CONSOLE_TRUST_PROXY_HOPS=1`. If the header can come from the client, a caller can spoof the address used for the allowlist, rate limits and audit entries. With the default of 0 behind a proxy, every caller appears as the proxy.
- Apply the same protection to hosting, database, DNS, source control and email accounts. Access to any of them can bypass the console.

## Audit and external storage

Each control change writes an `owner_audit_events` row in the same transaction. Sign-ins, failures, key changes and recovery are recorded too. The console login can only insert and read these rows, and triggers reject `UPDATE`, `DELETE` and `TRUNCATE`. Each row stores a SHA-256 hash that covers the previous row's hash.

Suspensions, restorations and plan changes also add an entry to the customer's own audit log. That entry omits the owner's note, IP address and browser.

Someone with full control of the database could rewrite the whole chain or cut off its newest rows. Keep a copy outside that control:

- After each commit the API writes one JSON line with `"kind": "owner_audit"` to stdout. The CLI writes it to stderr. These lines exclude IP address and user agent, and include everything needed to recompute the hash.
- Set `CONSOLE_AUDIT_EXPORT_FILE` to also append the lines to a file. If the file cannot be opened, the action is refused.
- Ship the lines promptly to write-once storage in a separate account, such as object storage with retention lock. The console host should be able to append there and nothing more.
- Alert on `owner_audit_export_failed`, `owner.login_failed`, `owner.recovery_code_used` and `owner.keys_reset_from_server`.
- Periodically compare the exported hashes with the database. The **Verify chain** button reports the latest hash.

To recompute a hash, take SHA-256 of `prevHash`, a newline, and the JSON of `{id, ownerId, action, targetType, targetId, details, createdAt}` with all object keys sorted by code unit and no whitespace. The first `prevHash` is 64 zeros.

## Recovery

| Situation | What to do |
| --- | --- |
| One key lost | Sign in with the other key, add a replacement, then revoke the lost key. |
| Both keys lost | Open `/recover` and use a recovery code. All keys and sessions are revoked and you register two new keys. |
| Enrollment link expired, or no recovery codes left | Run `pnpm owner:reset-keys` on the server (or `node dist/console/cli.js reset-keys`). Unused recovery codes stay valid. |
| Suspected compromise | Take the console offline, run the reset, register new keys, generate new recovery codes, and review the exported audit log. Rotate server and database credentials. |

Each recovery code has 80 bits of entropy, works once and is stored only as a hash. Generate a new set before the old one runs out.

## Tests

`node scripts/test-db.mjs run -- pnpm --filter @scaleos/api exec vitest run test/owner-console.e2e.test.ts`

## Not included yet

Gradual rollout, price editing, billing, announcements, system health and customer-approved support access. Rate-limit counters live in memory, so run one console API instance. Attestation is not verified, so the device-bound check relies on what the authenticator reports.
