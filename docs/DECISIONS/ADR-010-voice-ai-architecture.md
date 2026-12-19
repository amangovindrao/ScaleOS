# ADR-010: Voice-first pipeline — streaming STT → LLM → TTS over WebSocket, LiveKit Agents as scale-out option

- **Status:** Accepted (implementation scheduled in P5)
- **Date:** 2026-12-20

## Context

Voice is the primary interaction surface for mobile leaders: tap mic (push-to-talk) or start a conversation, speak naturally, hear answers streamed back, and interrupt at any time (barge-in). It must run with open-source components and no paid API by default, tolerate imperfect networks, stay tenant-safe, and show state clearly ("listening / thinking / speaking").

## Options

| Option | Latency | Complexity | Free/OSS | Fit |
| --- | --- | --- | --- | --- |
| **A. Custom WebSocket voice gateway inside the API process**: browser captures audio (AudioWorklet, 16 kHz mono PCM/Opus via WebCodecs or MediaRecorder chunks) → streaming STT → orchestrator (ADR-009) → streaming TTS → audio chunks back | Good (~1–2 s turn latency with streaming); barge-in feasible | Moderate: turn detection, VAD, playback queue, reconnection | Yes: whisper.cpp/faster-whisper (MIT), sherpa-onnx (Apache-2.0), Kokoro (Apache-2.0), Piper (MIT), Ollama/vLLM | Direct control, no extra media server, works on shared hosting |
| B. LiveKit Agents (Apache-2.0) with WebRTC room, agent worker, Silero VAD, turn detector | Best real-time, telephony/SIP, multi-party, built-in interruption handling | Higher: LiveKit server + agent workers + tokens | Yes (self-hosted LiveKit OSS) | Strong upgrade path for telephony and scale |
| C. Browser Web Speech API (SpeechRecognition + SpeechSynthesis) | Lowest (no server STT/TTS) | Low | Browser-dependent (Chrome-centric, cloud-backed internally, not consistent/private) | Rejected as primary: not cross-browser, privacy ambiguity, poor control |
| D. Hosted realtime voice APIs | Lowest | Low | No — paid, data leaves infra | Optional adapter later only |

## Decision

Choose **A** for P5, with interfaces designed so **B (LiveKit Agents)** can replace the transport without changing orchestration/tools:

- **Transport:** WebSocket endpoint `/ws/voice` (authenticated by session cookie/handshake token, tenant context bound to the socket). Messages: JSON control events (`start`, `stop`, `interrupt`, `confirm`, `text_fallback`) + binary audio frames. Session resumable via session id.
- **Client audio:** capture 16 kHz mono PCM via `AudioWorklet` (fallback to `MediaRecorder`); VAD in browser for push-to-talk stop and barge-in; playback via Web Audio API with an interruptible queue; always show visible state and a working text input fallback.
- **Pipeline (turn-based with streaming):** VAD/endpointing → **STT adapter** (default self-hosted streaming transcription such as sherpa-onnx or faster-whisper behind an HTTP/WebSocket adapter; final transcript confirmed) → **Orchestrator (ADR-009)** → **TTS adapter** (self-hosted Kokoro or Piper; streams sentence-by-sentence audio chunks) → playback. Barge-in sends `interrupt`, cancels LLM/TTS streams, clears playback, and remembers the partial assistant turn in the transcript.
- **Confirmed destructive actions:** spoken confirmation ("Yes, delete it") maps to the explicit `confirm` control message with `confirmation_id`; timeouts cancel.
- **Language:** per-session language (defaults from user profile; `en-IN` English + Hindi planned via multilingual STT/TTS models); never mix languages silently.
- **Limits & quotas:** max audio seconds per turn, max session minutes (entitlement), concurrent voice sessions per user/org; rate limits; audio upload size cap.
- **Privacy:** audio is processed in-memory/streamed; persisted only if org setting enables transcript/audio retention; audio files (if stored) go through M12 with tenant-scoped signed URLs.
- **Observability:** latency marks per stage (speech end → STT final → first token → first audio byte), error codes, no raw audio in logs.
- **Scalability path:** voice gateway can be split into its own stateless container (`/ws/voice` routed by sticky sessions or session id lookup); switch to LiveKit Agents (option B) for WebRTC/SIP/telephony and multi-party.

## Consequences

- No paid dependency; a modest CPU/GPU host can run STT+TTS; latency depends on model sizes (tiny/base STT, small LLM, lightweight TTS) — tuned per deployment.
- Turn-based pipeline is simpler to debug than full-duplex speech-to-speech; perceived latency is reduced by streaming and sentence-level TTS.
- License note: non-npm AI components (Ollama, llama.cpp, whisper.cpp, sherpa-onnx, Kokoro, Piper, LiveKit) are cited from upstream project statements; verify their licence files and model-weight licences before redistributing or offering hosted service.
