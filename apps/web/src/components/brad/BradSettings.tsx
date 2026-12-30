'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Card } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import { ErrorBanner, Field, inputClass } from '@/components/ui';

interface BradStatus {
  keySet: boolean;
  keyHint: string | null;
  memory: boolean;
  history: boolean;
}

interface MemoryItem {
  id: string;
  content: string;
}

/** Brad account controls that used to sit in the floating panel. */
export function BradSettings() {
  const [status, setStatus] = useState<BradStatus | null>(null);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [keyInput, setKeyInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setError(null);
    try {
      const next = await api<BradStatus>('/brad/status');
      setStatus(next);
      if (next.memory) {
        const list = await api<{ items: MemoryItem[] }>('/brad/memories');
        setMemories(list.items);
      }
    } catch (err) {
      setError(describeError(err));
    }
  };

  useEffect(() => {
    const handle = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(handle);
  }, []);

  const saveKey = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/brad/key', { method: 'POST', body: { key: keyInput.trim() } });
      setKeyInput('');
      setNotice('Brad key saved.');
      await load();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      <Card>
        <h2 className="text-lg font-semibold text-text">Brad key</h2>
        <p className="mt-1 text-sm text-text-muted">
          Brad uses your own Google Gemini key. It is stored encrypted and never shown again.
        </p>
        <p className="mt-3 text-sm text-text">
          {status?.keySet ? `A key is saved, ending in ${status.keyHint}.` : 'No key is saved yet.'}
        </p>
        <form
          className="mt-4 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void saveKey();
          }}
        >
          <Field label="Google Gemini API key">
            <input
              className={inputClass}
              type="password"
              autoComplete="off"
              value={keyInput}
              onChange={(event) => setKeyInput(event.target.value)}
              placeholder="Paste a new key to replace the saved one"
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={busy} disabled={keyInput.trim().length < 20}>
              Save key
            </Button>
            {status?.keySet ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  void api('/brad/key', { method: 'DELETE' }).then(() => {
                    setNotice('Brad key removed.');
                    return load();
                  })
                }
              >
                Remove key
              </Button>
            ) : null}
          </div>
        </form>
      </Card>

      {status?.memory ? (
        <Card>
          <h2 className="text-lg font-semibold text-text">Memory</h2>
          <p className="mt-1 text-sm text-text-muted">
            Facts you asked Brad to keep. Only you can see these.
          </p>
          {memories.length === 0 ? (
            <p className="mt-3 text-sm text-text-muted">Nothing saved yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {memories.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2 text-sm"
                >
                  <span>{item.content}</span>
                  <button
                    type="button"
                    className="text-xs font-semibold text-danger"
                    onClick={() =>
                      void api(`/brad/memories/${item.id}`, { method: 'DELETE' }).then(() =>
                        setMemories((list) => list.filter((row) => row.id !== item.id)),
                      )
                    }
                  >
                    Forget
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {status?.history ? (
        <Card>
          <h2 className="text-lg font-semibold text-text">Chat history</h2>
          <p className="mt-1 text-sm text-text-muted">
            Clears the recent conversation Brad uses for context.
          </p>
          <div className="mt-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                void api('/brad/history', { method: 'DELETE' }).then(() =>
                  setNotice('Brad chat history cleared.'),
                )
              }
            >
              Clear chat
            </Button>
          </div>
        </Card>
      ) : null}

      <Card>
        <h2 className="text-lg font-semibold text-text">Keep on top</h2>
        <p className="mt-1 text-sm text-text-muted">
          In Brad’s panel, Keep on top opens a floating window that stays above other tabs. If Chrome
          is minimized, that window is what stays on screen.
        </p>
      </Card>
    </div>
  );
}
