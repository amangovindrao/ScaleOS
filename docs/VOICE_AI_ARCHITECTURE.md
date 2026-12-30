# Voice AI Architecture

Decision record: ADR-010. Module: M38. Orchestration: `docs/AI_ARCHITECTURE.md`. **Status: design only — no voice code is present in this setup; implementation is P5.**

## 1. Experience goals

- Tap the mic (or say the wake/stop words) and ask in natural speech: "What's on my plate today?", "Create a task to follow up with Acme tomorrow at 11", "How much is overdue on invoices?".
- The assistant answers aloud with concise, accurate information from real data; it never invents numbers.
- The user can **interrupt** at any time (barge-in); the assistant stops speaking immediately.
- Clear visible/audible states: **Idle → Listening → Thinking → Speaking → (Interrupted/Error)**, plus a text transcript and text input fallback.
- Works with touch-first mobile browsers; degrades to text chat if mic permission denied or AI runtime unavailable.

## 2. Pipeline

```mermaid
sequenceDiagram
    participant B as Browser
    participant GW as Voice Gateway (/ws/voice)
    participant STT as STT adapter
    participant O as Orchestrator (ADR-009)
    participant TTS as TTS adapter
    participant DB as ai_sessions / ai_messages / ai_tool_executions
    B->>GW: WS connect (session cookie) + start {mode, language}
    GW->>DB: create/resume ai_session
    loop Turn
        B->>GW: audio frames (16 kHz mono PCM) + VAD end-of-speech marker
        GW->>STT: stream audio
        STT-->>GW: partial + final transcript
        GW->>B: transcript.partial / transcript.final
        GW->>O: runTurn(text, ctx)
        alt tool call requiring confirmation
            O-->>B: confirmation.required (spoken + shown)
            B->>GW: confirm / cancel
        end
        O-->>GW: token stream / tool events
        GW->>TTS: stream sentences
        TTS-->>GW: audio chunks
        GW->>B: audio chunks (binary) + speaking state
        opt user interrupts
            B->>GW: interrupt (new speech detected)
            GW->>O: abort stream
            GW->>TTS: stop, flush
            GW-->>B: state.listening
        end
    end
    B->>GW: stop → GW closes session (status ended)
```

## 3. Transport & protocol

- **Endpoint:** `/ws/voice` on the API (reverse proxy must forward WebSocket upgrade). Auth: `scaleos_session` cookie during handshake; origin check; session bound to `{ userId, organizationId, membershipId }` at connect (re-validated on each turn; disconnect on membership change).
- **Messages:**
  - Client → server JSON: `{ type: "start", mode: "push_to_talk" | "conversation", language }`, `{ type: "stop" }`, `{ type: "interrupt" }`, `{ type: "confirm", confirmationId }`, `{ type: "cancel" }`, `{ type: "text", content }` (text fallback inside voice session).
  - Client → server binary: audio frames (PCM16 16 kHz mono; optional Opus if bandwidth-bound).
  - Server → client JSON: `state`, `transcript.partial`, `transcript.final`, `assistant.delta`, `tool.call`, `tool.result`, `confirmation.required`, `error`, `session.ended`, `usage`.
  - Server → client binary: TTS audio chunks (PCM16 or Opus with format header event).
- **Limits:** frame size, max turn audio 60 s, max session 30 min, idle timeout 2 min, messages per second throttled.
- **Reconnect:** session id + resumable last sequence number; on reconnect, missed final events are replayed from the stored turn, in-flight generation is cancelled (user repeats if needed).

## 4. Client audio responsibilities

- **Capture:** `navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })`; AudioWorklet downsampling to 16 kHz mono PCM; graceful fallback to `MediaRecorder` chunk upload if AudioWorklet unavailable.
- **VAD:** lightweight client-side voice-activity detection to end push-to-talk recording and to trigger `interrupt` when the user starts speaking during playback.
- **Playback:** Web Audio API queue; `interrupt` stops all scheduled buffers instantly; mobile autoplay policies respected by creating AudioContext on the user gesture that started the session.
- **UI states:** mic button with clear labels and ARIA live state text (Listening / Thinking / Speaking), transcript panel, text input always available.
- **Permissions:** request microphone only on explicit user action; explain why; handle denial with text fallback.

## 5. Adapters (self-hosted default, no paid dependency)

```ts
interface SttAdapter {
  stream?(opts: { language: string; sampleRate: 16000; signal: AbortSignal }): {
    push(chunk: Uint8Array): void;
    end(): Promise<{ text: string; confidence?: number; isFinal: true }>;
    onPartial(cb: (text: string) => void): void;
  };
  transcribeFile(file: Uint8Array, language: string): Promise<{ text: string }>;
}
interface TtsAdapter {
  synthesizeStream(input: { text: string; voice?: string; language: string; signal: AbortSignal }): AsyncIterable<Uint8Array>;
}
```

| Stage | Candidates (verify upstream licence/weights before adoption) | Notes |
| --- | --- | --- |
| STT | sherpa-onnx (Apache-2.0) streaming models; faster-whisper / whisper.cpp (MIT) for batch turns | Prefer streaming for partials; multilingual models enable Hindi/English code-switching later |
| TTS | Kokoro (Apache-2.0 as stated), Piper (MIT) | Sentence-level streaming; low-latency voices |
| LLM | Same provider adapter as text (`docs/AI_ARCHITECTURE.md`) | Voice system prompt adds brevity instruction (1–3 sentences) and "read numbers clearly" |
| Transport | Own WebSocket gateway (this design); LiveKit Agents (Apache-2.0) as scale-out | LiveKit when needing WebRTC robustness, telephony/SIP, or multi-party rooms |

Deployment: STT/TTS as separate HTTP/WS microservices or in-process ONNX runtimes behind adapters, selected via `STT_BASE_URL`/`TTS_BASE_URL` (or in-process flag in P5). Model files are not committed to the repository; a setup script downloads them to an ignored directory.

## 6. Latency budget (target, modest 4-core CPU / small GPU)

| Stage | Target |
| --- | --- |
| Speech end → final transcript | < 300 ms (batch tiny model) or < 150 ms after streaming finalize |
| First LLM token | < 700 ms |
| First TTS audio byte | < 400 ms after first clause |
| End-to-end to first audible word | < 1.8 s typical; visible "Thinking" state within 150 ms |

Tuning levers: small/quantized LLM for voice turns, clause-level TTS streaming, warm model processes (no cold start per request), avoiding round-trips for read-only tool calls by batching.

## 7. Speech confirmation safety

- Write/destructive tools triggered by voice **always** require explicit confirmation: assistant speaks a short summary ("I'll create a task 'Follow up with Acme' due tomorrow 11 AM for you. Confirm?"), and the UI shows Confirm/Cancel buttons; spoken "yes"/"confirm" or tap both send `confirm` with `confirmationId`.
- Ambiguous speech (low STT confidence, numbers/dates) → assistant repeats back for confirmation; never assumes dates when STT confidence is low.
- Confirmation expires (5 min) and is bound to the exact tool arguments; any change requires a new confirmation.

## 8. Conversation mode vs push-to-talk

- **Push-to-talk (default):** user holds/taps mic; ends when released or silence VAD detected. Most reliable on mobile networks.
- **Conversation mode:** continuous turns after each assistant reply; barge-in cancels playback and generation; auto-stops after N silent turns or idle timeout.

## 9. Privacy & retention

- Audio is streamed for processing and **not persisted by default**; an org setting may persist audio files via `files` (M12) with retention purge; transcripts follow `ai_messages` retention.
- Voice sessions are metered (seconds per plan) and limited by entitlements; errors never include raw audio.

## 10. Failure modes & tests

| Failure | Behaviour |
| --- | --- |
| Microphone unavailable/denied | Clear message, text input fallback stays usable |
| WebSocket drops | Auto-reconnect with backoff; pending response cancelled; "Connection lost" state; transcript persisted so far |
| STT/TTS service down | `error` event with friendly message; text mode still works via `/ai/sessions` |
| Slow LLM | "Still thinking…" state; cancel button; server-side timeout → error event |
| Barge-in race (user speaks while tool runs) | Generation aborted; completed write tools remain executed and are reported; no duplicate execution (idempotency keys) |
| Confirmation timeout | Tool not executed; assistant says it cancelled |

**Unit tests (fake STT/TTS/providers):** turn state machine, interrupt cancels generation and playback, confirmation gating for spoken writes, reconnect resume, limits enforcement, low-confidence confirmation prompt.
**Integration:** WebSocket auth + tenant binding, cross-tenant attempt rejected, quota enforcement.
**Browser check (P5):** manual/Playwright with fake audio devices where supported; visible states and text fallback verified at 390 px and 1280 px.
