# Freelancer and Agency panels

The web app has two panels on one codebase. Which one a workspace sees comes from the organization profile's `businessType`: `freelancer` opens the Freelancer panel, anything else (including older free-text values) opens the Agency panel. People pick it during onboarding and can change it in Settings → General → Workspace type.

Design tokens and components: [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). Decision record: [ADR-014](DECISIONS/ADR-014-panel-ui-design-direction.md).

## Screens

| Route | Panel | Data | Main action |
| --- | --- | --- | --- |
| `/welcome` | both (no workspace yet) | `POST /organizations` | Create my workspace |
| `/today` | Freelancer home | proposals and invoices the user may read | Add a client |
| `/dashboard` | Agency home | `GET /organizations/current/dashboard` | Invite a teammate |
| `/clients`, `/clients/[id]`, `/clients/new` | both | `/clients` | Add client |
| `/leads`, `/leads/[id]`, `/leads/new` | both | `/crm/leads` | Add lead / Create proposal |
| `/services` | both | `/services` | Add a service |
| `/proposals`, `/proposals/new`, `/proposals/[id]` | both | `/proposals` | Send, revise, record deposit, start project |
| `/contracts`, `/contracts/new`, `/contracts/[id]` | both | `/contracts` | Send, revise, end |
| `/projects`, `/projects/new`, `/projects/[id]` | both | `/projects`, `/tasks`, `/change-orders` | Create invoice |
| `/time`, `/time/new` | both | `/time-entries` | Start timer / log time |
| `/money`, `/money/new`, `/money/[id]` | both | `/finance/invoices`, `/billing` | Issue, send, record payment |
| `/money/settings`, `/money/tax-rules`, `/money/reminders` | both | billing settings, tax rules, reminders | Save settings |
| `/client-hub` | both | `/client-links` | Revoke a link |
| `/c`, `/c/paid` | public, no login | `/public/client-link` with `x-client-link` | Sign, decline, pay |

Freelancers who open `/dashboard` are sent to `/today`, and agencies who open `/today` are sent to `/dashboard`. Signed-in users with no active workspace are sent to `/welcome`. The public client page skips the session check. The token lives in the URL hash and is sent as the `x-client-link` header with credentials omitted. `/c` sets `Referrer-Policy: no-referrer`.

## Menus

- **Freelancer:** Today, Clients, Proposals, Projects, Time, Money, Client Hub. Related pages sit in a section nav (Leads under Clients; Contracts and Services under Proposals; billing pages under Money).
- **Agency:** Home · Sales (Leads, Clients, Proposals, Contracts, Services) · Work (Projects, Time, Money, Client Hub) · Team · Workspace · Platform.
- Both are filtered by permissions and features (`lib/navigation.ts`). Empty groups are hidden. The API stays the authority.
- **Search** covers pages, clients, proposals, projects and invoices.
- **New** lists what the person can create.

## Money

Amounts travel as decimal strings. Previews use integer paise (`lib/money.ts`). The total returned by the API after save is the one that counts. Prisma decimals arrive as strings such as `"10000"` or `"250.5"`.

## Client links

Sending a document shows the one-time URL with a copy button. The URL is not stored in the browser.

## Tests

| Command | What it covers |
| --- | --- |
| `pnpm --filter @scaleos/web test` | Unit tests: menus, search, money path, paise maths, formatting |
| `pnpm --filter @scaleos/web e2e` | Mocked Playwright at 1280 px and 360 px, including `/c` |
| `pnpm --filter @scaleos/web e2e:live` | Opt-in live flow against a real API |
| `pnpm --filter @scaleos/web e2e:screenshots` | Review screenshots |

The mocked e2e run starts `next dev` on port 3100 and points `API_INTERNAL_URL` at a closed port.
