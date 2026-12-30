'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Alert, Button, Card } from '@scaleos/ui';
import { ErrorText, LoadError, Loading, PageHeader, Select } from '@/components/ui';
import { api, buildQuery } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useAction, useResource } from '@/lib/hooks';
import type { AuditEvent } from '@/lib/types';

interface AuditPage {
  items: AuditEvent[];
  nextBefore: string | null;
}

interface Verification {
  ok: boolean;
  brokenAt: string | null;
  count: number;
  headHash: string;
}

function AuditList({ action }: { action: string }) {
  const { data, error, loading, reload } = useResource<AuditPage>(
    `/audit${buildQuery({ action })}`,
  );
  const [more, setMore] = useState<AuditPage | null>(null);
  const older = useAction();

  if (loading) return <Loading />;
  if (error) return <LoadError message={error} onRetry={reload} />;
  if (!data) return null;
  const items = [...data.items, ...(more?.items ?? [])];
  const next = more ? more.nextBefore : data.nextBefore;
  if (items.length === 0) return <Card>No audit events match.</Card>;

  function loadMore() {
    void older.run(async () => {
      const page = await api<AuditPage>(`/audit${buildQuery({ action, before: next })}`);
      setMore({ items: [...(more?.items ?? []), ...page.items], nextBefore: page.nextBefore });
    });
  }

  return (
    <>
      <Card flush>
        <ul className="divide-y divide-border">
          {items.map((event) => (
            <li key={event.id} className="space-y-1 px-5 py-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-mono font-semibold">{event.action}</span>
                <span className="text-text-muted">
                  #{event.seq} · {formatDateTime(event.createdAt)}
                </span>
              </div>
              <p className="break-words text-text-muted">
                {event.targetType === 'workspace' && event.targetId ? (
                  <Link
                    href={`/workspaces/${event.targetId}`}
                    className="text-primary hover:underline"
                  >
                    Workspace {event.targetId}
                  </Link>
                ) : (
                  [event.targetType, event.targetId].filter(Boolean).join(' ')
                )}
                {event.ipAddress ? ` · ${event.ipAddress}` : ''}
              </p>
              {event.details ? (
                <details>
                  <summary className="cursor-pointer font-semibold text-text-muted">
                    Details
                  </summary>
                  <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-surface-subtle p-3 text-xs">
                    {JSON.stringify(event.details, null, 2)}
                  </pre>
                  {event.userAgent ? (
                    <p className="mt-2 break-words text-xs text-text-subtle">{event.userAgent}</p>
                  ) : null}
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
      <ErrorText message={older.error} />
      {next ? (
        <Button variant="secondary" loading={older.busy} onClick={loadMore}>
          Load older events
        </Button>
      ) : null}
    </>
  );
}

export default function AuditLogPage() {
  const [action, setAction] = useState('');
  const [result, setResult] = useState<Verification | null>(null);
  const verify = useAction();

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every owner action, linked in a hash chain. Entries cannot be edited or deleted."
        actions={
          <Button
            loading={verify.busy}
            onClick={() =>
              void verify.run(async () => {
                setResult(null);
                setResult(await api<Verification>('/audit/verify'));
              })
            }
          >
            Verify chain
          </Button>
        }
      />
      <ErrorText message={verify.error} />
      {result ? (
        <Alert
          variant={result.ok ? 'success' : 'danger'}
          title={
            result.ok
              ? `Chain intact across ${result.count} events`
              : `Chain broken at event #${result.brokenAt}`
          }
        >
          <span className="break-all font-mono text-xs">Latest valid hash: {result.headHash}</span>
        </Alert>
      ) : null}
      <div className="max-w-xs">
        <Select label="Show" value={action} onChange={setAction}>
          <option value="">All events</option>
          <option value="owner.">Sign-in and security</option>
          <option value="feature.">Global features</option>
          <option value="plan.">Plans</option>
          <option value="workspace.">Workspaces</option>
        </Select>
      </div>
      <AuditList key={action} action={action} />
    </>
  );
}
