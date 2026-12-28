# UI/UX Design Guidelines

Philosophy: the backend may be powerful and complex, but the user must not feel that complexity. **Extremely simple, calm, fast, light by default.**

Design tokens and components: `docs/DESIGN_SYSTEM.md`, `packages/ui/src/tokens.css`, `packages/ui/src/components/`.

## 1. Principles

1. **One job per screen.** Every page answers one question or completes one task; the primary action is obvious (single filled primary button).
2. **Progressive disclosure.** Show essentials first; advanced fields, filters and technical details live behind "More options", drawers or tabs.
3. **Plain language.** Short, specific labels ("Create invoice", not "Submit"). Errors say what happened and what to do next.
4. **No dead ends.** Every list has an empty state with a next action; every error has a recovery path; every loading state preserves layout (skeleton) instead of jumping.
5. **Honest data.** Never show placeholder numbers. If data is loading, show a loading state; if unavailable, say so.
6. **Permission-aware.** Hide or disable actions the user cannot perform, with an accessible explanation tooltip; never rely on the UI for security (the API stays authoritative).
7. **Accessible by default.** WCAG 2.2 AA: keyboard reachable, visible focus, contrast ≥ 4.5:1, 44 px touch targets on mobile, labels on every input, semantic landmarks, reduced-motion respected.
8. **Responsive from 360 px.** Mobile-first layout: single column, bottom-friendly primary actions, tables become cards or horizontally scrollable with sticky first column. Verify at 390 px and 1280 px.
9. **Fast perceived performance.** Optimistic updates only for safe toggles; skeletons for server data; paginated lists; no blocking spinners over whole pages.

## 2. Layout system

| Area | Behaviour |
| --- | --- |
| App shell (internal workspace) | Left sidebar on desktop (collapsible), top bar with org switcher, global search (later), notifications bell, user menu. On mobile: top bar + bottom or slide-over navigation. |
| Page header | Title, optional breadcrumb, status badge, primary action on the right (full-width on mobile). |
| Content width | Max ~1280 px content area with 16–24 px gutters; forms max ~640 px wide for readability. |
| Lists/tables | Toolbar (search, filters, view switch), rows with clear primary cell, secondary meta, actions menu; pagination via "Load more" or cursor controls. |
| Detail pages | Header summary card, tabs (Overview / Activity / Files / …), side panel for related info; destructive actions at the bottom in a Danger zone. |
| Dialogs | Confirmations for destructive/irreversible actions only; forms use dedicated pages or side sheets. |
| Client portal | Separate lighter shell without internal navigation; greeting with client name; only portal sections. |

## 3. Navigation & information architecture

- Top-level sections follow the user's job, not the database: Home (my day), CRM, Clients, Projects, Marketing, Team/HR, Finance, Reports, Automation, Settings. Sections the role cannot access are hidden (permission-aware).
- Search and quick-create ("+ New") are always one click away on desktop, one tap on mobile.
- The voice assistant is a persistent mic affordance (P5) on desktop header and floating button on mobile; text chat alongside.
- Organization switcher is always visible; switching reloads permission-aware navigation.

## 4. Forms

- Single column; group related fields; mark optional fields as "Optional" rather than marking required with stars.
- Validate on blur/submit, not on every keystroke; show field error under the field and a summary at top for long forms; associate errors with inputs (`aria-describedby`, `aria-invalid`).
- Preserve user input on error; disable submit while saving with a visible busy state; prevent double-submit.
- Destructive actions: red button, confirmation dialog naming the exact item and consequence; never a one-tap delete in list rows without confirmation or undo toast.
- Money inputs show currency and accept decimals; date inputs respect org timezone display.

## 5. Feedback states

| State | Pattern |
| --- | --- |
| Loading | Skeletons matching final layout (cards/rows); inline spinners only inside buttons/controls; no layout shift |
| Empty | Friendly one-liner + primary action + short explanation; never a blank table |
| Error | Inline alert with message and "Try again"; include request id in a copyable detail line for support; never raw stack |
| Success | Brief toast for background saves; inline confirmation for form completion; optimistic state rollback on failure with error toast |
| Permission denied | Explain which role/permission is needed and who can grant it (no technical key in main text) |
| Offline/lost connection | Banner "You're offline — changes aren't being saved" and retry |

## 6. Typography & density

- Two families, both self-hosted: Bricolage Grotesque for headings, Figtree for interface text; money in tabular figures (see `docs/DESIGN_SYSTEM.md`).
- Body 14–16 px; headings 18–30 px; line-height 1.5 body, 1.2 headings; max 70 characters per line for prose.
- Density: comfortable default (`h-10` controls, 44 px touch on mobile); tables compact but tap-friendly.

## 7. Mobile guidelines

- Sticky primary page action reachable by thumb; secondary actions in overflow menu.
- Sidebar becomes slide-over drawer; tabs scroll horizontally rather than wrap into many rows.
- Tables: show 2–3 key columns or switch to card list under 640 px; never squeeze 7 columns into 390 px.
- Dialogs become bottom sheets; keyboard opens without hiding the submit action.
- Test real overflow: long names/emails wrap or truncate with title attribute; numbers never wrap mid-value.

## 8. Accessibility checklist (WCAG 2.2 AA)

- [ ] Color is never the only indicator (status badges include text).
- [ ] Contrast: text ≥ 4.5:1, large text ≥ 3:1, UI borders ≥ 3:1 where functional.
- [ ] All interactive elements reachable and operable by keyboard, in logical order; focus visible on every control.
- [ ] Dialogs/menus trap focus and restore it on close; Escape closes.
- [ ] Form labels programmatically linked; errors announced; helper text connected.
- [ ] Icons have text labels or `aria-label`; decorative icons `aria-hidden`.
- [ ] `prefers-reduced-motion` disables non-essential animation.
- [ ] Localised dates/numbers via `Intl`; `lang` attribute set per locale.

## 9. Content & tone

- Sentence case everywhere; active voice; "you/your" for the user's things.
- Dates: "20 Dec 2026" style (medium) or relative for recent activity; times include timezone only when ambiguity exists.
- Status vocabulary is consistent across modules (e.g., Draft, Sent, Paid, Overdue, Cancelled).
- Numbers: thousands separators per locale; currency code shown where multi-currency is possible.

## 10. Voice UX requirements (P5)

- Mic control always labelled with state text; Listening shows waveform + stop; Thinking shows subtle indicator; Speaking shows stop/interrupt.
- Confirmation prompts read back the exact action and key values; voice confirmation requires the spoken "confirm/yes" or the visible button.
- Transcript visible; text input always reachable; errors spoken as brief sentences plus shown on screen.

## 11. Branding gap handling

No official ScaleOn logo or palette was present in this repository. Until official assets are supplied:
- Text wordmark "ScaleOn OS" in the UI header; placeholder logo slot in `apps/web/public/brand/README.md`.
- Tokens use a neutral, accessible blue primary and slate neutrals marked provisional in `docs/DESIGN_SYSTEM.md`. Replacing `packages/ui/src/tokens.css` rebrands the entire UI.

## 12. Review checklist for UI changes

- Verified at 390 px and 1280 px in the browser with no overflow/clipping/overlap.
- Loading, empty, error and permission-denied states exist.
- Keyboard-only path works; focus visible; labels present.
- No hardcoded colors/sizes outside tokens; light theme only (ADR-014), contrast test passes.
- No secrets or personal data exposed in client bundle or UI.
