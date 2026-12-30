'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** Super-admin Brad for the Owner Console. Account data only. */
export function OwnerBrad() {
  const [open, setOpen] = useState(false);
  const [keySet, setKeySet] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [text, setText] = useState('');
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api<{ keySet: boolean }>('/brad/status')
      .then((status) => setKeySet(status.keySet))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Brad could not start.'));
  }, [open]);

  const send = async () => {
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    setError(null);
    setText('');
    setLines((current) => [...current, `You: ${message}`]);
    try {
      const out = await api<{ reply: string }>('/brad/chat', { method: 'POST', body: { message } });
      setLines((current) => [...current, `Brad: ${out.reply}`]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Brad could not answer.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        aria-label={open ? 'Close Super Brad' : 'Talk to Super Brad'}
        onClick={() => setOpen((value) => !value)}
        className="fixed bottom-4 right-4 z-40 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-text shadow-e3"
      >
        Super Brad
      </button>
      {open ? (
        <section
          role="dialog"
          aria-label="Super Brad"
          className="card-3d fixed bottom-20 right-4 z-40 flex w-[min(24rem,calc(100vw-2rem))] flex-col rounded-2xl border border-border bg-surface shadow-e3"
        >
          <header className="border-b border-border px-4 py-3">
            <strong>Super Brad</strong>
            <p className="text-xs text-text-muted">Owner Console assistant. Account data only.</p>
          </header>
          {!keySet ? (
            <form
              className="space-y-3 p-4 text-sm"
              onSubmit={(event) => {
                event.preventDefault();
                void api('/brad/key', { method: 'POST', body: { key: keyInput.trim() } })
                  .then(() => {
                    setKeySet(true);
                    setKeyInput('');
                  })
                  .catch((err: unknown) =>
                    setError(err instanceof Error ? err.message : 'Could not save the key.'),
                  );
              }}
            >
              <p>Paste your Google Gemini key. It stays in this Owner Console process.</p>
              <input
                type="password"
                value={keyInput}
                onChange={(event) => setKeyInput(event.target.value)}
                className="h-10 w-full rounded-md border border-border-strong px-3"
                placeholder="Gemini API key"
              />
              <button type="submit" className="rounded-md bg-primary px-3 py-2 text-primary-text">
                Save key
              </button>
            </form>
          ) : (
            <>
              <div className="max-h-72 space-y-2 overflow-y-auto p-4 text-sm">
                {lines.length === 0 ? (
                  <p className="text-text-muted">Ask about workspaces, plans or feature switches.</p>
                ) : (
                  lines.map((line) => <p key={line}>{line}</p>)
                )}
              </div>
              <form
                className="flex gap-2 border-t border-border p-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send();
                }}
              >
                <input
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  className="h-10 flex-1 rounded-md border border-border-strong px-3"
                  placeholder="Ask Super Brad"
                />
                <button type="submit" className="rounded-md bg-primary px-3 py-2 text-primary-text">
                  Send
                </button>
              </form>
            </>
          )}
          {error ? (
            <p role="alert" className="px-4 pb-3 text-sm text-danger">
              {error}
            </p>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
