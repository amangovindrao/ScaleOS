'use client';

import { useState, type FormEvent } from 'react';
import { Button, Card } from '@scaleos/ui';
import { ImportExportBar } from '@/components/ImportExportBar';
import { ErrorBanner, Field, PageHeader, selectClass } from '@/components/ui';
import { api, describeError } from '@/lib/api';
import { useApi } from '@/lib/use-resource';

interface Program {
  id: string;
  name: string;
  status: string;
  _count: { interns: number };
}

interface InternRow {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  status: string;
  college: string | null;
  program: { name: string } | null;
}

interface ReviewBoard {
  intern: { firstName: string; lastName: string };
  assignments: Array<{
    id: string;
    title: string;
    description: string;
    status: string;
    submissions: Array<{ id: string; body: string; feedback: string | null; score: number | null }>;
  }>;
  reports: Array<{ id: string; note: string; workedOn: string | null; createdAt: string }>;
}

const inputClass = 'h-10 w-full rounded-md border border-border-strong px-3 text-sm';
const TABS = [
  { id: 'programs', label: 'Programs' },
  { id: 'interns', label: 'Interns' },
  { id: 'assign', label: 'Assign work' },
  { id: 'review', label: 'Review work' },
] as const;

export default function InternsPage() {
  const programs = useApi<{ items: Program[] }>('/interns/programs');
  const interns = useApi<{ items: InternRow[] }>('/interns');
  const teams = useApi<{ items: Array<{ id: string; name: string }> }>('/teams');
  const projects = useApi<{ data: Array<{ id: string; name: string }> }>('/projects');
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('programs');
  const [error, setError] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<{ email: string; password: string } | null>(null);
  const [program, setProgram] = useState({ name: '', startsOn: '', endsOn: '' });
  const [intern, setIntern] = useState({
    programId: '',
    email: '',
    firstName: '',
    lastName: '',
    college: '',
    teamId: '',
    projectId: '',
  });
  const [assignment, setAssignment] = useState({ internId: '', title: '', description: '' });
  const [reviewId, setReviewId] = useState('');
  const review = useApi<ReviewBoard>(reviewId ? `/interns/${reviewId}/review` : null);
  const [feedback, setFeedback] = useState<Record<string, string>>({});

  return (
    <div className="space-y-5">
      <PageHeader
        title="Interns"
        description="Run internship programs, assign work, and review submissions and daily reports."
      />
      {error ? <ErrorBanner message={error} /> : null}
      {credentials ? (
        <Card>
          <h2 className="font-semibold">Intern login details</h2>
          <p className="mt-2 text-sm">Login page: /intern</p>
          <p className="text-sm">Email: {credentials.email}</p>
          <p className="text-sm">Password: {credentials.password}</p>
        </Card>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${
              tab === item.id ? 'bg-primary text-primary-text' : 'bg-surface-subtle text-text'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'programs' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <h2 className="font-semibold">Create internship program</h2>
            <form
              className="mt-3 space-y-3"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                void api('/interns/programs', { method: 'POST', body: program })
                  .then(() => programs.reload())
                  .catch((err: unknown) => setError(describeError(err)));
              }}
            >
              <Field label="Program name">
                <input className={inputClass} value={program.name} onChange={(e) => setProgram({ ...program, name: e.target.value })} required />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Starts on">
                  <input className={inputClass} type="date" value={program.startsOn} onChange={(e) => setProgram({ ...program, startsOn: e.target.value })} required />
                </Field>
                <Field label="Ends on">
                  <input className={inputClass} type="date" value={program.endsOn} onChange={(e) => setProgram({ ...program, endsOn: e.target.value })} required />
                </Field>
              </div>
              <Button type="submit">Create program</Button>
            </form>
          </Card>
          <Card>
            <h2 className="font-semibold">Programs</h2>
            <ul className="mt-3 space-y-2">
              {(programs.data?.items ?? []).map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="w-full rounded-xl border border-border px-4 py-3 text-left hover:bg-primary-soft"
                    onClick={() => {
                      setIntern((current) => ({ ...current, programId: item.id }));
                      setTab('interns');
                    }}
                  >
                    <span className="block font-semibold">{item.name}</span>
                    <span className="text-sm text-text-muted">
                      {item._count.interns} interns · {item.status}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}

      {tab === 'interns' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <h2 className="font-semibold">Create intern login</h2>
            <form
              className="mt-3 space-y-3"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                void api<{ login: { email: string; password: string } }>('/interns', {
                  method: 'POST',
                  body: {
                    ...intern,
                    teamId: intern.teamId || undefined,
                    projectId: intern.projectId || undefined,
                  },
                })
                  .then((result) => {
                    setCredentials(result.login);
                    interns.reload();
                    programs.reload();
                  })
                  .catch((err: unknown) => setError(describeError(err)));
              }}
            >
              <Field label="Program">
                <select className={selectClass} value={intern.programId} onChange={(e) => setIntern({ ...intern, programId: e.target.value })} required>
                  <option value="">Choose a program</option>
                  {(programs.data?.items ?? []).map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="First name">
                  <input className={inputClass} value={intern.firstName} onChange={(e) => setIntern({ ...intern, firstName: e.target.value })} required />
                </Field>
                <Field label="Last name">
                  <input className={inputClass} value={intern.lastName} onChange={(e) => setIntern({ ...intern, lastName: e.target.value })} required />
                </Field>
              </div>
              <Field label="Email">
                <input className={inputClass} type="email" value={intern.email} onChange={(e) => setIntern({ ...intern, email: e.target.value })} required />
              </Field>
              <Field label="Team">
                <select className={selectClass} value={intern.teamId} onChange={(e) => setIntern({ ...intern, teamId: e.target.value })}>
                  <option value="">No team yet</option>
                  {(teams.data?.items ?? []).map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Project">
                <select className={selectClass} value={intern.projectId} onChange={(e) => setIntern({ ...intern, projectId: e.target.value })}>
                  <option value="">No project yet</option>
                  {(projects.data?.data ?? []).map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </Field>
              <Button type="submit">Create intern login</Button>
            </form>
          </Card>
          <Card>
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold">Interns</h2>
              <ImportExportBar
                exportPath="/interns/export"
                importPath="/interns/import"
                exportName="interns.csv"
                extraImport={{ programId: intern.programId || programs.data?.items[0]?.id || '' }}
                onImported={() => interns.reload()}
              />
            </div>
            <ul className="mt-3 space-y-2">
              {(interns.data?.items ?? []).map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="w-full rounded-xl border border-border px-4 py-3 text-left hover:bg-primary-soft"
                    onClick={() => {
                      setReviewId(item.id);
                      setTab('review');
                    }}
                  >
                    <span className="block font-semibold">{item.firstName} {item.lastName}</span>
                    <span className="text-sm text-text-muted">
                      {item.email} · {item.program?.name ?? 'No program'} · {item.status}
                      {item.college ? ` · ${item.college}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}

      {tab === 'assign' ? (
        <Card>
          <h2 className="font-semibold">Send assignment</h2>
          <form
            className="mt-3 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void api('/interns/assignments', { method: 'POST', body: assignment })
                .then(() => setAssignment({ internId: '', title: '', description: '' }))
                .catch((err: unknown) => setError(describeError(err)));
            }}
          >
            <Field label="Intern">
              <select className={selectClass} value={assignment.internId} onChange={(e) => setAssignment({ ...assignment, internId: e.target.value })} required>
                <option value="">Choose intern</option>
                {(interns.data?.items ?? []).map((item) => (
                  <option key={item.id} value={item.id}>{item.firstName} {item.lastName}</option>
                ))}
              </select>
            </Field>
            <Field label="Title">
              <input className={inputClass} value={assignment.title} onChange={(e) => setAssignment({ ...assignment, title: e.target.value })} required />
            </Field>
            <Field label="Assignment">
              <textarea className="min-h-24 w-full rounded-md border border-border-strong px-3 py-2 text-sm" value={assignment.description} onChange={(e) => setAssignment({ ...assignment, description: e.target.value })} required />
            </Field>
            <Button type="submit">Send to intern</Button>
          </form>
        </Card>
      ) : null}

      {tab === 'review' ? (
        <Card>
          <h2 className="font-semibold">Review work</h2>
          <Field label="Intern">
            <select className={selectClass} value={reviewId} onChange={(e) => setReviewId(e.target.value)}>
              <option value="">Choose intern</option>
              {(interns.data?.items ?? []).map((item) => (
                <option key={item.id} value={item.id}>{item.firstName} {item.lastName}</option>
              ))}
            </select>
          </Field>
          {review.data ? (
            <div className="mt-4 space-y-4">
              {review.data.assignments.map((item) => (
                <article key={item.id} className="rounded-xl border border-border p-4">
                  <p className="font-semibold">{item.title}</p>
                  <p className="text-sm text-text-muted">{item.status}</p>
                  {item.submissions[0] ? (
                    <>
                      <p className="mt-2 text-sm">{item.submissions[0].body}</p>
                      <form
                        className="mt-3 flex flex-col gap-2 sm:flex-row"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void api(`/interns/submissions/${item.submissions[0]!.id}/review`, {
                            method: 'POST',
                            body: { feedback: feedback[item.id] || 'Reviewed' },
                          })
                            .then(() => review.reload())
                            .catch((err: unknown) => setError(describeError(err)));
                        }}
                      >
                        <input
                          className={inputClass}
                          placeholder="Feedback"
                          value={feedback[item.id] || ''}
                          onChange={(e) => setFeedback((current) => ({ ...current, [item.id]: e.target.value }))}
                        />
                        <Button type="submit" size="sm">Save review</Button>
                      </form>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-text-muted">No submission yet.</p>
                  )}
                </article>
              ))}
              <div>
                <h3 className="font-semibold">Daily reports</h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {review.data.reports.map((item) => (
                    <li key={item.id} className="rounded-lg bg-surface-subtle px-3 py-2">
                      {new Date(item.createdAt).toLocaleString()} · {item.workedOn || 'General'} · {item.note}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
