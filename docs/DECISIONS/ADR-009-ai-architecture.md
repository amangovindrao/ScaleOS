# ADR-009: Provider-agnostic, tool-using AI orchestration with self-hosted default

- **Status:** Accepted (implementation scheduled in P5; foundational tables in this setup)
- **Date:** 2026-12-20

## Context

The assistant must answer questions about a user's agency data and execute workflows ("create a task for tomorrow", "mark this deal as won after confirmation"). Requirements: no mandatory paid API, tenant isolation, permission enforcement identical to REST, auditability, honesty (no invented data), and the ability to swap models (local or hosted) without touching business code.

## Options

| Option | Control / privacy | Cost | Flexibility | Risk |
| --- | --- | --- | --- | --- |
| **A. Own orchestration layer + provider adapter (OpenAI-compatible chat completions)** with self-hosted default (Ollama MIT / vLLM Apache-2.0) | Data stays on your infrastructure; per-org model routing possible | Infra/GPU cost only | Swap any OpenAI-compatible endpoint or local runtime via config | We own the loop: tool-call parsing, retries, guardrails |
| B. Managed agent framework/SDK (vendor assistants, hosted agent runtimes) | Data leaves infrastructure | Per-token cost, lock-in | Fast start | Paid dependency, version drift, less control over tenant context |
| C. Framework orchestration library only (LangChain.js etc.) | Neutral | Free | Faster prototyping | Heavy abstraction; still need our own permission/tool layer; frequent breaking changes |
| D. Fine-tuned model per tenant | Highest customisation | High training/ops cost | — | Premature; privacy/overfitting issues |

## Decision

Choose **A** with minimal internal abstractions (no heavy framework):

1. **Provider adapter (`AiProvider`)** — `chatStream(messages, tools, options)`, `embed(texts)`. Default wire protocol: OpenAI-compatible `/v1/chat/completions` with streaming and function/tool calls. Adapters: `ollama` (default local), `openai-compatible` (vLLM, LM Studio, hosted providers via base URL + optional key). Configured by env + per-org settings (model name, temperature caps, enabled tools). If a model lacks native tool calling, fall back to strict JSON-schema tool-call parsing with validation + one repair attempt.
2. **Orchestrator** — builds system prompt (role, locale, safety rules, available tool list filtered by the caller's permissions), runs the bounded tool-call loop (max iterations e.g. 8), validates every tool argument with zod, emits structured events (`token`, `tool_call`, `tool_result`, `confirmation_required`, `done`, `error`).
3. **Tool registry** — typed business tools (`name`, `description`, `inputSchema`, `permission`, `riskLevel: read | draft | write | destructive`, `execute(ctx, input)`). `execute` receives the authenticated `TenantContext` and calls the owning module's service — **never raw SQL, never the model's own credentials**. Tenant id always comes from the context, never from model arguments.
4. **Permission + tenant enforcement** — evaluator from `@scaleon/permissions` runs before `execute`; RLS applies inside the service transaction. Denials are returned as a generic refusal (no existence leaks).
5. **Confirmation gates** — `write` and `destructive` tools require explicit user confirmation bound to a server-generated `confirmation_id` stored on `ai_tool_executions` (`awaiting_confirmation` → `approved`/`rejected` → `executed`). Confirmation prompts state exactly what will change. Destructive tools also require the user's own permission.
6. **Grounding, not memory** — business facts come from tool results (structured queries) or knowledge-base retrieval (M34) with citations. Prompts explicitly instruct the model to say "I don't have that data" rather than estimate. Retrieval starts with PostgreSQL full-text search over approved KB pages; pgvector hybrid retrieval is added only when semantic need is measured.
7. **Audit & metering** — every request records session/messages; every tool execution row (tool, redacted args, decision, status, duration); token/voice usage recorded for entitlements (M35). Raw prompts/messages are tenant data governed by retention settings; secrets never enter prompts.
8. **Prompt-injection defence** — tool output and retrieved documents are untrusted content (delimited and labelled as data); only the model's tool-call channel can trigger tools; all tool calls still pass permission checks and confirmation gates; regression fixtures in tests.

## Consequences

- Works offline with a local model server; hosted models are configuration only.
- We own the loop's reliability: iteration limits, timeouts, cancellation, structured errors, no automatic retries for write tools (idempotency keys instead).
- Model quality varies; tool schemas and prompts are evaluated with a small golden test set (evals) before switching default models.
- No AI feature is required for the rest of ScaleOn OS to function.
