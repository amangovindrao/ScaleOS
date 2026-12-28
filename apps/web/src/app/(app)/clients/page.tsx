'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Button } from '@scaleon/ui';
import { Icon } from '@/components/icons';
import { useSession } from '@/components/SessionProvider';
import { useWorkspace } from '@/components/WorkspaceProvider';
import {
  EmptyState,
  ErrorState,
  LinkButton,
  Money,
  NoAccess,
  PageHeader,
  SampleDataTag,
  Skeleton,
  StatusBadge,
  TableSkeleton,
  selectClass,
  inputClass,
} from '@/components/ui';
import { SampleLoadError, useDemoState } from '@/lib/demo-state';
import { plural } from '@/lib/format';
import { clientMoney, clientMoneyStatus, type ClientStatus } from '@/lib/sample-data';
import { sampleNow, useSampleWorld } from '@/lib/sample-store';

const STATUS_FILTERS: Array<{ value: 'all' | ClientStatus; label: string }> = [
  { value: 'all', label: 'All statuses' },
  { value: 'active', label: 'Active' },
  { value: 'onboarding', label: 'Onboarding' },
  { value: 'paused', label: 'Paused' },
  { value: 'completed', label: 'Completed' },
];

export default function ClientsPage() {
  const router = useRouter();
  const { can } = useSession();
  const { currency, locale } = useWorkspace();
  const demo = useDemoState();
  const world = useSampleWorld();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | ClientStatus>('all');
  const canCreate = can('crm.companies.create');

  const rows = useMemo(() => {
    const now = sampleNow();
    const source = demo === 'empty' ? [] : world.clients;
    return source.map((client) => {
      const money = clientMoney(world, client.id, now);
      return { client, money, moneyStatus: clientMoneyStatus(money) };
    });
  }, [world, demo]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(({ client }) => {
      if (status !== 'all' && client.status !== status) return false;
      if (!q) return true;
      return [
        client.name,
        client.city,
        client.industry,
        ...client.contacts.map((contact) => contact.name),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [rows, query, status]);

  if (!can('crm.companies.read')) {
    return (
      <div className="space-y-6">
        <PageHeader title="Clients" />
        <NoAccess what="clients" role="Account & Client Manager" />
      </div>
    );
  }

  const addButton = canCreate ? (
    <LinkButton href="/clients/new" icon="plus">
      Add client
    </LinkButton>
  ) : null;

  const header = (
    <PageHeader
      title="Clients"
      meta={<SampleDataTag />}
      description="Everyone you work for, and what they owe you."
      actions={addButton}
    />
  );

  if (demo === 'loading') {
    return (
      <div className="space-y-6">
        {header}
        <Skeleton className="h-11 w-full max-w-md" />
        <TableSkeleton rows={6} />
      </div>
    );
  }

  if (demo === 'error') {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState
          title="We couldn’t load your clients"
          error={new SampleLoadError()}
          onRetry={() => router.replace('/clients')}
        />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          icon="clients"
          title="No clients yet"
          description="Add the people and companies you work for. You’ll see what each one owes you right here."
          action={addButton}
        />
      </div>
    );
  }

  const filtersActive = query.trim() !== '' || status !== 'all';

  return (
    <div className="space-y-6">
      {header}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative sm:max-w-sm sm:flex-1">
          <label htmlFor="client-search" className="sr-only">
            Find a client
          </label>
          <Icon
            name="search"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-subtle"
          />
          <input
            id="client-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name, contact or city"
            className={`${inputClass} pl-9`}
          />
        </div>
        <div className="sm:w-48">
          <label htmlFor="client-status" className="sr-only">
            Status
          </label>
          <select
            id="client-status"
            value={status}
            onChange={(event) => setStatus(event.target.value as 'all' | ClientStatus)}
            className={selectClass}
          >
            {STATUS_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <p className="text-sm text-text-muted sm:ml-auto" aria-live="polite">
          {plural(filtered.length, 'client')}
        </p>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon="search"
          title="No clients match"
          description={
            query.trim()
              ? `Nothing matches “${query.trim()}” with this status.`
              : 'No clients have this status.'
          }
          action={
            filtersActive ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery('');
                  setStatus('all');
                }}
              >
                Clear search
              </Button>
            ) : null
          }
        />
      ) : (
        <>
          {/* Flat table from 640px up */}
          <div className="hidden overflow-hidden rounded-lg border border-border bg-surface sm:block">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Clients</caption>
              <thead className="bg-surface-subtle text-xs font-semibold uppercase tracking-wider text-text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Client
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Main contact
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    Open projects
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Owes you
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map(({ client, money, moneyStatus }) => (
                  <tr key={client.id} className="hover:bg-surface-subtle/60">
                    <td className="px-4 py-3">
                      <Link
                        href={`/clients/${client.id}`}
                        className="font-semibold text-text hover:text-primary hover:underline"
                      >
                        {client.name}
                      </Link>
                      <p className="text-xs text-text-muted">
                        {client.industry} · {client.city}
                      </p>
                    </td>
                    <td className="hidden px-4 py-3 text-text-muted md:table-cell">
                      {client.contacts[0]?.name ?? '—'}
                    </td>
                    <td className="hidden px-4 py-3 tabular-nums text-text-muted lg:table-cell">
                      {client.openProjects}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {moneyStatus ? <StatusBadge status={moneyStatus} /> : null}
                        <Money
                          amount={money.owed}
                          currency={currency}
                          locale={locale}
                          className="font-semibold text-text"
                        />
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={client.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Cards below 640px */}
          <ul className="space-y-3 sm:hidden">
            {filtered.map(({ client, money, moneyStatus }) => (
              <li
                key={client.id}
                className="relative rounded-lg border border-border bg-surface p-4 shadow-e1"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      href={`/clients/${client.id}`}
                      className="font-semibold text-text after:absolute after:inset-0 after:rounded-lg"
                    >
                      {client.name}
                    </Link>
                    <p className="truncate text-xs text-text-muted">
                      {client.contacts[0]?.name ?? 'No contact yet'}
                    </p>
                  </div>
                  <StatusBadge status={client.status} />
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3 text-sm">
                  <span className="text-text-muted">Owes you</span>
                  <span className="flex items-center gap-2">
                    {moneyStatus ? <StatusBadge status={moneyStatus} /> : null}
                    <Money
                      amount={money.owed}
                      currency={currency}
                      locale={locale}
                      className="font-semibold text-text"
                    />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
