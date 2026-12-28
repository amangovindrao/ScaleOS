# Freelancer and Agency panels

The web app has two panels on one codebase. Which one a workspace sees comes from the organization profile's `businessType`: `freelancer` opens the Freelancer panel, anything else (including older free-text values) opens the Agency panel. People pick it during onboarding and can change it in Settings → General → Workspace type.

Design tokens and components: [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). Decision record: [ADR-014](DECISIONS/ADR-014-panel-ui-design-direction.md).

## Screens

| Route                                                       | Panel                        | Data                                                                      | Main action                        |
| ----------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------- | ---------------------------------- |
| `/welcome`                                                  | both (no workspace yet)      | `POST /organizations`, optional `POST /organizations/current/invitations` | Continue / Create my workspace     |
| `/today`                                                    | Freelancer home              | **Sample data**                                                           | Add a client                       |
| `/dashboard`                                                | Agency home                  | `GET /organizations/current/dashboard` (real)                             | Invite a teammate                  |
| `/clients`                                                  | both                         | **Sample data**                                                           | Add client                         |
| `/clients/[id]`                                             | both                         | **Sample data**                                                           | Email the main contact (`mailto:`) |
| `/clients/new`                                              | both                         | **Sample data**, kept in memory only                                      | Add client                         |
| `/proposals`, `/projects`, `/time`, `/money`, `/client-hub` | Freelancer menu, tagged Soon | none                                                                      | Link to a built screen             |

Freelancers who open `/dashboard` are sent to `/today`, and agencies who open `/today` are sent to `/dashboard`. Signed-in users with no active workspace are sent to `/welcome`.

## Menus

- **Freelancer:** Today, Clients, Proposals, Projects, Time, Money, Client Hub. Unbuilt screens carry a "Soon" tag. Settings and My profile sit under the menu.
- **Agency:** Home · Work (Clients) · Team (Members, Departments, Teams, Roles & access) · Workspace (Settings) · Platform (platform admins only). Built screens only.
- Both are filtered by the signed-in person's permissions (`lib/navigation.ts`), and empty groups are hidden. The API stays the authority; hiding a link is only a convenience.
- **Search** (Ctrl K, `/`, or the search field) covers pages, clients and New actions.
- **New** lists what can be created. Freelancer actions that aren't built are shown disabled with "Soon"; the agency list only has built actions.

## Sample data

There is no clients, proposals or contracts API yet. `lib/sample-data.ts` holds example records, built relative to the current date so "overdue" stays overdue, with `.example` email addresses. Every screen that shows them displays a "Sample data" tag. Clients added on `/clients/new` live in memory (`lib/sample-store.ts`) and disappear on reload; nothing is written to browser storage.

To review states on sample-data screens in development, add `?demo=loading`, `?demo=empty` or `?demo=error` to the URL (`lib/demo-state.ts`). The switch is off in production builds.

To connect real data later, replace the reads in `lib/sample-store.ts` and the money path inputs in `lib/money-path.ts`; the screens only consume those shapes.

## Money path

`components/MoneyPath.tsx` and `MoneyPath.module.css`. Each stage is a `<button>` with CSS 3D faces (`preserve-3d`, no WebGL). Block height is linear to the largest amount with a small minimum so non-zero stages stay visible (`blockHeights()`); the exact amount is printed under each block and included in its accessible name. Clicking toggles a list of the stage's items, wired with `aria-expanded` and `aria-controls`. Under `prefers-reduced-motion` there is no rise animation and no hover or selection transition.

## Tests

| Command                                      | What it covers                                                                                                                                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @scaleon/web test`            | Unit tests: token contrast (WCAG AA), menus and permissions, search ranking, money path maths, sample data totals, formatting, onboarding helpers                                                                                        |
| `pnpm --filter @scaleon/web e2e`             | Playwright at 1280 px and 360 px with every `/api/v1` call mocked in the browser: onboarding, shells, search, New menu, mobile drawer, Today, clients, agency Home, sideways scrolling, browser storage, and axe-core WCAG 2.2 AA checks |
| `pnpm --filter @scaleon/web e2e:screenshots` | Writes review screenshots to `docs/screenshots/panel-ui/`                                                                                                                                                                                |

The e2e run starts `next dev` on port 3100 (or reuses one already running there) and uses `localhost`, because Next.js 16 blocks dev resources for other host names.
