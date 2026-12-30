'use client';

import { useState, type FormEvent } from 'react';
import { Button, Card, Input } from '@scaleos/ui';
import { Dialog, LoadError, Loading, PageHeader, ReasonInput, StatusBadge } from '@/components/ui';
import { api, buildQuery } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useAction, useResource } from '@/lib/hooks';

interface AccountRow {
  id: string;
  email: string;
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
  firstName: string | null;
  lastName: string | null;
}

interface AccountPage {
  items: AccountRow[];
  total: number;
  page: number;
  pageSize: number;
}

export default function AccountsPage() {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useResource<AccountPage>(
    `/accounts${buildQuery({ q, page })}`,
  );
  const [target, setTarget] = useState<AccountRow | null>(null);
  const [reason, setReason] = useState('');
  const action = useAction();

  function submit(event: FormEvent) {
    event.preventDefault();
    setQ(search.trim());
    setPage(1);
  }

  return (
    <>
      <PageHeader
        title="Accounts"
        description="Who registered, when they joined, and whether the account can sign in."
      />
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Input
            label="Search email"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>
      {loading ? <Loading /> : null}
      {error ? <LoadError message={error} onRetry={reload} /> : null}
      {data ? (
        <Card flush>
          <ul className="divide-y divide-border">
            {data.items.map((item) => (
              <li key={item.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <span>
                  <span className="block font-semibold">
                    {[item.firstName, item.lastName].filter(Boolean).join(' ') || item.email}
                  </span>
                  <span className="block text-sm text-text-muted">
                    {item.email} · Registered {formatDateTime(item.createdAt)}
                    {item.lastLoginAt ? ` · Last sign-in ${formatDateTime(item.lastLoginAt)}` : ''}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <StatusBadge status={item.status} />
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setTarget(item);
                      setReason('');
                    }}
                  >
                    {item.status === 'suspended' ? 'Restore' : 'Suspend'}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {target ? (
        <Dialog
          title={target.status === 'suspended' ? 'Restore account' : 'Suspend account'}
          confirmLabel={target.status === 'suspended' ? 'Restore' : 'Suspend'}
          busy={action.busy}
          error={action.error}
          onClose={() => setTarget(null)}
          onConfirm={() =>
            void action.run(async () => {
              await api(`/accounts/${target.id}/status`, {
                method: 'PUT',
                body: {
                  status: target.status === 'suspended' ? 'active' : 'suspended',
                  reason,
                },
              });
              setTarget(null);
              reload();
            })
          }
        >
          <p className="text-sm text-text-muted">{target.email}</p>
          <ReasonInput value={reason} onChange={setReason} required />
        </Dialog>
      ) : null}
    </>
  );
}
