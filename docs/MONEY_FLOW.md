# Lead to payment flow

Lead → Proposal → Client signs → Deposit → Project and tasks → Time → Change request → Invoice → Payment → Reminder.

Code: `apps/api/src/sales/`, `apps/api/src/finance/` and `database/src/jobs/`. Tables: migration `20261229000700_money_flow`. Tax rules: [TAX_ASSUMPTIONS.md](TAX_ASSUMPTIONS.md).

## API

All paths are under `/api/v1`. Routes and permissions are in `apps/api/src/sales/sales.controller.ts`.

| Step | Main routes |
| --- | --- |
| Lead | `/crm/leads`, `POST /clients/from-lead/:id` |
| Clients and services | `/clients`, `/services` |
| Proposal | `/proposals`, `POST /proposals/:id/send`, `/revise`, `/withdraw`, `GET /proposals/:id/pdf` |
| Contract | `/contracts`, `POST /contracts/:id/send`, `/revise`, `/end` |
| Deposit | `POST /billing/deposits/:id/payment`, `GET /billing/receipt-vouchers/:id/pdf` |
| Project and tasks | `POST /proposals/:id/start-project`, `/projects`, `/tasks` |
| Time | `/time-entries` |
| Change request | `/change-orders`, `POST /change-orders/:id/send`, `/cancel` |
| Invoice | `GET /billing/projects/:id`, `POST /billing/projects/:id/invoice`, `/finance/invoices`, `/finance/credit-notes` |
| Payment | `POST /finance/payments`, `/finance/gateways` |
| Reminder | `POST /billing/invoices/:id/remind`, `GET /billing/reminders`, `PATCH /billing/settings/reminders` |
| Tax | `PATCH /billing/settings/tax`, `/billing/tax-rules` |
| Links and jobs | `/client-links`, `/billing/jobs` |

New routes accept money only as decimal strings such as `"1500.00"`. The older `/finance` routes accept strings and still accept JSON numbers for compatibility. All arithmetic uses integer paise.

## Rules of the flow

- Creating a proposal from a lead also creates the client. Signing converts the lead.
- Only drafts can be edited. Revising a sent document starts a new version and turns off its links.
- Signing creates the deposit request and, when the proposal has agreement text, an active contract.
- A project cannot start until a requested deposit is paid.
- An approved change request adds a task, raises the project budget and extends the target end date.
- Each proposal, change request and time entry can be on one live invoice only. Cancelling a draft or voiding an invoice frees them.

## Client links

- The token is the workspace id plus 256 random bits. Only its SHA-256 hash is stored. The workspace id lets the lookup run inside row-level security.
- The URL is `/c#<token>`. Browsers do not send the fragment to servers. The page passes it in the `x-client-link` header, and these routes ignore session cookies.
- Links last 14 days by default (1 to 90). The URL is shown once. Sending again replaces earlier links.
- Revoking a link turns off every link to that document.
- A link stops working when the workspace is suspended or the related feature is off.

## Signing

- The client requests a 6-digit code, emailed to the address the link was issued to. A code lasts 10 minutes and allows 5 guesses. Each link allows 5 codes, at least a minute apart.
- The client must type a name and give consent. The request carries the hash of the document shown, and the server checks it against the stored snapshot.
- `signature_records` keeps the time, IP address, user agent, signer name and email, the SHA-256 hash and the full snapshot. A database trigger blocks updates and deletes.
- This is a simple electronic acceptance. It is not an Aadhaar eSign or a digital signature certificate. Have a lawyer confirm it suits your contracts.
- The recorded IP is only meaningful when `TRUST_PROXY` and the reverse proxy are set up correctly.
- Outside production, with `AUTH_DEV_RETURN_TOKENS=true` and no email provider, the API returns the code for testing.

## Payments

- Manual: `POST /finance/payments` with an optional `idempotencyKey` and optional TDS.
- Online: Razorpay Payment Links (`payment_link.paid`) and Stripe Checkout (`checkout.session.completed`, `checkout.session.async_payment_succeeded`). Point the webhook at `/api/v1/finance/webhooks/<connection id>`. `APP_ENCRYPTION_KEY` is required to store credentials.
- Only test keys are accepted unless `PAYMENTS_ALLOW_LIVE=true`.
- Webhook signatures are checked over the raw request body. A bad signature gets 401.
- Each event and each gateway payment is processed once, under database locks. The invoice or deposit comes from our own transaction record, and the amount and currency must match.
- If money arrives that cannot be applied, for example because the invoice was already marked paid, the event is stored as `failed` and needs manual follow-up.
- The return page `/c/paid` never marks anything paid.

## Background jobs

- Jobs are rows in `background_jobs`, inserted in the same transaction as the change that causes them, with a unique key.
- `apps/worker` claims them with `FOR UPDATE SKIP LOCKED`. Failures retry with exponential backoff (30 seconds, doubling, capped at one hour). After 5 attempts a job is parked as `dead_letter` and can be retried with `POST /billing/jobs/:id/retry`.
- Payloads hold ids only. A fresh link is created when an email is sent.
- Emails carry an idempotency key to Resend, which prevents duplicates for 24 hours.
- Automatic reminders are off by default. Offsets are days from the due date. The worker checks every 15 minutes and sends only the latest due reminder. One manual reminder per invoice per day is allowed.
- Generated PDFs are stored in the database. They support Latin characters only.

The worker needs `REDIS_URL`, `DATABASE_URL_APP`, `DATABASE_URL_PLATFORM`, `APP_WEB_URL` and the email settings (`EMAIL_PROVIDER=resend`, the Resend key and `EMAIL_FROM`).

## Tests

`node scripts/test-db.mjs run -- pnpm --filter @scaleos/api exec vitest run test/money-flow.e2e.test.ts` runs the whole flow for a freelancer and for an agency with two users. The gateway and email provider are simulated.
