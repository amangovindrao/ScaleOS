# ADR-014: Light-only 3D panel UI, self-hosted OFL fonts, dev-only axe-core

- **Status:** Accepted
- **Date:** 2026-12-28

## Context

The Freelancer and Agency panels get a new light, 3D-style interface (design brief approved by the product owner). Three choices needed a record:

1. The brief asks for Bricolage Grotesque (headings) and Figtree (interface text), self-hosted. Both are licensed under the SIL Open Font License 1.1, which is not on the approved list in `docs/OPEN_SOURCE_POLICY.md`.
2. WCAG 2.2 AA checks are easier to automate with `@axe-core/playwright`, which is MPL-2.0. The policy requires an ADR for copyleft libraries.
3. The 3D shadows and tints are tuned for a light background. The existing dark theme was provisional.

## Options

| Topic | Option | Trade-off |
| --- | --- | --- |
| Fonts | A. Commit OFL woff2 files with their licence | Matches the brief; OFL allows bundling and redistribution if the licence travels with the files and the fonts are not sold alone |
| | B. System font stack only | No licence question, but loses the requested type |
| Accessibility checks | A. `@axe-core/playwright` as a dev dependency of `apps/web` | Automated rule coverage; MPL-2.0 file-level copyleft only applies if we modify and distribute axe files, and test tools are never shipped |
| | B. Contrast script plus manual keyboard checks | No new licence, but far less coverage |
| Theme | A. Light only; keep dark tokens unused | One look to get right; dark can return later as its own project |
| | B. Keep the toggle | Every 3D surface would need a second tuned palette now |

## Decision

- **Fonts: A.** Variable `latin` and `latin-ext` woff2 files copied from `@fontsource-variable/figtree@6.0.0` and `@fontsource-variable/bricolage-grotesque@6.0.2` into `apps/web/public/fonts/`, each folder with its `OFL.txt`. Loaded with plain `@font-face` in `globals.css`; no network request to a font CDN at build or run time. No npm runtime dependency.
- **axe-core: A, dev-only.** Allowed only as a `devDependency` used by Playwright tests. It must never be imported from application code or shipped in a bundle.
- **Theme: A.** `ThemeScript` and `ThemeToggle` are no longer rendered by `apps/web`. The `.dark` token block stays in `packages/ui/src/tokens.css` unused.

## Consequences

- OFL-1.1 (fonts) and MPL-2.0 (dev-only test tool) are listed in the dependency register with a pointer to this ADR.
- Users who had stored a dark preference now see the light theme.
- Bringing back dark mode needs a new ADR and its own contrast tests.
