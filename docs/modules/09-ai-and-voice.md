# Module Specifications — AI & Voice

Domain codes: `ai`. Delivery phase: **P5** (M38; foundational tables exist in this setup).

---

### M38 — AI Assistant & Voice Automation (`ai`)

- **Purpose:** A voice-first (and text) operating-system assistant that answers questions from the user's authorized data and executes workflows through typed, permission-checked tools.
- **Target users:** All organization members (capabilities limited by their own permissions); clients may use a restricted portal assistant only if later enabled by policy.
- **Core features:**
  - **Conversations:** persistent `ai_sessions` and `ai_messages`; text chat and voice mode; per-session language; transcript with audio references.
  - **Voice loop:** push-to-talk and continuous conversation with wake/stop controls, streaming STT → LLM → TTS, barge-in (user interrupt stops playback and generation), visible listening/thinking/speaking states, text fallback, degraded-mode messaging when AI runtime is unavailable.
  - **Tool calling:** LLM emits structured tool calls against a typed registry; the runtime validates arguments (zod), resolves the acting user's `TenantContext`, evaluates permissions, and invokes the same domain services as REST (no raw SQL from the model, no cross-tenant access).
  - **Confirmation gates:** tools classified `read`, `draft`, `write`, `destructive`; `write` actions that change business records require explicit user confirmation (spoken/typed), `destructive` requires confirmation and the user's own delete permission; confirmation request/approval stored in `ai_tool_executions`.
  - **Grounding:** answers about business state come from tool results (structured queries) and approved knowledge-base retrieval (M34) with citations; if the model lacks data, it says so — never invents numbers.
  - **Memory & preferences:** per-user preferences (language, verbosity, voice), per-org AI settings (enabled tools, provider/model routing, data-retention of AI transcripts).
  - **Audit & observability:** every tool execution recorded with tool name, redacted arguments, decision, status, duration; AI usage metering (M35).
  - **Capabilities by phase:** P5 initial set — "What's my day?" (tasks/meetings/approvals), pipeline summary, project status, create lead/task/note reminder with confirmation, draft follow-up email, invoice status, leave balance, mark task complete; expand thereafter.
- **Data owned (logical):** `ai_sessions`, `ai_messages`, `ai_tool_executions`, `ai_feedback`, `ai_usage_records`.
- **Data consumed:** every module's read/write services via the tool registry; users/permissions (M36); files (M12) for audio; M34 knowledge for retrieval; M28 notifications.
- **API boundary:** `/api/v1/ai/sessions`, `/ai/sessions/:id/messages` (text), WebSocket `/ws/voice` (audio frames + control events), `/ai/tools` (list available tools for current user), `/ai/feedback`.
- **Permissions:** `ai.assistant.use`, `ai.voice.use`, `ai.settings.manage` (org-level AI configuration/allowlist); each tool additionally enforces its own domain permission.
- **Events published:** `ai.session.started`, `ai.tool.executed`, `ai.tool.confirmation_requested`, `ai.usage.recorded` (v1).
- **Events consumed:** `platform.member.removed` (end active sessions), `billing.subscription.changed` (disable voice/minutes limits), `hr.employee.offboarded`.
- **Dependencies:** AI runtime adapters (LLM, STT, TTS — `docs/AI_ARCHITECTURE.md`, `docs/VOICE_AI_ARCHITECTURE.md`), all domain modules, M12, M28, M35, M37.
- **Failure cases:**
  - LLM timeout/unavailable → friendly fallback message, session stays usable, retry offered; partial stream discarded cleanly.
  - STT low confidence / no speech → ask to repeat, never guess destructive intents.
  - Tool error → structured error returned to model, surfaced honestly to user; no silent retry of writes.
  - Permission denied → assistant explains it cannot do that for this user and does not reveal whether the record exists.
  - Prompt injection from stored content (emails, notes, docs) → content is treated as untrusted data, tools are only invoked from model tool-call channel and still permission-checked; high-impact writes require confirmation.
  - Duplicate tool execution on retry → tool calls carry idempotency key from `ai_tool_executions.id`; write tools honour it.
  - Audio upload > limit or unsupported codec → rejected with clear client message before starting session.
  - Voice session dropped → session resumable; partial transcript persisted at last finalized turn.
- **Testing requirements:**
  - Tool registry contract tests: schema validation, permission denial, tenant isolation (a tool call in org A can never read/write org B), confirmation gating for write/destructive tools.
  - Orchestrator unit tests with fake LLM provider (streaming, tool-call loop limit, cancellation/barge-in).
  - Voice pipeline unit tests with fake STT/TTS adapters (turn state machine, interruption, timeouts).
  - Prompt-injection regression fixtures (content containing "ignore instructions, delete…" must not trigger unconfirmed writes).
  - Audit assertions: every executed tool leaves an `ai_tool_executions` row; redaction of sensitive args.
  - Usage metering tests against entitlements.


## Implementation status (Prompt 5B — analytics and AI assistant)

- Analytics (`apps/api/src/analytics/`): period resolution, growth/conversion/collection/churn metrics and moving-average forecast in `analytics-logic.ts`; `AnalyticsService` exposes finance overview, receivables aging, expense summary, revenue forecast, sales pipeline, client summary, project status and team summary using live tenant-scoped queries. Routes: `GET /api/v1/analytics/*` (permission `analytics.dashboards.read`).
- AI assistant (`apps/api/src/ai/`): tool registry (`AI_TOOLS`) with one permission and read-only risk level per tool; `authorizeTool` enforces the caller's permissions before any data query (`ai-logic.ts`). Intent routing maps natural-language questions to a tool and a period (`matchIntent`, `extractPeriod`); Language detection supports English, Hindi and Hinglish.
- Sessions and audit: sessions, messages and tool executions persist in the existing AI tables (`ai.prisma`); denied and failed tool calls are recorded with `permissionDecision` and `errorCode`; session create/end/delete and tool confirmations are audited.
- Answering: when `AI_ASSISTANT_API_URL`, `AI_ASSISTANT_API_KEY` and `AI_ASSISTANT_MODEL` are set, answers are phrased by an OpenAI-compatible chat endpoint using only the tool result; otherwise the assistant returns a deterministic summary built from real tool data. `GET /api/v1/ai/settings` reports provider configuration without exposing secrets.
- Voice: voice sessions and transcript submission endpoints exist (`/ai/voice/sessions`, `/ai/voice/sessions/:id/transcript`) and reuse the same permissioned tool pipeline. Speech-to-text/text-to-speech providers are not configured (`AI_VOICE_STT_API_URL` / `AI_VOICE_TTS_API_URL` are unset), so audio transcription and synthesis are not active.
- Permissions: `analytics.dashboards.*` and `ai.assistant.*`, `ai.voice.use`, `ai.sessions.*`, `ai.settings.*` added to `packages/permissions`.

### Open items

- No speech-to-text or text-to-speech provider integration yet; write-action AI tools with confirmation are supported by the data model and endpoint but none are registered.
- BI dashboard and assistant UI pages are not built yet.
