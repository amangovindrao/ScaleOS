'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Button, Card, Input } from '@scaleos/ui';
import { LoadError, Loading, PageHeader, Select, StatusBadge } from '@/components/ui';
import { buildQuery } from '@/lib/api';
import { formatDateTime, humanize } from '@/lib/format';
import { useResource } from '@/lib/hooks';
import type { WorkspaceListItem } from '@/lib/types';

interface WorkspacePage {
  items: WorkspaceListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export default function WorkspacesPage() {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useResource<WorkspacePage>(
    `/workspaces${buildQuery({ q, status, page })}`,
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  function submit(event: FormEvent) {
    event.preventDefault();
    setQ(search.trim());
    setPage(1);
  }

  return (
    <>
      <PageHeader
        title="Workspaces"
        description="Account details and usage counts only. Customer content is not available here."
      />
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
        <Input
          label="Search"
          type="search"
          placeholder="Name or slug"
          maxLength={100}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          label="Status"
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        >
          <option value="">All</option>
          {['active', 'suspended', 'pending', 'archived'].map((value) => (
            <option key={value} value={value}>
              {humanize(value)}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>
      {loading ? <Loading /> : null}
      {error ? <LoadError message={error} onRetry={reload} /> : null}
      {data && data.items.length === 0 ? <Card>No workspaces match.</Card> : null}
      {data && data.items.length > 0 ? (
        <Card flush>
          <ul className="divide-y divide-border">
            {data.items.map((item) => (
              <li key={item.id}>
                <Link
                  href={`/workspaces/${item.id}`}
                  className="flex flex-col gap-2 px-5 py-3 hover:bg-surface-subtle sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-primary">{item.name}</span>
                    <span className="block text-sm text-text-muted">
                      {humanize(item.workspaceType)} · {item.plan?.name ?? 'No plan'} ·{' '}
                      {item.activeMembers} {item.activeMembers === 1 ? 'member' : 'members'} ·
                      Created {formatDateTime(item.createdAt)}
                    </span>
                  </span>
                  <span>
                    <StatusBadge status={item.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {data && pages > 1 ? (
        <div className="flex items-center justify-between text-sm text-text-muted">
          <span>
            Page {page} of {pages} · {data.total} total
          </span>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
