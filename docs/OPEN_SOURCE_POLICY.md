# Open-Source Policy & Dependency Register

## 1. Policy

1. **Permissive licences preferred:** MIT, ISC, BSD-2/3-Clause, Apache-2.0 (with NOTICE compliance), 0BSD, CC0 for assets. All are OSI-approved.
2. **Copyleft (MPL-2.0, LGPL, GPL/AGPL):** not allowed for libraries linked into our code without an explicit ADR. Separate self-hosted services (e.g., a container we run but do not distribute/link) may be acceptable but must be reviewed and listed here.
3. **No non-OSI / source-available licences** for runtime dependencies (e.g., SSPL, BUSL, RSALv2, Elastic License, Commons Clause).
4. **Free-first:** no runtime feature may require a paid API or proprietary component. Optional paid/hosted providers may be supported only as configuration alternatives.
5. **Every new dependency needs:** licence check, maintenance signal (last release, open issues), size, transitive footprint, and security review for `postinstall` scripts. One dependency at a time — prefer standard library/platform features.
6. **Lockfile committed; CI audit** (`pnpm audit`); production installs use `--frozen-lockfile`.
7. **Notices:** retain copyright/licence notices of dependencies when redistributing binaries (docker images) — generated NOTICE step planned for P5.
8. **Model weights** have their own licences separate from code: prefer Apache-2.0/MIT-licensed open weights; community-licensed weights (e.g., Llama community licence) require review before being bundled as defaults.

## 2. Verification status

- **npm packages:** licence read from npm registry metadata during this setup (2026-12-20) — see table.
- **Non-npm components:** `api.github.com` was unreachable from the setup shell (HTTP 000), so upstream licence files were **not re-fetched**. Licences below are as published by each project; **verify the upstream LICENSE file before adopting, bundling or distributing them**.

## 3. Approved core stack (verified via npm metadata unless noted)

| Component | Package / project | Licence | Role |
| --- | --- | --- | --- |
| Next.js | `next` | MIT | Web framework |
| React | `react`, `react-dom` | MIT | UI runtime |
| NestJS | `@nestjs/core`, `common`, `platform-express` | MIT | API framework |
| Prisma | `prisma`, `@prisma/client`, `@prisma/adapter-pg` | Apache-2.0 | ORM/migrations |
| PostgreSQL driver | `pg` | MIT | DB driver |
| BullMQ | `bullmq` | MIT | Job queue |
| Zod | `zod` | MIT | Validation |
| TypeScript | `typescript` | Apache-2.0 | Compiler |
| ESLint | `eslint`, `typescript-eslint`, `eslint-config-next` | MIT | Linting |
| Prettier | `prettier` | MIT | Formatting |
| Vitest | `vitest` | MIT | Tests |
| React Query | `@tanstack/react-query` | MIT | Server state |
| Radix UI | `@radix-ui/react-*` | MIT | Accessible primitives |
| Tailwind CSS | `tailwindcss`, `@tailwindcss/postcss` | MIT | Styling |
| Helmet | `helmet` | MIT | HTTP headers |
| Nest throttler | `@nestjs/throttler` | MIT | Rate limiting |
| Pino | `pino`, `pino-http` | MIT | Structured logs |
| Argon2 binding | `@node-rs/argon2` | MIT | Password hashing (P1) |
| Nodemailer | `nodemailer` | MIT (npm metadata at adoption, P1) | SMTP email |
| Playwright | `@playwright/test` | Apache-2.0 | E2E tests |
| axe-core for Playwright | `@axe-core/playwright` | MPL-2.0 | Accessibility checks in E2E tests. **Dev-only**, never shipped or imported by app code ([ADR-014](DECISIONS/ADR-014-panel-ui-design-direction.md)) |

### Bundled font assets

| Font | Source | Licence | Notes |
| --- | --- | --- | --- |
| Figtree (variable, latin + latin-ext) | `@fontsource-variable/figtree@6.0.0` files, copied into `apps/web/public/fonts/figtree/` | SIL OFL 1.1 | Licence shipped as `OFL.txt` beside the files ([ADR-014](DECISIONS/ADR-014-panel-ui-design-direction.md)) |
| Bricolage Grotesque (variable, latin + latin-ext) | `@fontsource-variable/bricolage-grotesque@6.0.2` files, copied into `apps/web/public/fonts/bricolage-grotesque/` | SIL OFL 1.1 | Same as above |

## 4. Infrastructure components (as published by upstream — verify before distribution)

| Component | Licence (upstream statement) | Notes |
| --- | --- | --- |
| PostgreSQL 18 | PostgreSQL Licence (BSD-like, OSI) | Database |
| Valkey 8 | BSD-3-Clause | Redis-protocol queue server — **chosen instead of Redis**, whose server moved to RSALv2/SSPLv1 (non-OSI) in 2024 |
| Docker images (`node:24-alpine`, `postgres:18-alpine`, `valkey/valkey:8-alpine`) | Base image licences | Verify tags/digests at deploy |
| MinIO (optional S3-compatible) | AGPL-3.0 (since 2025 community distribution) | Separate service; prefer cloud S3/R2/B2 or local driver; review before bundling |

## 5. AI & voice components (P5 candidates — NOT yet installed; verify licences and model-weight terms before adoption)

| Component | Upstream licence statement | Role | Status |
| --- | --- | --- | --- |
| Ollama | MIT (code) | Local LLM runtime / OpenAI-compatible API | Candidate default |
| llama.cpp | MIT | LLM inference library | Optional |
| vLLM | Apache-2.0 | High-throughput LLM serving (GPU) | Scale option |
| Hugging Face Transformers | Apache-2.0 | Models/tooling | Optional |
| whisper.cpp | MIT | Local speech-to-text | Candidate |
| faster-whisper | MIT | Local speech-to-text (Python) | Candidate |
| sherpa-onnx | Apache-2.0 | Streaming STT/TTS runtime | Candidate |
| Kokoro (code & weights as stated by project) | Apache-2.0 | Neural TTS | Candidate |
| Piper | MIT | Lightweight TTS | Candidate |
| LiveKit Agents | Apache-2.0 | Real-time voice orchestration | Scale-out option |
| Open WebUI | Custom (BSD-3 + branding clause as stated) | Not required | Not a dependency |

## 6. Rejected due to licensing/paid constraints

- **Redis server** (RSALv2/SSPLv1 for current versions) → Valkey used instead.
- **Hosted-only AI/voice APIs as mandatory defaults** → local open-source adapters are the default; hosted APIs optional by configuration.
- Any dependency requiring a commercial licence key to function.

## 7. Dependency review checklist (PR)

- [ ] Licence is on the approved list (or ADR exists).
- [ ] Not duplicating an existing dependency.
- [ ] Maintenance: release within last 12 months, meaningful adoption.
- [ ] No install scripts unless allowlisted (`pnpm.onlyBuiltDependencies`).
- [ ] Added to this register when it is a notable/new dependency.
- [ ] Removed cleanly when no longer used.
