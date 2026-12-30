'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, Card } from '@scaleos/ui';
import { ErrorBanner, Field } from '@/components/ui';
import { useSession } from '@/components/SessionProvider';
import { api, describeError } from '@/lib/api';
import { useApi } from '@/lib/use-resource';

interface Panel {
  intern: {
    firstName: string;
    lastName: string;
    status: string;
    startsOn: string;
    endsOn: string;
    program: { name: string; description: string | null };
  };
  assignments: Array<{
    id: string;
    title: string;
    description: string;
    status: string;
    dueAt: string | null;
    submissions: Array<{ body: string; feedback: string | null; score: number | null }>;
  }>;
  checkIns: Array<{ id: string; note: string; workedOn?: string | null; createdAt: string }>;
}

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'report', label: 'Daily report' },
  { id: 'connect', label: 'Leads and clients' },
] as const;

export default function InternHomePage() {
  const { me, loading, signOut } = useSession();
  const router = useRouter();
  const panel = useApi<Panel>(me ? '/interns/me/panel' : null);
  const work = useApi<{
    leads: Array<{ id: string; name: string; companyName: string | null; nextFollowUpAt: string | null; notes: string | null }>;
    clients: Array<{ id: string; name: string; nextFollowUpAt: string | null; followUpNote: string | null }>;
  }>(me ? '/interns/me/work' : null);
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('overview');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [workedOn, setWorkedOn] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!loading && !me) router.replace('/intern');
  }, [loading, me, router]);

  if (loading || !me) return <p className="p-6 text-sm text-text-muted">Loading intern panel…</p>;

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold">Intern panel</h1>
          <p className="text-sm text-text-muted">
            {panel.data?.intern.firstName} {panel.data?.intern.lastName} · {panel.data?.intern.program.name}
          </p>
        </div>
        <Button variant="secondary" onClick={() => void signOut().then(() => router.replace('/intern'))}>
          Sign out
        </Button>
      </div>
      {error || panel.error ? <ErrorBanner message={error || 'Could not load the intern panel.'} /> : null}
      <div className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${
              tab === item.id ? 'bg-primary text-primary-text' : 'bg-surface-subtle'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && panel.data ? (
        <Card>
          <h2 className="font-semibold">Your internship</h2>
          <p className="mt-2 text-sm text-text-muted">
            {new Date(panel.data.intern.startsOn).toLocaleDateString()} to{' '}
            {new Date(panel.data.intern.endsOn).toLocaleDateString()} · {panel.data.intern.status}
          </p>
          <p className="mt-2 text-sm">
            {panel.data.intern.program.description || 'Complete assigned work and send a daily report.'}
          </p>
          <p className="mt-3 text-sm text-text-muted">
            {(panel.data.assignments ?? []).length} tasks · {(work.data?.leads.length ?? 0) + (work.data?.clients.length ?? 0)} leads and clients
          </p>
        </Card>
      ) : null}

      {tab === 'tasks' && panel.data ? (
        <Card>
          <h2 className="font-semibold">Your tasks</h2>
          <ul className="mt-3 space-y-4">
            {panel.data.assignments.map((item) => (
              <li key={item.id} className="rounded-lg border border-border p-3">
                <p className="font-semibold">{item.title}</p>
                <p className="mt-1 text-sm text-text-muted">{item.description}</p>
                <p className="mt-1 text-xs text-text-muted">{item.status}</p>
                {item.submissions[0] ? (
                  <p className="mt-2 text-sm">Submitted: {item.submissions[0].body}</p>
                ) : (
                  <form
                    className="mt-3 space-y-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void api(`/interns/me/assignments/${item.id}/submit`, {
                        method: 'POST',
                        body: { body: drafts[item.id] || '' },
                      })
                        .then(() => panel.reload())
                        .catch((err: unknown) => setError(describeError(err)));
                    }}
                  >
                    <Field label="Your submission">
                      <textarea
                        className="min-h-20 w-full rounded-md border border-border-strong px-3 py-2 text-sm"
                        value={drafts[item.id] || ''}
                        onChange={(e) => setDrafts((current) => ({ ...current, [item.id]: e.target.value }))}
                        required
                      />
                    </Field>
                    <Button type="submit" size="sm">Submit</Button>
                  </form>
                )}
                {item.submissions[0]?.feedback ? (
                  <p className="mt-2 text-sm">Feedback: {item.submissions[0].feedback}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {tab === 'report' && panel.data ? (
        <Card>
          <h2 className="font-semibold">Daily report</h2>
          <form
            className="mt-3 space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              void api('/interns/me/check-in', { method: 'POST', body: { note, workedOn } })
                .then(() => {
                  setNote('');
                  setWorkedOn('');
                  panel.reload();
                })
                .catch((err: unknown) => setError(describeError(err)));
            }}
          >
            <Field label="What did you work on?">
              <input
                className="h-10 w-full rounded-md border border-border-strong px-3 text-sm"
                value={workedOn}
                onChange={(e) => setWorkedOn(e.target.value)}
                required
              />
            </Field>
            <Field label="What did you do today?">
              <textarea
                className="min-h-20 w-full rounded-md border border-border-strong px-3 py-2 text-sm"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                required
              />
            </Field>
            <Button type="submit" size="sm">Send report</Button>
          </form>
          <ul className="mt-3 space-y-2 text-sm">
            {panel.data.checkIns.map((item) => (
              <li key={item.id} className="rounded-lg bg-surface-subtle px-3 py-2">
                {item.workedOn ? `${item.workedOn} · ` : ''}
                {item.note}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {tab === 'connect' ? (
        <Card>
          <h2 className="font-semibold">Leads and clients to connect</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {(work.data?.leads ?? []).map((lead) => (
              <li key={lead.id} className="rounded-lg border border-border px-3 py-2">
                Lead: {lead.companyName || lead.name}
                {lead.nextFollowUpAt ? ` · ${new Date(lead.nextFollowUpAt).toLocaleString()}` : ''}
                {lead.notes ? ` · ${lead.notes}` : ''}
              </li>
            ))}
            {(work.data?.clients ?? []).map((client) => (
              <li key={client.id} className="rounded-lg border border-border px-3 py-2">
                Client: {client.name}
                {client.nextFollowUpAt ? ` · ${new Date(client.nextFollowUpAt).toLocaleString()}` : ''}
                {client.followUpNote ? ` · ${client.followUpNote}` : ''}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
