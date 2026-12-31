'use client';

import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { api, csrfHeader, describeError } from '@/lib/api';
import {
  DRAG_THRESHOLD,
  clampBradPosition,
  defaultBradPosition,
  panelPlacement,
  readBradPosition,
  saveBradPosition,
} from '@/lib/brad-dock';
import {
  createRecognizer,
  microphoneState,
  preloadTinyAsr,
  readSpeech,
  unlockMicrophone,
  type SpeechRecognizer,
} from '@/lib/brad-listen';
import { ultronFx } from '@/lib/brad-voice';
import { BradOrb } from './BradOrb';

const spokenReminders = new Set<string>();

interface BradStatus {
  keySet: boolean;
  keyHint: string | null;
  voiceInput: boolean;
  spokenReplies: boolean;
  wakeWord: boolean;
  memory: boolean;
  history: boolean;
}

interface Line {
  who: 'you' | 'brad';
  text: string;
}

interface ChatReply {
  reply: string;
  pending: { id: string; summary: string } | null;
  navigate: string | null;
  draft: { to?: string; subject?: string; body?: string } | null;
}

type Recognizer = SpeechRecognizer;

type PipHost = Window & {
  documentPictureInPicture?: {
    requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
    window: Window | null;
  };
};

function recognizer(): Recognizer | null {
  return createRecognizer();
}

function copyStyles(from: Document, to: Document) {
  for (const sheet of Array.from(from.styleSheets)) {
    try {
      const css = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join('');
      const style = to.createElement('style');
      style.textContent = css;
      to.head.appendChild(style);
    } catch {
      if (!sheet.href) continue;
      const link = to.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href;
      to.head.appendChild(link);
    }
  }
  to.documentElement.className = from.documentElement.className;
  to.body.className = `${from.body.className} bg-background text-text`;
  to.body.style.margin = '0';
  to.body.style.minHeight = '100vh';
  to.title = 'Brad';
}

/** Loaded only after the workspace has Brad switched on. */
export function BradDock() {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(() =>
    typeof window === 'undefined' ? { x: 0, y: 0 } : readBradPosition(window.innerWidth, window.innerHeight),
  );
  const [pip, setPip] = useState<Window | null>(null);
  const drag = useRef({
    active: false,
    moved: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
  });
  const startListenRef = useRef(false);
  const primedMicRef = useRef<Recognizer | null>(null);

  const primeListen = () => {
    preloadTinyAsr(navigator.language || 'en-IN');
    void unlockMicrophone().catch(() => undefined);
    const r = recognizer();
    if (!r) return;
    r.lang = navigator.language || 'en-IN';
    r.continuous = true;
    r.interimResults = true;
    r.onstart = () => undefined;
    r.onresult = () => undefined;
    r.onerror = () => {
      if (primedMicRef.current === r) primedMicRef.current = null;
    };
    try {
      r.start();
      primedMicRef.current = r;
    } catch {
      primedMicRef.current = null;
    }
  };

  useEffect(() => {
    const onResize = () =>
      setPos((p) => clampBradPosition(p.x, p.y, window.innerWidth, window.innerHeight));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const closePip = useCallback(() => {
    const current = pip;
    setPip(null);
    if (current && !current.closed) current.close();
  }, [pip]);

  const popOut = useCallback(async () => {
    const host = window as PipHost;
    if (!host.documentPictureInPicture) return false;
    try {
      const win = await host.documentPictureInPicture.requestWindow({ width: 400, height: 640 });
      copyStyles(document, win.document);
      const mount = win.document.createElement('div');
      mount.id = 'brad-pip-root';
      win.document.body.replaceChildren(mount);
      win.addEventListener('pagehide', () => setPip(null));
      setPip(win);
      window.setTimeout(() => {
        if (win.closed || !mount.childElementCount) setPip(null);
      }, 400);
      return true;
    } catch {
      return false;
    }
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or already-released pointers can skip capture; window listeners still drag.
    }
    drag.current = {
      active: true,
      moved: false,
      sx: event.clientX,
      sy: event.clientY,
      ox: pos.x,
      oy: pos.y,
    };
  };

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!drag.current.active) return;
      const dx = event.clientX - drag.current.sx;
      const dy = event.clientY - drag.current.sy;
      if (!drag.current.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      drag.current.moved = true;
      setPos(
        clampBradPosition(drag.current.ox + dx, drag.current.oy + dy, window.innerWidth, window.innerHeight),
      );
    };
    const up = () => {
      if (!drag.current.active) return;
      drag.current.active = false;
      if (drag.current.moved) {
        setPos((p) => {
          saveBradPosition(p);
          return p;
        });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  const toggleOpen = () => {
    if (drag.current.moved) {
      drag.current.moved = false;
      return;
    }
    setOpen((wasOpen) => {
      const next = !wasOpen;
      startListenRef.current = next;
      if (next) primeListen();
      else {
        try {
          primedMicRef.current?.abort();
        } catch {
          primedMicRef.current?.stop();
        }
        primedMicRef.current = null;
        closePip();
      }
      return next;
    });
  };

  const panel = open ? (
    <BradPanel
      orb={pos}
      pip={pip}
      startListenRef={startListenRef}
      primedMicRef={primedMicRef}
      onClose={() => {
        setOpen(false);
        closePip();
      }}
      onPopOut={() => void popOut()}
      onDock={closePip}
    />
  ) : null;

  return (
    <>
      {pip ? null : (
        <button
          type="button"
          aria-label={open ? 'Close Brad' : 'Talk to Brad'}
          aria-expanded={open}
          onPointerDown={onPointerDown}
          onClick={toggleOpen}
          className="fixed z-[80] flex h-16 w-16 cursor-grab touch-none items-center justify-center rounded-full border border-border bg-surface shadow-e3 active:cursor-grabbing focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          style={{ left: pos.x, top: pos.y }}
        >
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#140808]">
            <BradOrb size={56} active={open} />
          </span>
        </button>
      )}
      {pip && panel
        ? createPortal(panel, pip.document.getElementById('brad-pip-root') ?? pip.document.body)
        : panel}
    </>
  );
}

function BradPanel({
  orb,
  pip,
  startListenRef,
  primedMicRef,
  onClose,
  onPopOut,
  onDock,
}: {
  orb: { x: number; y: number };
  pip: Window | null;
  startListenRef: MutableRefObject<boolean>;
  primedMicRef: MutableRefObject<Recognizer | null>;
  onClose: () => void;
  onPopOut: () => void;
  onDock: () => void;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<BradStatus | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [pending, setPending] = useState<ChatReply['pending']>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [speakOn, setSpeakOn] = useState(true);
  const voiceMode = useRef(true);
  const [speaking, setSpeaking] = useState(false);
  const mic = useRef<Recognizer | null>(null);
  const log = useRef<HTMLDivElement | null>(null);
  const sendRef = useRef<(message: string, spoken: boolean) => Promise<void>>(() => Promise.resolve());
  const listenRef = useRef<(wake?: boolean, existing?: Recognizer | null) => void>(() => undefined);
  const wantListen = useRef(false);
  const greeted = useRef(false);

  useEffect(() => {
    api<BradStatus>('/brad/status')
      .then(async (s) => {
        setStatus(s);
        if (s.history) {
          const h = await api<{ items: Array<{ role: string; content: string }> }>('/brad/history');
          const history: Line[] = h.items.map((m) => ({
            who: m.role === 'user' ? 'you' : 'brad',
            text: m.content,
          }));
          setLines((current) => [
            ...history,
            ...current.filter((line) => line.text === 'Hello sir! Great to see you. How may I help you today?'),
          ]);
        }
      })
      .catch((e: unknown) => setError(describeError(e)));
  }, []);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [lines, pending, heard]);

  const say = useCallback(
    async (reply: string) => {
      if (!status?.spokenReplies || !speakOn) return;
      try {
        const blob = await speakRequest(reply);
        const context = new AudioContext();
        if (context.state === 'suspended') await context.resume();
        const decoded = await context.decodeAudioData(await blob.arrayBuffer());
        const mono = decoded.getChannelData(0);
        const buffer = context.createBuffer(1, mono.length, decoded.sampleRate);
        const effected = ultronFx(mono, decoded.sampleRate);
        buffer.copyToChannel(new Float32Array(effected), 0);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        setSpeaking(true);
        await new Promise<void>((resolve) => {
          let finished = false;
          const done = () => {
            if (finished) return;
            finished = true;
            void context.close();
            resolve();
          };
          source.onended = done;
          source.start();
          window.setTimeout(done, Math.ceil(decoded.duration * 1000) + 400);
        });
        setSpeaking(false);
      } catch {
        setSpeaking(false);
      }
    },
    [status, speakOn],
  );

  useEffect(() => {
    if (!status) return;
    let stopped = false;
    const announce = async () => {
      try {
        const reminders = await api<{ items: Array<{ id: string; text: string }> }>('/brad/reminders');
        const reminder = reminders.items.find((item) => !spokenReminders.has(item.id));
        if (reminder && !stopped) {
          spokenReminders.add(reminder.id);
          setLines((current) => [...current, { who: 'brad', text: reminder.text }]);
          await say(reminder.text);
          return;
        }
        const inbox = await api<{
          items: Array<{
            id: string;
            fromName: string;
            kind: string;
            status: string;
            urgent: boolean;
          }>;
        }>('/brad/inbox');
        const next = inbox.items.find((item) => item.status === 'pending');
        if (!next || stopped) return;
        const line = `${next.urgent ? 'Urgent. ' : ''}${next.fromName} sent this ${next.kind}. Say show it.`;
        setLines((current) => [...current, { who: 'brad', text: line }]);
        await say(line);
        await api(`/brad/inbox/${next.id}/spoken`, { method: 'POST', body: {} });
      } catch {
        // Inbox checks stay quiet; the next poll tries again.
      }
    };
    void announce();
    const timer = window.setInterval(() => void announce(), 8000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [status, say]);

  const send = useCallback(
    async (message: string, spoken: boolean) => {
      const clean = message.trim();
      if (!clean || busy) return;
      wantListen.current = false;
      mic.current?.stop();
      setBusy(true);
      setError(null);
      setHeard('');
      setLines((l) => [...l, { who: 'you', text: clean }]);
      try {
        const out = await api<ChatReply>('/brad/chat', {
          method: 'POST',
          body: { message: clean, spoken },
        });
        setLines((l) => [...l, { who: 'brad', text: out.reply }]);
        setPending(out.pending);
        if (out.draft) {
          const d = out.draft;
          window.location.href = `mailto:${encodeURIComponent(d.to ?? '')}?subject=${encodeURIComponent(d.subject ?? '')}&body=${encodeURIComponent(d.body ?? '')}`;
        }
        if (out.navigate) router.push(out.navigate);
        setBusy(false);
        await say(out.reply);
        if (spoken && voiceMode.current && !out.pending) listenRef.current(false);
      } catch (e) {
        setError(describeError(e));
        setBusy(false);
      }
    },
    [busy, router, say],
  );
  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const decide = async (approve: boolean) => {
    if (!pending || deciding) return;
    setDeciding(true);
    setError(null);
    try {
      const out = await api<{ reply: string }>(
        `/brad/actions/${pending.id}/${approve ? 'confirm' : 'decline'}`,
        { method: 'POST', body: {} },
      );
      setLines((l) => [...l, { who: 'brad', text: out.reply }]);
      setPending(null);
      router.refresh();
      setDeciding(false);
      await say(out.reply);
      if (voiceMode.current) listenRef.current(false);
    } catch (e) {
      setError(describeError(e));
      setDeciding(false);
    }
  };

  const listen = (wake = false, existing?: Recognizer | null) => {
    const r = existing ?? recognizer();
    if (!r) {
      setError('This browser cannot listen. Please type instead.');
      return;
    }
    wantListen.current = true;
    if (!existing) {
      try {
        mic.current?.abort();
      } catch {
        mic.current?.stop();
      }
    }
    r.lang = navigator.language || 'en-IN';
    r.continuous = true;
    r.interimResults = true;
    r.onstart = () => {
      setListening(true);
      setError(null);
    };
    r.onresult = (event) => {
      const { interim, finalText: heardNow } = readSpeech(event);
      if (interim) setHeard(interim);
      if (!heardNow) return;
      if (wake) {
        const m = /\bbrad\b[,:]?\s*(.*)$/i.exec(heardNow);
        if (m?.[1]) void sendRef.current(m[1], true);
        return;
      }
      wantListen.current = false;
      setHeard('');
      void sendRef.current(heardNow, true);
    };
    r.onend = () => {
      setListening(false);
      if (wantListen.current && mic.current === r) {
        try {
          r.start();
        } catch {
          listenRef.current(wake);
        }
      }
    };
    r.onerror = (event) => {
      const code = event.error ?? '';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        void microphoneState().then((state) => {
          if (state === 'granted') {
            setError('The microphone is allowed. Tap Mic and speak again.');
            return;
          }
          wantListen.current = false;
          setError('Allow the microphone for this site, then tap the mic.');
        });
      } else if (code === 'audio-capture') {
        wantListen.current = false;
        setError('No microphone was found. Please type instead.');
      } else if (code !== 'no-speech' && code !== 'aborted') {
        setError('Brad could not hear that. Tap the mic and try again.');
      }
      setListening(false);
    };
    mic.current = r;
    if (existing) {
      setListening(true);
      try {
        r.start();
      } catch {
        // Already running from the click that opened Brad.
      }
      return;
    }
    try {
      r.start();
    } catch {
      setListening(false);
      setError('Tap the mic to start listening.');
    }
  };
  useEffect(() => {
    listenRef.current = listen;
  });

  useEffect(() => {
    if (!status) return;
    const beginListen = () => {
      if (!status.keySet || !status.voiceInput || !startListenRef.current) return;
      startListenRef.current = false;
      const primed = primedMicRef.current;
      primedMicRef.current = null;
      listenRef.current(false, primed);
    };
    if (!greeted.current) {
      greeted.current = true;
      const hello = 'Hello sir! Great to see you. How may I help you today?';
      setLines((current) =>
        current.some((line) => line.text === hello) ? current : [...current, { who: 'brad', text: hello }],
      );
      void say(hello).then(beginListen);
      return;
    }
    if (!status.keySet) {
      try {
        primedMicRef.current?.abort();
      } catch {
        primedMicRef.current?.stop();
      }
      primedMicRef.current = null;
      return;
    }
    beginListen();
  }, [status, startListenRef, primedMicRef, say]);

  useEffect(
    () => () => {
      wantListen.current = false;
      const r = mic.current;
      mic.current = null;
      try {
        r?.abort();
      } catch {
        r?.stop();
      }
    },
    [],
  );

  const saveKey = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api<{ keyHint: string }>('/brad/key', {
        method: 'POST',
        body: { key: keyInput.trim() },
      });
      setStatus((s) => (s ? { ...s, keySet: true, keyHint: out.keyHint } : s));
      setKeyInput('');
      const hello = 'Hello sir! Great to see you. How may I help you today?';
      setLines([{ who: 'brad', text: hello }]);
      greeted.current = true;
      void say(hello).then(() => listenRef.current(false));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const view = pip ?? window;
  const panelW = Math.min(384, view.innerWidth - 24);
  const panelH = Math.min(Math.round(view.innerHeight * 0.78), 640);
  const place = pip
    ? { left: 8, top: 8 }
    : panelPlacement(
        orb.x || orb.y ? orb : defaultBradPosition(view.innerWidth, view.innerHeight),
        view.innerWidth,
        view.innerHeight,
        panelW,
        panelH,
      );
  const canPip = typeof window !== 'undefined';
  const phase = speaking ? 'Speaking…' : busy ? 'Thinking…' : listening ? 'Listening…' : 'Ready';

  return (
    <section
      role="dialog"
      aria-label="Brad"
            className="brad-panel fixed z-[80] flex flex-col overflow-hidden rounded-2xl border border-white/70 bg-surface/95 text-text shadow-e3 backdrop-blur-md"
      style={{
        left: place.left,
        top: place.top,
        width: pip ? 'calc(100vw - 16px)' : panelW,
        maxHeight: pip ? 'calc(100vh - 16px)' : panelH,
        height: pip ? 'calc(100vh - 16px)' : undefined,
      }}
    >
      <header className="flex items-center justify-between border-b border-border px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#140808]">
            <BradOrb size={44} active={busy || listening || speaking} />
          </span>
          <div>
            <strong className="block tracking-wide">Brad</strong>
            <span className="text-xs text-text-muted" role="status">
              {phase}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 text-sm">
          {status?.spokenReplies ? (
            <label className="flex items-center gap-1 text-text-muted">
              <input type="checkbox" checked={speakOn} onChange={(e) => setSpeakOn(e.target.checked)} /> Speak
            </label>
          ) : null}
          {canPip ? (
            <button
              type="button"
              onClick={pip ? onDock : onPopOut}
              className="rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-primary-soft"
            >
              {pip ? 'Dock' : 'Keep on top'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Brad"
            className="rounded px-2 py-1 hover:bg-surface-subtle"
          >
            ✕
          </button>
        </div>
      </header>

      {!status ? (
        <p className="p-4 text-sm text-text-muted" role="status">
          Waking Brad…
        </p>
      ) : !status.keySet ? (
        <>
          {lines[0] ? <p className="px-4 pt-4 text-sm">{lines[0].text}</p> : null}
        <form
          className="space-y-3 p-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void saveKey();
          }}
        >
          <p>Paste your own Google Gemini API key. Brad uses your key only, and it is stored encrypted.</p>
          <p className="text-text-muted">
            On Google&apos;s free tier, Google may use what you send to improve its products.
          </p>
          <label className="block">
            <span className="sr-only">Google Gemini API key</span>
            <input
              type="password"
              autoComplete="off"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-text"
              placeholder="Gemini API key"
            />
          </label>
          <button
            type="submit"
            disabled={busy || keyInput.trim().length < 20}
            className="rounded-md bg-primary px-3 py-2 font-semibold text-primary-text disabled:opacity-50"
          >
            Save key
          </button>
        </form>
        </>
      ) : (
        <>
          <div ref={log} className="scroll-area flex-1 space-y-2 overflow-y-auto p-4 text-sm" aria-live="polite">
            {lines.length === 0 ? (
              <p className="text-text-muted">
                {listening ? 'Listening, sir…' : 'Ask me anything about your work, sir.'}
              </p>
            ) : null}
            {heard ? <p className="text-text-muted">Heard: {heard}</p> : null}
            {lines.map((line, i) => (
              <p
                key={i}
                className={
                  line.who === 'you'
                    ? 'ml-8 rounded-xl bg-surface-subtle px-3 py-2'
                    : 'mr-8 rounded-xl bg-primary-soft px-3 py-2'
                }
              >
                <span className="sr-only">{line.who === 'you' ? 'You: ' : 'Brad: '}</span>
                {line.text}
              </p>
            ))}
            {pending ? (
              <div className="rounded-xl border border-border bg-surface-subtle p-3">
                <p className="font-semibold">{pending.summary}</p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={deciding}
                    onClick={() => void decide(true)}
                    className="rounded-md bg-primary px-3 py-1.5 font-semibold text-primary-text disabled:opacity-50"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    disabled={deciding}
                    onClick={() => void decide(false)}
                    className="rounded-md border border-border-strong px-3 py-1.5 font-semibold disabled:opacity-50"
                  >
                    No
                  </button>
                </div>
              </div>
            ) : null}
          </div>
          <form
            className="flex items-center gap-2 border-t border-border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              const value = text;
              setText('');
              void send(value, false);
            }}
          >
            {status.voiceInput ? (
              <button
                type="button"
                onClick={() => {
                  if (listening) {
                    wantListen.current = false;
                    mic.current?.stop();
                    setListening(false);
                  } else listen(false);
                }}
                aria-pressed={listening}
                aria-label={listening ? 'Stop listening' : 'Talk to Brad'}
                className={`rounded-md border px-3 py-2 ${listening ? 'border-primary bg-primary-soft' : 'border-border-strong'}`}
              >
                {listening ? 'Stop' : 'Mic'}
              </button>
            ) : null}
            <label className="flex-1">
              <span className="sr-only">Message for Brad</span>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={2000}
                className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-text"
                placeholder={listening ? 'Listening…' : 'Ask Brad'}
              />
            </label>
            <button
              type="submit"
              disabled={busy || !text.trim()}
              className="rounded-md bg-primary px-3 py-2 font-semibold text-primary-text disabled:opacity-50"
            >
              Send
            </button>
          </form>
          {status.wakeWord && status.voiceInput ? (
            <div className="px-4 pb-2">
              <button
                type="button"
                className="text-xs font-semibold text-primary"
                onClick={() => listen(true)}
              >
                Listen for “Brad”
              </button>
            </div>
          ) : null}
        </>
      )}
      {error ? (
        <p role="alert" className="px-4 pb-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** The speak route returns audio, so it cannot go through the JSON client. */
async function speakRequest(text: string): Promise<Blob> {
  const response = await fetch('/api/v1/brad/speak', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...csrfHeader() },
    body: JSON.stringify({ text: text.slice(0, 600) }),
  });
  if (!response.ok) throw new Error('speak failed');
  return response.blob();
}
