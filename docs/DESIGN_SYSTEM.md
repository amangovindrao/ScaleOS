# Design System

Code: `packages/ui/src/tokens.css` (CSS custom properties), `packages/ui/src/components/*` (React primitives), consumed by `apps/web` through Tailwind CSS 4 `@theme inline` mapping.

## 1. Brand assets — important note

**No official ScaleOn logo, wordmark, colour palette or typography files exist in this repository.** Per product direction ("do not invent a new brand identity"), the system uses:
- a plain text wordmark "ScaleOn OS",
- a **provisional** neutral blue-and-slate palette documented below, chosen for accessibility and professionalism.

When official brand assets arrive: drop files into `apps/web/public/brand/`, update the logo component, and replace the brand values in `packages/ui/src/tokens.css` (only `--brand-*` raw values need to change for light theme, and their dark counterparts). No component changes required.

## 2. Token architecture

Three layers:
1. **Primitive palette** (`--slate-*`, `--blue-*`, `--green-*`, `--amber-*`, `--red-*`) — raw values, rarely used directly.
2. **Semantic tokens** (`--color-background`, `--color-surface`, `--color-text`, …) — what components use. Theme switch (light default, `.dark`) only overrides semantic tokens.
3. **Component tokens / Tailwind mapping** — `@theme inline` in `apps/web/src/app/globals.css` exposes semantic tokens as Tailwind utilities (`bg-surface`, `text-muted`, `border-line`, `bg-primary`…).

## 3. Light theme (default) — provisional palette

| Semantic token | Value | Usage |
| --- | --- | --- |
| `--color-background` | `#F8FAFC` | App background |
| `--color-surface` | `#FFFFFF` | Cards, panels, inputs |
| `--color-surface-subtle` | `#F1F5F9` | Table headers, hover wells |
| `--color-text` | `#0F172A` | Primary text (contrast 17.9:1 on white) |
| `--color-text-muted` | `#475569` | Secondary text (7.6:1 on white) |
| `--color-text-subtle` | `#64748B` | Tertiary/meta (4.8:1 on white — AA normal text) |
| `--color-border` | `#E2E8F0` | Dividers, input borders |
| `--color-border-strong` | `#CBD5E1` | Emphasised borders |
| `--color-primary` | `#2563EB` | Primary actions, focus, links (white text 5.2:1) |
| `--color-primary-hover` | `#1D4ED8` | Hover/active |
| `--color-primary-soft` | `#EFF6FF` | Tinted backgrounds, selected nav |
| `--color-primary-text` | `#FFFFFF` | Text on primary |
| `--color-success` / `--color-success-soft` | `#15803D` / `#F0FDF4` | Positive status |
| `--color-warning` / `--color-warning-soft` | `#B45309` / `#FFFBEB` | Attention status |
| `--color-danger` / `--color-danger-soft` | `#B91C1C` / `#FEF2F2` | Errors, destructive |
| `--color-info` / `--color-info-soft` | `#1D4ED8` / `#EFF6FF` | Informational |
| `--color-focus-ring` | `#2563EB` | 2 px outline, 2 px offset |
| `--color-overlay` | `rgba(15, 23, 42, 0.45)` | Modal backdrop |

## 4. Dark theme (optional, `.dark` class on `<html>`)

| Semantic token | Value |
| --- | --- |
| `--color-background` | `#0B1120` |
| `--color-surface` | `#111827` |
| `--color-surface-subtle` | `#1E293B` |
| `--color-text` | `#F8FAFC` |
| `--color-text-muted` | `#CBD5E1` |
| `--color-text-subtle` | `#94A3B8` |
| `--color-border` | `#1F2937` |
| `--color-border-strong` | `#334155` |
| `--color-primary` | `#60A5FA` |
| `--color-primary-hover` | `#93C5FD` |
| `--color-primary-soft` | `rgba(96, 165, 250, 0.14)` |
| `--color-primary-text` | `#0B1120` |
| `--color-success` / soft | `#4ADE80` / `rgba(74, 222, 128, 0.14)` |
| `--color-warning` / soft | `#FBBF24` / `rgba(251, 191, 36, 0.14)` |
| `--color-danger` / soft | `#F87171` / `rgba(248, 113, 113, 0.14)` |
| `--color-focus-ring` | `#60A5FA` |

Theme selection: `light` default, `dark`, or `system` stored in `localStorage` key `scaleon-theme`; applied by a tiny inline script to avoid flash; toggle in the header (client component in `packages/ui`).

## 5. Typography

| Token | Value |
| --- | --- |
| `--font-sans` | `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif` |
| `--font-mono` | `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` |
| `--text-xs` … `--text-3xl` | 12, 14, 16, 18, 20, 24, 30 px |
| Weights | 400 regular, 500 medium (labels/buttons), 600 semibold (headings), 700 only hero numerals |

No external font network requests by default (privacy + offline). If the official brand requires a web font, self-host it under `apps/web/public/fonts`.

## 6. Spacing, radius, elevation, motion

| Token | Value |
| --- | --- |
| Spacing scale | 4 px base: 1=4, 2=8, 3=12, 4=16, 5=20, 6=24, 8=32, 10=40, 12=48 |
| `--radius-sm` / `md` / `lg` / `full` | 6 px / 8 px / 12 px / 9999 px |
| `--shadow-sm` | `0 1px 2px rgba(15, 23, 42, 0.06)` |
| `--shadow-md` | `0 4px 12px rgba(15, 23, 42, 0.10)` |
| `--duration-fast` / `normal` | 120 ms / 200 ms; eased; disabled under `prefers-reduced-motion` |
| Touch target | ≥ 44 × 44 px on mobile; desktop control height 36–40 px |

## 7. Components (implemented in `packages/ui`)

| Component | Variants / notes |
| --- | --- |
| `Button` | `primary`, `secondary`, `ghost`, `danger`; sizes `sm`, `md`; `loading` state disables and shows spinner; renders `<button>` with `type` default `button` |
| `Input` | label, hint, error, `aria-invalid`/`aria-describedby` wiring; forwards ref |
| `Card` | surface + border + radius + padding; optional header/footer sections |
| `Badge` | `neutral`, `success`, `warning`, `danger`, `info`; always text + colour |
| `Alert` | `info`, `success`, `warning`, `danger`; `role="status"`/`alert` |
| `ThemeToggle` + `ThemeScript` | Light/dark/system toggle using `scaleon-theme` localStorage key; inline script prevents FOUC |
| `cn()` utility | class name joiner (no external dependency) |

Future (P1+): Dialog (Radix), DropdownMenu, Tabs, Table, Toast, Skeleton, EmptyState, FormField, Select, Combobox, Tooltip, Pagination. Each added with keyboard and contrast tests.

## 8. Component rules

- No raw hex colours, px spacing or magic z-index in app code — use tokens/utilities.
- Every component supports `className` passthrough and `ref` where interactive.
- States required for interactive components: default, hover, active, focus-visible, disabled, loading, error, invalid.
- Icons: inline SVG (Lucide-style paths, ISC licensed if copied — attribute in NOTICE); decorative icons `aria-hidden="true"`.

## 9. Tailwind integration (web app)

`apps/web/src/app/globals.css`:
```css
@import "tailwindcss";
@import "@scaleon/ui/tokens.css";
@source "../../../../packages/ui/src";

@theme inline {
  --color-background: var(--color-background);
  --color-surface: var(--color-surface);
  /* … all semantic tokens … */
  --font-sans: var(--font-sans);
  --radius-md: var(--radius-md);
}
```
(Exact file uses the complete mapping; see `apps/web/src/app/globals.css`.) Note: Tailwind 4 `@theme inline` referencing same-named variables requires distinct names — the implementation uses `--color-*` for tokens and maps to Tailwind's `--color-*` namespace through `@theme inline` with the same names; verified in browser. If a name cycle occurs, rename raw tokens with a `--s-` prefix (documented in the file).

## 10. Testing & review

- Contrast checked with computed ratios for token pairs in light and dark.
- Component tests (P1+) with Testing Library: keyboard activation, loading state, error wiring.
- Browser review at 390 px and 1280 px for layout/overflow in both themes.
