'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import { useApi } from '@/lib/use-resource';
import { EmptyState, ErrorBanner, Field, selectClass, textareaClass } from '@/components/ui';

interface Provider {
  id: string;
  name: string;
  hint: string;
}

interface Account {
  id: string;
  provider: string;
  email: string;
  lastError: string | null;
}

interface MessageRow {
  id: string;
  fromAddress: string;
  subject: string;
  snippet: string;
  seen: boolean;
  starred: boolean;
  category: string;
  receivedAt: string;
}

interface MessageDetail extends MessageRow {
  toAddress: string;
  bodyText: string;
}

const FOLDERS = [
  { id: 'inbox', label: 'Inbox' },
  { id: 'starred', label: 'Starred' },
  { id: 'sent', label: 'Sent' },
  { id: 'drafts', label: 'Drafts' },
  { id: 'spam', label: 'Spam' },
  { id: 'trash', label: 'Trash' },
];

const CATEGORIES = [
  { id: '', label: 'All' },
  { id: 'primary', label: 'Primary' },
  { id: 'social', label: 'Social' },
  { id: 'promotions', label: 'Promotions' },
  { id: 'updates', label: 'Updates' },
];

const inputClass = 'h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm';

export default function EmailsPage() {
  const providers = useApi<{ items: Provider[] }>('/mail/providers');
  const accounts = useApi<{ items: Account[] }>('/mail/accounts');
  const [accountId, setAccountId] = useState('');
  const [folder, setFolder] = useState('inbox');
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const selectedId = accountId || accounts.data?.items[0]?.id || '';
  const messagePath = selectedId
    ? `/mail/accounts/${selectedId}/messages?folder=${folder}${category ? `&category=${category}` : ''}${
        query ? `&q=${encodeURIComponent(query)}` : ''
      }`
    : null;
  const messages = useApi<{ items: MessageRow[] }>(messagePath);
  const [open, setOpen] = useState<MessageDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [compose, setCompose] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [form, setForm] = useState({
    provider: 'gmail',
    email: '',
    username: '',
    password: '',
    imapHost: '',
    smtpHost: '',
  });
  const [draft, setDraft] = useState({ to: '', subject: '', body: '' });
  const selected = providers.data?.items.find((item) => item.id === form.provider);
  const unread = useMemo(
    () => (messages.data?.items ?? []).filter((item) => !item.seen).length,
    [messages.data],
  );

  useEffect(() => {
    if (!selectedId) return;
    const timer = window.setInterval(() => messages.reload(), 10_000);
    return () => window.clearInterval(timer);
    // Reload identity changes with the selected mailbox.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  async function connect(event: FormEvent) {
    event.preventDefault();
    setConnecting(true);
    setError(null);
    try {
      const saved = await api<{ id: string }>('/mail/accounts', {
        method: 'POST',
        body: {
          provider: form.provider,
          email: form.email,
          username: form.username || undefined,
          password: form.password,
          imapHost: form.provider === 'custom' ? form.imapHost : undefined,
          smtpHost: form.provider === 'custom' ? form.smtpHost : undefined,
        },
      });
      setForm((current) => ({ ...current, password: '' }));
      setAccountId(saved.id);
      setShowConnect(false);
      accounts.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setConnecting(false);
    }
  }

  return (
    <div className="flex h-[calc(100vh-7rem)] flex-col gap-3 overflow-hidden">
      {error || accounts.error || messages.error ? (
        <ErrorBanner
          message={error || describeError(accounts.error ?? messages.error) || 'Could not load mail.'}
        />
      ) : null}

      <div
        className={`glass-panel grid min-h-0 flex-1 overflow-hidden rounded-2xl ${
          sidebarOpen
            ? 'lg:grid-cols-[15.5rem_minmax(18rem,24rem)_1fr]'
            : 'lg:grid-cols-[4.5rem_minmax(18rem,24rem)_1fr]'
        }`}
      >
        <aside className="flex h-full min-h-0 flex-col overflow-hidden border-b border-white/40 lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between gap-2 px-3 py-3">
            {sidebarOpen ? <h1 className="font-display text-xl font-bold">Mail</h1> : null}
            <div className="flex items-center gap-1">
              {sidebarOpen ? (
                <Button type="button" size="sm" onClick={() => setCompose(true)} disabled={!selectedId}>
                  Compose
                </Button>
              ) : null}
              <button
                type="button"
                className="rounded-lg px-2 py-1 text-sm font-semibold text-text-muted hover:bg-white/50"
                aria-expanded={sidebarOpen}
                aria-label={sidebarOpen ? 'Collapse mail menu' : 'Open mail menu'}
                onClick={() => setSidebarOpen((value) => !value)}
              >
                {sidebarOpen ? '⟨' : '⟩'}
              </button>
            </div>
          </div>
          {sidebarOpen ? null : (
            <button
              type="button"
              className="mx-2 mb-2 rounded-lg bg-primary px-2 py-2 text-xs font-semibold text-primary-text"
              onClick={() => setCompose(true)}
              disabled={!selectedId}
            >
              New
            </button>
          )}
          <nav className="px-2" aria-label="Mail folders">
            {FOLDERS.map((item) => (
              <button
                key={item.id}
                type="button"
                title={item.label}
                onClick={() => {
                  setFolder(item.id);
                  setOpen(null);
                }}
                className={`mb-0.5 flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm ${
                  folder === item.id ? 'bg-primary-soft font-semibold text-primary' : 'hover:bg-white/50'
                }`}
              >
                <span>{sidebarOpen ? item.label : item.label.slice(0, 1)}</span>
                {sidebarOpen && item.id === 'inbox' && unread > 0 ? <span>{unread}</span> : null}
              </button>
            ))}
          </nav>
          {sidebarOpen ? (
          <>
          <div className="mt-4 min-h-0 flex-1 overflow-y-auto border-t border-white/40 px-3 py-3">
            <p className="px-1 text-xs font-semibold uppercase tracking-wide text-text-muted">Accounts</p>
            <ul className="mt-2 space-y-1">
              {(accounts.data?.items ?? []).map((account) => (
                <li key={account.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountId(account.id);
                      setOpen(null);
                    }}
                    className={`w-full truncate rounded-lg px-3 py-2 text-left text-sm ${
                      account.id === selectedId ? 'bg-surface-subtle font-semibold' : 'hover:bg-surface-subtle'
                    }`}
                  >
                    {account.email}
                  </button>
                </li>
              ))}
            </ul>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="mt-3 w-full"
              onClick={() => setShowConnect((value) => !value)}
            >
              {showConnect ? 'Hide login' : 'Add mailbox'}
            </Button>
          </div>
          {showConnect || (accounts.data?.items.length ?? 0) === 0 ? (
            <form className="space-y-2 border-t border-border px-3 py-3" onSubmit={(event) => void connect(event)}>
              <Field label="Provider">
                <select
                  className={selectClass}
                  value={form.provider}
                  onChange={(event) => setForm((current) => ({ ...current, provider: event.target.value }))}
                >
                  {(providers.data?.items ?? []).map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name}
                    </option>
                  ))}
                </select>
              </Field>
              <p className="text-xs leading-5 text-text-muted">{selected?.hint}</p>
              <Field label="Email">
                <input
                  className={inputClass}
                  value={form.email}
                  onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
                  required
                />
              </Field>
              <Field label="Username (optional)">
                <input
                  className={inputClass}
                  value={form.username}
                  onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))}
                />
              </Field>
              <Field label="Password or app password">
                <input
                  className={inputClass}
                  type="password"
                  autoComplete="off"
                  value={form.password}
                  onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))}
                  required
                />
              </Field>
              {form.provider === 'custom' ? (
                <>
                  <Field label="IMAP host">
                    <input
                      className={inputClass}
                      value={form.imapHost}
                      onChange={(event) => setForm((current) => ({ ...current, imapHost: event.target.value }))}
                      required
                    />
                  </Field>
                  <Field label="SMTP host">
                    <input
                      className={inputClass}
                      value={form.smtpHost}
                      onChange={(event) => setForm((current) => ({ ...current, smtpHost: event.target.value }))}
                      required
                    />
                  </Field>
                </>
              ) : null}
              <Button type="submit" loading={connecting} className="w-full">
                Connect mailbox
              </Button>
            </form>
          ) : null}
          </>
          ) : null}
        </aside>

        <section className="flex min-h-0 flex-col overflow-hidden border-b border-white/40 lg:border-b-0 lg:border-r">
          <div className="border-b border-border px-3 py-3">
            <input
              className={inputClass}
              placeholder="Search mail"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {folder === 'inbox' ? (
              <div className="mt-2 flex flex-wrap gap-1">
                {CATEGORIES.map((item) => (
                  <button
                    key={item.id || 'all'}
                    type="button"
                    onClick={() => setCategory(item.id)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      category === item.id ? 'bg-primary text-primary-text' : 'bg-surface-subtle text-text-muted'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {(messages.data?.items.length ?? 0) === 0 ? (
              <div className="p-6">
                <EmptyState title="No messages" description="Connect a mailbox or choose another folder." />
              </div>
            ) : (
              <ul>
                {messages.data?.items.map((item) => (
                  <li key={item.id} className="border-b border-border">
                    <button
                      type="button"
                      className={`grid w-full grid-cols-[1fr_auto] gap-2 px-4 py-3 text-left hover:bg-surface-subtle ${
                        open?.id === item.id ? 'bg-primary-soft' : ''
                      }`}
                      onClick={() => void api<MessageDetail>(`/mail/messages/${item.id}`).then(setOpen)}
                    >
                      <span className="min-w-0">
                        <span className={`block truncate ${item.seen ? 'font-medium' : 'font-bold'}`}>
                          {item.fromAddress}
                        </span>
                        <span className={`block truncate text-sm ${item.seen ? '' : 'font-semibold'}`}>
                          {item.subject}
                        </span>
                        <span className="block truncate text-xs text-text-muted">{item.snippet}</span>
                      </span>
                      <span className="text-xs text-text-muted">
                        {new Date(item.receivedAt).toLocaleDateString()}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="min-h-0 overflow-y-auto p-5">
          {compose ? (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void api(`/mail/accounts/${selectedId}/send`, { method: 'POST', body: draft })
                  .then(() => {
                    setCompose(false);
                    setDraft({ to: '', subject: '', body: '' });
                  })
                  .catch((err: unknown) => setError(describeError(err)));
              }}
            >
              <h2 className="font-display text-xl font-bold">New message</h2>
              <Field label="To">
                <input
                  className={inputClass}
                  value={draft.to}
                  onChange={(event) => setDraft((current) => ({ ...current, to: event.target.value }))}
                  required
                />
              </Field>
              <Field label="Subject">
                <input
                  className={inputClass}
                  value={draft.subject}
                  onChange={(event) => setDraft((current) => ({ ...current, subject: event.target.value }))}
                  required
                />
              </Field>
              <Field label="Message">
                <textarea
                  className={textareaClass}
                  value={draft.body}
                  onChange={(event) => setDraft((current) => ({ ...current, body: event.target.value }))}
                  required
                />
              </Field>
              <div className="flex gap-2">
                <Button type="submit">Send</Button>
                <Button type="button" variant="secondary" onClick={() => setCompose(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : open ? (
            <article>
              <h2 className="font-display text-2xl font-bold">{open.subject}</h2>
              <p className="mt-2 text-sm text-text-muted">
                {open.fromAddress} → {open.toAddress}
              </p>
              <p className="mt-5 whitespace-pre-wrap text-sm leading-7 text-text">{open.bodyText}</p>
            </article>
          ) : (
            <EmptyState title="Select a message" description="Choose a conversation from the list to read it." />
          )}
        </section>
      </div>
    </div>
  );
}
