# Code map

Use this map to find the function that owns a behaviour.

## Web panel

| Behaviour | File | Symbol |
| --- | --- | --- |
| App shell, Brad mount | `apps/web/src/components/AppShell.tsx` | `AppShell` |
| Session and CSRF | `apps/web/src/components/SessionProvider.tsx` | `SessionProvider` |
| Feature flags in UI | `apps/web/src/components/WorkspaceProvider.tsx` | `hasFeature` |
| API client | `apps/web/src/lib/api.ts` | `api`, `csrfHeader` |
| Settings tabs | `apps/web/src/app/(app)/settings/page.tsx` | `SettingsPage` |
| Brad settings | `apps/web/src/components/brad/BradSettings.tsx` | `BradSettings` |
| Brad dock | `apps/web/src/components/brad/BradDock.tsx` | `BradDock`, `BradPanel` |
| Drag position | `apps/web/src/lib/brad-dock.ts` | `clampBradPosition`, `panelPlacement` |
| Speech | `apps/web/src/lib/brad-listen.ts` | `createRecognizer`, `unlockMicrophone` |
| Dialogs | `apps/web/src/components/ui.tsx` | `Modal`, `ConfirmDialog` |
| 3D cards | `packages/ui/src/components/Card.tsx` | `Card` |
| Scrollbar and 3D CSS | `apps/web/src/app/globals.css` | `.card-3d`, `.brad-panel`, scrollbar rules |
| Departments popup | `apps/web/src/app/(app)/departments/page.tsx` | editor `Modal` |
| Teams popup | `apps/web/src/app/(app)/teams/page.tsx` | editor `Modal` |
| Members popup | `apps/web/src/app/(app)/members/page.tsx` | invite/edit `Modal` |
| Today money path | `apps/web/src/components/MoneyPath.tsx` | `MoneyPath` |

## API

| Behaviour | File | Symbol |
| --- | --- | --- |
| Route guard | `apps/api/src/auth/auth.guard.ts` | `AuthGuard` |
| Brad routes | `apps/api/src/brad/brad.controller.ts` | `BradController` |
| Brad chat and tools | `apps/api/src/brad/brad.service.ts` | `chat`, `decide`, `workspaceStatus`, `shareWithBrad` |
| Gemini | `apps/api/src/brad/brad-gemini.ts` | `askGemini`, `checkGeminiKey` |
| Speak | `apps/api/src/brad/brad-voice.ts` | `speak` |
| Feature flags | `apps/api/src/features/feature.service.ts` | `FeatureService` |
| Super Brad | `apps/api/src/console/console-brad.service.ts` | `ConsoleBradService` |
| Console routes | `apps/api/src/console/console.controller.ts` | `ConsoleControlsController` |

## Database

| Table | Purpose |
| --- | --- |
| `brad_keys` | Encrypted Gemini key per user |
| `brad_memories` | Facts the user asked Brad to keep |
| `brad_messages` | Chat history |
| `brad_actions` | Pending yes/no writes |
| `brad_shares` | Brad-to-Brad inbox items |

Migrations:

- `database/migrations/20261230000100_brad`
- `database/migrations/20261230000200_brad_shares`

Schema: `database/schema/brad.prisma`

## Design

- Tokens: `packages/ui/src/tokens.css`
- Tailwind mapping: `apps/web/src/app/globals.css`
- Guidelines: `docs/DESIGN_SYSTEM.md`, `docs/UI_UX_GUIDELINES.md`
- UI UX Pro Max skill used for this pass: dimensional layering, 3D cards, glass panels, 44px targets, visible focus, reduced motion

## Tests

| Area | File |
| --- | --- |
| Brad isolation and tools | `apps/api/test/brad.e2e.test.ts` |
| Tenant RLS | `apps/api/test/tenant-isolation.e2e.test.ts` |
| Route policy | `apps/api/test/route-policy.test.ts` |
| Brad dock maths | `apps/web/src/lib/brad-dock.test.ts` |
