# ADR-008: Frontend with Next.js App Router, React 19, Tailwind CSS 4 and Radix-based primitives

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

The web app must be simple, fast, accessible (WCAG 2.2 AA target), responsive from phone (360 px) to desktop, light-theme by default, and able to carry auth pages, the internal workspace, the client portal, public landing/form pages and the voice assistant UI. It talks to the NestJS API.

## Options

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Next.js 16 App Router + React 19 + Tailwind 4 + Radix primitives (shadcn-style local components)** | SSR/streaming for public pages, routing, image optimisation, rewrites to API same-origin, huge ecosystem, accessible Radix primitives, design tokens via CSS variables | Framework weight; RSC/client boundary discipline needed |
| B. Vite + React SPA | Simple, fast HMR, purely client-side | No SSR/SEO for public pages, routing/loading conventions hand-built |
| C. Remix / React Router framework | Good data loading | Smaller ecosystem momentum; team familiarity lower |
| D. Component kit (MUI/Ant) | Fast tables | Heavy look, harder to achieve "extremely simple" custom design, theming constraints |

## Decision

Choose **A**:

- **Next.js 16 App Router**, React 19, TypeScript strict. Server Components by default; `"use client"` only for interactive islands (forms, menus, voice client).
- **Tailwind CSS 4** with design tokens defined as CSS custom properties in `packages/ui/src/tokens.css` (`--color-*`, `--radius-*`, `--font-*`, `--space-*`); Tailwind theme maps to tokens via `@theme inline`. Light theme default (`:root`), dark theme via `.dark` class; no hardcoded hex colours in components.
- **Component primitives** live in `packages/ui` (Button, Input, Card, Badge, Alert, etc.) built on Radix UI behaviour primitives where interaction complexity exists; copy-in ownership, no opaque UI framework.
- **Server state:** TanStack Query (fetch, cache, optimistic mutations) in the app; forms with React Hook Form + zod resolvers reusing `packages/validation`.
- **API access:** browser calls same-origin `/api/*`; Next.js `rewrites()` proxy to the API service URL (`API_INTERNAL_URL`), so cookies are first-party and CORS is not needed in the browser. Public env vars only (`NEXT_PUBLIC_*`); no secrets in the web container.
- **Design direction:** light, spacious, neutral surfaces with a single primary accent; one primary action per view; minimal chrome; progressive disclosure. See `docs/UI_UX_GUIDELINES.md` and `docs/DESIGN_SYSTEM.md`.
- **Accessibility:** semantic HTML, Radix focus management, visible focus rings, labels tied to inputs, 44 px touch targets on mobile, contrast ≥ 4.5:1 text.
- **Testing:** Vitest + Testing Library for components, Playwright E2E for critical flows (in later prompts; config in `tests/e2e` when browsers are available).

## Consequences

- Public pages (landing forms, later marketing site) get SSR/SEO for free.
- The web app never accesses the database directly; all data comes from `/api/v1`.
- RSC/Client component boundaries must be respected (design-system components used in client components are marked `"use client"` where needed).
- Tailwind v4 scans workspace UI source via `@source` directive.
