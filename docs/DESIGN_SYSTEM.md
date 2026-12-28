# Design System

Code: `packages/ui/src/tokens.css` (CSS custom properties), `packages/ui/src/components/*` (React primitives), consumed by `apps/web` through Tailwind CSS 4 `@theme inline` mapping in `apps/web/src/app/globals.css`. App-level composites (shells, money path, search) live in `apps/web/src/components`.

Decision record: [ADR-014](DECISIONS/ADR-014-panel-ui-design-direction.md) (light-only, self-hosted fonts).

## 1. Direction

Light, calm and slightly three-dimensional. Depth is used sparingly:

- **Signature:** the 3D "money path" on the freelancer Today screen (four raised CSS 3D blocks: Proposed, Signed, Invoiced, Paid).
- **Everywhere else:** three elevation levels, soft blue-grey shadows and buttons that press in.
- **Flat on purpose:** tables, forms and long text stay flat so they are easy to scan.

No WebGL. 3D is CSS transforms only. All motion stops under `prefers-reduced-motion`.

## 2. Token architecture

1. **Raw tokens** in `tokens.css`, prefixed `--s-` (for example `--s-color-paid`).
2. **Tailwind mapping** in `globals.css` (`@theme inline`) exposes them as utilities: `bg-surface`, `text-paid`, `shadow-e2`, `font-display`.
3. **Component classes** use only those utilities; no raw hex in app code.

Contrast for every text and control pair is enforced by `apps/web/src/lib/tokens-contrast.test.ts`.

## 3. Colour (light only)

| Token | Value | Usage | Contrast |
| --- | --- | --- | --- |
| `background` | `#F4F7FC` | App background | — |
| `surface` | `#FFFFFF` | Cards, sidebar, inputs | — |
| `surface-subtle` | `#EEF2F9` | Table headers, hover wells | — |
| `surface-sunken` | `#E6EBF5` | Tracks, inset wells | — |
| `text` (ink) | `#17213A` | Main text | 15.97:1 on white |
| `text-muted` | `#4A5675` | Secondary text | 7.29:1 on white |
| `text-subtle` | `#5D6985` | Small print, meta | 5.49:1 on white |
| `border` | `#DDE3EE` | Decorative dividers | — |
| `border-strong` | `#7F8AA4` | Input and control borders | 3.46:1 on white, 3.22:1 on background |
| `primary` | `#2F55E6` | Main actions, links, focus ring | 5.89:1 on white |
| `primary-hover` | `#2447C8` | Hover and pressed | 7.47:1 on white |
| `primary-soft` | `#EAF0FE` | Selected nav, tints | — |

### Money status

The requested values `#0F8A5F` (paid) and `#B86E00` (due) fall below 4.5:1 for small text, so each status has three tokens: a text shade, the original value as a fill (blocks, icons, large shapes), and a tint for badges.

| Status | Text | Fill (requested value) | Tint | Text on white / on tint |
| --- | --- | --- | --- | --- |
| Paid | `#0A7550` | `#0F8A5F` | `#E6F4EE` | 5.72:1 / 5.05:1 |
| Due | `#975A00` | `#B86E00` | `#FBF1E1` | 5.56:1 / 4.97:1 |
| Overdue | `#B42D45` | `#C9364F` | `#FBEAED` | 6.17:1 / 5.32:1 |
| Proposed | — | `#6B7A99` | — | fill only |

`success`, `warning` and `danger` alias paid, due and overdue so older screens keep working. Status is never shown by colour alone: badges always carry a word.

## 4. Typography

| Role | Font | Notes |
| --- | --- | --- |
| Headings (`h1`–`h3`, `.font-display`) | Bricolage Grotesque, variable 200–800 | Self-hosted, `apps/web/public/fonts/bricolage-grotesque/` |
| Interface text | Figtree, variable 300–900 | Self-hosted, `apps/web/public/fonts/figtree/` |
| Money | Figtree with `font-variant-numeric: tabular-nums` (`.money` class or `<Money>`) | Both fonts were checked for a `tnum` feature |

Sizes: 12, 14, 16, 18, 20, 24, 30, 36 px (`text-xs` … `text-4xl`). Body 14–16 px, line height 1.5. Both fonts ship `latin` and `latin-ext` subsets (latin-ext includes ₹). Licence: SIL OFL 1.1, file next to each font.

## 5. Shape, elevation and motion

| Token | Value | Use |
| --- | --- | --- |
| `radius-sm` / `md` / `lg` / `xl` | 6 / 10 / 14 / 20 px | Badges / controls / cards / large panels |
| `shadow-e1` | resting | Cards, sidebar |
| `shadow-e2` | raised | Hovered cards, menus, 3D blocks |
| `shadow-e3` | floating | Dialogs, search, mobile drawer |
| `shadow-button` / `button-quiet` / `button-pressed` | bevel + drop / light bevel / inset | Primary and secondary buttons; `:active` swaps to the inset shadow and moves 1 px down |
| `duration-fast` / `normal` / `slow` | 120 / 200 / 480 ms | Hover / state / money path rise; all `0` under reduced motion |
| Touch target | ≥ 44 × 44 px under 640 px; 40 px controls on desktop | — |

## 6. Components

`packages/ui`: `Button` (primary, secondary, ghost, danger; press-in), `Card` (elevation 1–3), `Badge` (neutral, paid, due, overdue, info, primary), `Alert`, `Input`.

`apps/web/src/components`: app shells (freelancer and agency), sidebar, top bar with search (Ctrl K) and New menu, mobile drawer, `PageHeader` (one main action), `EmptyState`, `ErrorState` (with retry and request ID), skeletons, `Money`, `StatusBadge`, `SampleDataTag`, `Tabs`, `MoneyPath`.

## 7. Component rules

- No raw hex colours, px spacing or magic z-index in app code; use tokens and utilities.
- Interactive components need default, hover, active (pressed), focus-visible, disabled and loading states.
- One filled primary button per screen.
- Icons are inline SVG drawn for this project; decorative icons are `aria-hidden="true"`.
- Sample data is always marked with `SampleDataTag`.

## 8. Testing and review

- Token contrast: unit test (see section 2).
- Playwright at 360 px and 1280 px: layout, keyboard paths, reduced motion and axe-core checks (`apps/web/e2e`).
