'use client';

import { Card } from '@scaleos/ui';
import { LoadError, Loading, PageHeader } from '@/components/ui';
import { useResource } from '@/lib/hooks';

interface Analytics {
  users: number;
  workspaces: number;
  activeWorkspaces: number;
  suspendedWorkspaces: number;
  members: number;
  signups: Array<{ day: string; count: number }>;
}

export default function AnalyticsPage() {
  const { data, error, loading, reload } = useResource<Analytics>('/analytics');
  const max = Math.max(1, ...(data?.signups.map((row) => row.count) ?? [1]));

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Registrations and account health across ScaleOs. Customer content is not shown."
      />
      {loading ? <Loading /> : null}
      {error ? <LoadError message={error} onRetry={reload} /> : null}
      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              ['Users', data.users],
              ['Workspaces', data.workspaces],
              ['Active', data.activeWorkspaces],
              ['Suspended', data.suspendedWorkspaces],
              ['Members', data.members],
            ].map(([label, value]) => (
              <Card key={label}>
                <p className="text-sm text-text-muted">{label}</p>
                <p className="mt-1 font-display text-3xl font-bold">{value}</p>
              </Card>
            ))}
          </div>
          <Card>
            <h2 className="font-semibold">Sign-ups in the last 30 days</h2>
            {data.signups.length === 0 ? (
              <p className="mt-3 text-sm text-text-muted">No registrations in this period.</p>
            ) : (
              <ul className="mt-4 space-y-2">
                {data.signups.map((row) => (
                  <li key={row.day} className="grid grid-cols-[7rem_1fr_2rem] items-center gap-3 text-sm">
                    <span className="text-text-muted">{row.day}</span>
                    <span className="h-2 rounded-full bg-surface-sunken">
                      <span
                        className="block h-2 rounded-full bg-primary"
                        style={{ width: `${(row.count / max) * 100}%` }}
                      />
                    </span>
                    <span className="text-right font-semibold">{row.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      ) : null}
    </>
  );
}
