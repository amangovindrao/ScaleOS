export type SpeechResultEvent = {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
};

export type SpeechRecognizer = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
};

type TinyAsrWord = { text: string; join?: boolean };
type TinyAsrEvent =
  | { type: 'commit'; words: TinyAsrWord[] }
  | { type: 'replace'; words: TinyAsrWord[] }
  | { type: 'partial'; open: TinyAsrWord[]; tail: TinyAsrWord[] };

const MODEL_CACHE_NAME = 'scaleos-tinyasr-v1';

const LANG_TO_MODEL: Record<string, { file: string; code: string }> = {
  en: { file: 'en-ru-uk.tzf.gz', code: 'en' },
  ru: { file: 'en-ru-uk.tzf.gz', code: 'ru' },
  uk: { file: 'en-ru-uk.tzf.gz', code: 'uk' },
  es: { file: 'en-es-it-pt.tzf.gz', code: 'es' },
  it: { file: 'en-es-it-pt.tzf.gz', code: 'it' },
  pt: { file: 'en-es-it-pt.tzf.gz', code: 'pt' },
  hi: { file: 'hi-mr-ur.tzf.gz', code: 'hi' },
  mr: { file: 'hi-mr-ur.tzf.gz', code: 'mr' },
  ur: { file: 'hi-mr-ur.tzf.gz', code: 'ur' },
  fr: { file: 'fr-de.tzf.gz', code: 'fr' },
  de: { file: 'fr-de.tzf.gz', code: 'de' },
  ar: { file: 'ar.tzf.gz', code: 'ar' },
  zh: { file: 'zh.tzf.gz', code: 'zh-Hans' },
  ja: { file: 'ja.tzf.gz', code: 'ja' },
  ko: { file: 'ko.tzf.gz', code: 'ko' },
  id: { file: 'id-ms.tzf.gz', code: 'id' },
  ms: { file: 'id-ms.tzf.gz', code: 'ms' },
  tr: { file: 'tr-az.tzf.gz', code: 'tr' },
  az: { file: 'tr-az.tzf.gz', code: 'az' },
  pl: { file: 'pl-cs-sk.tzf.gz', code: 'pl' },
  cs: { file: 'pl-cs-sk.tzf.gz', code: 'cs' },
  sk: { file: 'pl-cs-sk.tzf.gz', code: 'sk' },
  nl: { file: 'nl-sv-no-da-is-af.tzf.gz', code: 'nl' },
  sv: { file: 'nl-sv-no-da-is-af.tzf.gz', code: 'sv' },
  da: { file: 'nl-sv-no-da-is-af.tzf.gz', code: 'da' },
  vi: { file: 'vi.tzf.gz', code: 'vi' },
  bn: { file: 'gu-bn-pa-si-or-as.tzf.gz', code: 'bn' },
  gu: { file: 'gu-bn-pa-si-or-as.tzf.gz', code: 'gu' },
  pa: { file: 'gu-bn-pa-si-or-as.tzf.gz', code: 'pa' },
  ta: { file: 'ta-te-kn-ml.tzf.gz', code: 'ta' },
  te: { file: 'ta-te-kn-ml.tzf.gz', code: 'te' },
  kn: { file: 'ta-te-kn-ml.tzf.gz', code: 'kn' },
  ml: { file: 'ta-te-kn-ml.tzf.gz', code: 'ml' },
};

function resolveModelForLang(lang: string): { file: string; code: string } {
  const base = (lang || 'en').split(/[-_]/)[0]?.toLowerCase() || 'en';
  return LANG_TO_MODEL[base] ?? { file: 'en-ru-uk.tzf.gz', code: 'en' };
}

function joinWords(words: TinyAsrWord[]): string {
  let out = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w) continue;
    if (w.text === '\n' || w.text === '\n\n') {
      if (out && !out.endsWith(' ')) out += ' ';
      continue;
    }
    if (i > 0 && !w.join && out && !out.endsWith(' ')) out += ' ';
    out += w.text;
  }
  return out.trim();
}

async function fetchCachedArrayBuffer(url: string): Promise<ArrayBuffer> {
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(MODEL_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit && hit.ok) return await hit.arrayBuffer();
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      await cache.put(url, res.clone());
      return await res.arrayBuffer();
    } catch {
      // Fall back to direct fetch if Cache API is unavailable.
    }
  }
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return await res.arrayBuffer();
}

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf;
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).arrayBuffer();
}

async function pickWasm(): Promise<ArrayBuffer> {
  try {
    const relaxed = await fetchCachedArrayBuffer('/tinyasr/tinyasr-relaxed.wasm');
    if (WebAssembly.validate(relaxed)) return relaxed;
  } catch {
    // Fall back to baseline WASM.
  }
  return await fetchCachedArrayBuffer('/tinyasr/tinyasr.wasm');
}

type WorkerMessage = { type: string; file?: string; ev?: TinyAsrEvent[]; text?: string };
type WorkerListener = (msg: WorkerMessage) => void;

class TinyAsrEngine {
  private worker: Worker | null = null;
  private initPromise: Promise<void> | null = null;
  private loadedModels = new Map<string, Promise<void>>();
  private listeners = new Set<WorkerListener>();

  subscribe(fn: WorkerListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  post(msg: Record<string, unknown>, transfer?: Transferable[]) {
    this.worker?.postMessage(msg, transfer ?? []);
  }

  async ensureReady(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      const worker = new Worker('/tinyasr/worker.js');
      this.worker = worker;

      const ready = new Promise<void>((resolve, reject) => {
        const onMsg = (ev: MessageEvent<WorkerMessage>) => {
          const m = ev.data;
          if (m.type === 'ready') {
            resolve();
          } else if (m.type === 'error' && !this.loadedModels.size) {
            reject(new Error(m.text || 'tinyasr failed to initialize'));
          }
          for (const listener of this.listeners) listener(m);
        };
        worker.addEventListener('message', onMsg);
        worker.addEventListener('error', (err) => reject(new Error(err.message || 'tinyasr worker error')));
      });

      const [wasm, vadGz] = await Promise.all([
        pickWasm(),
        fetchCachedArrayBuffer('/tinyasr/silero_vad.onnx.gz'),
      ]);
      const vad = await gunzip(vadGz);
      worker.postMessage({ type: 'init', wasm, vad }, [wasm, vad]);
      await ready;
    })().catch((err) => {
      this.initPromise = null;
      this.worker?.terminate();
      this.worker = null;
      throw err;
    });
    return this.initPromise;
  }

  async ensureModel(file: string): Promise<void> {
    await this.ensureReady();
    const existing = this.loadedModels.get(file);
    if (existing) return existing;

    const loading = (async () => {
      const gz = await fetchCachedArrayBuffer(`/api/v1/brad/asr/models/${encodeURIComponent(file)}`);
      const buf = await gunzip(gz);
      await new Promise<void>((resolve, reject) => {
        const unsub = this.subscribe((m) => {
          if (m.type === 'loaded' && m.file === file) {
            unsub();
            resolve();
          } else if (m.type === 'error') {
            unsub();
            reject(new Error(m.text || `Could not load ${file}`));
          }
        });
        this.post({ type: 'model', file, buf }, [buf]);
      });
    })().catch((err) => {
      this.loadedModels.delete(file);
      throw err;
    });

    this.loadedModels.set(file, loading);
    return loading;
  }
}

let sharedEngine: TinyAsrEngine | null = null;
function getEngine(): TinyAsrEngine {
  if (!sharedEngine) sharedEngine = new TinyAsrEngine();
  return sharedEngine;
}

export function preloadTinyAsr(lang = 'en'): void {
  if (typeof window === 'undefined' || typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') return;
  const { file } = resolveModelForLang(lang);
  void getEngine().ensureModel(file).catch(() => undefined);
}

class TinyAsrRecognizer implements SpeechRecognizer {
  lang = 'en-IN';
  continuous = true;
  interimResults = true;
  onstart: (() => void) | null = null;
  onresult: ((event: SpeechResultEvent) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;

  private active = false;
  private stopped = false;
  private sessionReady = false;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private unsub: (() => void) | null = null;
  private pendingChunks: Float32Array[] = [];

  start() {
    if (this.active) return;
    this.active = true;
    this.stopped = false;
    this.sessionReady = false;
    this.pendingChunks = [];
    void this.run();
  }

  stop() {
    this.teardown(false);
  }

  abort() {
    this.teardown(true);
  }

  private emitResult(transcript: string, isFinal: boolean) {
    if (!transcript || !this.onresult) return;
    const item = Object.assign([{ transcript }], { isFinal });
    this.onresult({ resultIndex: 0, results: [item] });
  }

  private async openMic(raw: boolean) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: raw ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : true,
    });
    if (this.stopped) {
      stream.getTracks().forEach((t) => t.stop());
      return null;
    }
    const ctx = new AudioContext();
    await ctx.audioWorklet.addModule('/tinyasr/worklet.js');
    if (this.stopped) {
      stream.getTracks().forEach((t) => t.stop());
      await ctx.close().catch(() => undefined);
      return null;
    }
    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'tinyasr-mic');
    src.connect(node);
    if (ctx.state === 'suspended') await ctx.resume();
    return { stream, ctx, node };
  }

  private async run() {
    const engine = getEngine();
    const { file, code } = resolveModelForLang(this.lang);

    try {
      const mic = await this.openMic(true);
      if (!mic || this.stopped) return;
      this.stream = mic.stream;
      this.ctx = mic.ctx;
      this.node = mic.node;

      let peak = 0;
      let heard = 0;
      let raw = true;

      const attachAudio = (node: AudioWorkletNode) => {
        node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
          if (this.stopped) return;
          const chunk = ev.data;
          for (let i = 0; i < chunk.length; i++) {
            const v = Math.abs(chunk[i] ?? 0);
            if (v > peak) peak = v;
          }
          heard += chunk.length;
          if (heard >= 2 * 16000 && peak < 0.001 && raw) {
            raw = false;
            heard = 0;
            this.closeAudio();
            void this.openMic(false)
              .then((fallback) => {
                if (!fallback || this.stopped) return;
                this.stream = fallback.stream;
                this.ctx = fallback.ctx;
                this.node = fallback.node;
                attachAudio(fallback.node);
              })
              .catch(() => undefined);
          }
          if (this.sessionReady) {
            engine.post({ type: 'audio', x: chunk }, [chunk.buffer]);
          } else {
            // Keep up to ~10 s of audio while the model finishes loading.
            if (this.pendingChunks.length < 250) this.pendingChunks.push(chunk);
          }
        };
      };
      attachAudio(mic.node);

      this.onstart?.();
      await engine.ensureModel(file);
      if (this.stopped) return;

      this.unsub = engine.subscribe((m) => {
        if (m.type === 'events' && m.ev) {
          for (const e of m.ev) {
            if (e.type === 'commit' || e.type === 'replace') {
              const text = joinWords(e.words);
              if (text) this.emitResult(text, true);
            } else if (e.type === 'partial' && this.interimResults) {
              const text = joinWords([...e.open, ...e.tail]);
              if (text) this.emitResult(text, false);
            }
          }
        } else if (m.type === 'error' && !this.stopped) {
          this.onerror?.({ error: 'network' });
          this.teardown(true);
        }
      });

      await new Promise<void>((resolve, reject) => {
        const unsubStart = engine.subscribe((m) => {
          if (m.type === 'started') {
            unsubStart();
            resolve();
          } else if (m.type === 'error') {
            unsubStart();
            reject(new Error(m.text || 'tinyasr start failed'));
          }
        });
        engine.post({ type: 'start', file, lang: code });
      });

      if (this.stopped) {
        engine.post({ type: 'abort' });
        return;
      }

      this.sessionReady = true;
      for (const chunk of this.pendingChunks) {
        engine.post({ type: 'audio', x: chunk }, [chunk.buffer]);
      }
      this.pendingChunks = [];
    } catch (err) {
      if (this.stopped) return;
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.onerror?.({ error: 'not-allowed' });
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.onerror?.({ error: 'audio-capture' });
      } else {
        this.onerror?.({ error: 'network' });
      }
      this.teardown(true);
    }
  }

  private closeAudio() {
    if (this.node) {
      this.node.port.onmessage = null;
      this.node.disconnect();
      this.node = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }

  private teardown(aborted: boolean) {
    if (!this.active && this.stopped) return;
    this.active = false;
    this.stopped = true;
    this.closeAudio();

    const engine = sharedEngine;
    if (this.sessionReady && engine) {
      this.sessionReady = false;
      if (aborted) {
        this.unsub?.();
        this.unsub = null;
        engine.post({ type: 'abort' });
        this.onend?.();
      } else {
        let finished = false;
        const done = () => {
          if (finished) return;
          finished = true;
          window.clearTimeout(timer);
          finishUnsub();
          this.unsub?.();
          this.unsub = null;
          this.onend?.();
        };
        const finishUnsub = engine.subscribe((m) => {
          if (m.type === 'stopped' || m.type === 'error') done();
        });
        const timer = window.setTimeout(done, 2000);
        engine.post({ type: 'stop' });
      }
      return;
    }

    this.unsub?.();
    this.unsub = null;
    this.onend?.();
  }
}

export function createRecognizer(): SpeechRecognizer | null {
  if (
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof WebAssembly !== 'undefined' &&
    typeof AudioContext !== 'undefined'
  ) {
    return new TinyAsrRecognizer();
  }
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognizer;
    webkitSpeechRecognition?: new () => SpeechRecognizer;
  };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export async function unlockMicrophone() {
  if (!navigator.mediaDevices?.getUserMedia) return;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((track) => track.stop());
}

export async function microphoneState(): Promise<PermissionState | 'unknown'> {
  try {
    const status = await navigator.permissions?.query({ name: 'microphone' });
    return status?.state ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export function readSpeech(event: SpeechResultEvent) {
  let interim = '';
  let finalText = '';
  for (let i = event.resultIndex; i < event.results.length; i += 1) {
    const piece = event.results[i];
    const said = piece?.[0]?.transcript?.trim() ?? '';
    if (!said) continue;
    if (piece?.isFinal) finalText += `${said} `;
    else interim += `${said} `;
  }
  return { interim: interim.trim(), finalText: finalText.trim() };
}
