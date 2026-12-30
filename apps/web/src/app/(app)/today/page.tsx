'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { cn } from '@scaleos/ui';
import { useAccess } from '@/components/flow/access';
import { Icon } from '@/components/icons';
import { MoneyPath } from '@/components/MoneyPath';
import { useSession } from '@/components/SessionProvider';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { EmptyState, ErrorState, LinkButton, Money, PageHeader, Skeleton } from '@/components/ui';
import { api, buildQuery } from '@/lib/api';
import { fetchAll, optional } from '@/lib/flow';
import type { Client, InvoiceRow, ProposalRow, TimeSummary } from '@/lib/flow-types';
import { formatMinutes, greeting, localDayKey, plural } from '@/lib/format';
import {
  moneyPathStages,
  needsAttention,
  otherCurrencyCount,
  paidInLastWeek,
} from '@/lib/money-path';
import { useResource } from '@/lib/use-resource';

export default function TodayPage() {
  const router = useRouter();
  const { me } = useSession();
  const { mode, currency, locale } = useWorkspace();
  const { sees, may } = useAccess();
  const [now] = useState(() => new Date());

  const resource = useResource(mode === 'freelancer' ? 'today' : null, async (signal) => {
    const weekAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    const [proposals, invoices, clients, time] = await Promise.all([
      optional(sees('proposals'), () => fetchAll<ProposalRow>('/proposals', {}, { signal })),
      optional(sees('invoices'), () =>
        fetchAll<InvoiceRow>('/finance/invoices', {}, { signal, pageSize: 200 }),
      ),
      optional(sees('clients') && sees('invoices'), () =>
        fetchAll<Client>('/clients', {}, { signal }),
      ),
      optional(sees('time'), () =>
        api<TimeSummary>(
          `/time-entries/summary${buildQuery({ from: localDayKey(weekAgo), to: localDayKey(now) })}`,
          { signal },
        ),
      ),
    ]);
    const input = {
      currency,
      proposals,
      invoices,
      clientNames: new Map((clients ?? []).map((client) => [client.id, client.name])),
    };
    return { input, time };
  });

  const input = resource.data?.input;
  const stages = useMemo(() => (input ? moneyPathStages(input, now) : []), [input, now]);
  const attention = useMemo(() => needsAttention(stages), [stages]);

  useEffect(() => {
    if (mode === 'agency') router.replace('/dashboard');
  }, [mode, router]);

  if (mode === 'agency') return null;

  const firstName = me?.user.firstName || 'there';
  const dateLine = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now);
  const addClient = may('clients', 'crm.companies.create') ? (
    <LinkButton href="/clients/new" icon="plus">
      Add a client
    </LinkButton>
  ) : null;

  const header = (
    <PageHeader
      title={`${greeting(now)}, ${firstName}`}
      description={
        <>
          {dateLine}
          {input ? (
            <>
              {' · '}
              <span className="font-semibold text-text">
                {attention.length === 0
                  ? 'Nothing needs you today'
                  : `${plural(attention.length, 'thing')} need${attention.length === 1 ? 's' : ''} you today`}
              </span>
            </>
          ) : null}
        </>
      }
      actions={addClient}
    />
  );

  if (resource.error) {
    return (
      <div className="space-y-8">
        {header}
        <ErrorState
          title="We couldn’t load your money path"
          error={resource.error}
          onRetry={resource.reload}
        />
      </div>
    );
  }

  if (!input) {
    return (
      <div className="space-y-8" role="status" aria-label="Loading today">
        <Skeleton className="h-10 w-72 max-w-full" />
        <Skeleton className="h-80 w-full" />
        <div className="grid gap-6 lg:grid-cols-2">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      </div>
    );
  }

  const time = resource.data?.time ?? null;
  const noAccess = !input.proposals && !input.invoices;
  const isEmpty = stages.every((stage) => stage.items.length === 0);
  const elsewhere = otherCurrencyCount(input);

  return (
    <div className="space-y-8">
      {header}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(
          [
            ['Leads', '/leads'],
            ['Clients', '/clients'],
            ['Proposals', '/proposals'],
            ['Interns', '/interns'],
          ] as const
        ).map(([label, href]) => (
          <Link key={href} href={href} className="glass-panel rounded-2xl px-4 py-4 font-semibold hover:bg-primary-soft">
            {label}
          </Link>
        ))}
      </section>

      <section
        aria-labelledby="money-path-title"
        className="rounded-xl border border-border bg-surface p-4 shadow-e1 sm:p-6"
      >
        <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="money-path-title" className="text-xl font-semibold text-text">
              Your money path
            </h2>
            <p className="mt-0.5 text-sm text-text-muted">
              From first offer to paid. Taller blocks hold more money.
            </p>
          </div>
        </div>
        {noAccess ? (
          <div className="mt-4">
            <EmptyState
              icon="money"
              title="The money path isn’t available to you"
              description="It needs access to proposals or invoices. Ask your workspace owner if you should see them."
            />
          </div>
        ) : (
          <MoneyPath stages={stages} currency={currency} locale={locale} />
        )}
        {elsewhere > 0 ? (
          <p className="mt-3 text-sm text-text-muted">
            Showing {currency} only. {plural(elsewhere, 'record')} in other currencies{' '}
            {elsewhere === 1 ? 'is' : 'are'} left out.
          </p>
        ) : null}
        {isEmpty && !noAccess ? (
          <div className="mt-6">
            <EmptyState
              icon="money"
              title="Your money path is empty"
              description="It fills up as you send proposals and invoices. Start by adding the people you work for."
              action={addClient}
            />
          </div>
        ) : null}
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        <section
          aria-labelledby="attention-title"
          className="rounded-xl border border-border bg-surface p-5 shadow-e1 lg:col-span-3"
        >
          <h2 id="attention-title" className="text-lg font-semibold text-text">
            Needs you today
          </h2>
          {attention.length === 0 ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-text-muted">
              <Icon name="check" className="h-4 w-4 text-paid" />
              You’re all caught up.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {attention.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="flex items-start gap-3 rounded-lg border border-border px-3 py-3 transition-[box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-e2"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                        item.tone === 'overdue'
                          ? 'bg-overdue-soft text-overdue'
                          : 'bg-due-soft text-due',
                      )}
                    >
                      <Icon name={item.tone === 'overdue' ? 'alert' : 'send'} className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1 text-sm text-text">
                      <span className="sr-only">
                        {item.tone === 'overdue' ? 'Overdue: ' : 'Follow up: '}
                      </span>
                      {item.text}
                    </span>
                    <Icon name="chevronRight" className="mt-1 h-4 w-4 shrink-0 text-text-subtle" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {time || input.invoices ? (
          <section
            aria-labelledby="week-title"
            className="rounded-xl border border-border bg-surface p-5 shadow-e1 lg:col-span-2"
          >
            <h2 id="week-title" className="text-lg font-semibold text-text">
              Last 7 days
            </h2>
            <dl className="mt-4 grid grid-cols-2 gap-4">
              {time ? (
                <div className="min-w-0 rounded-lg bg-surface-subtle p-4">
                  <dt className="text-sm text-text-muted">Time logged</dt>
                  <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-text">
                    {formatMinutes(time.totalMinutes)}
                  </dd>
                </div>
              ) : null}
              {input.invoices ? (
                <div className="min-w-0 rounded-lg bg-surface-subtle p-4">
                  <dt className="text-sm text-text-muted">Paid to you</dt>
                  <dd className="mt-1 break-words font-display text-2xl font-bold text-paid">
                    <Money
                      amount={paidInLastWeek(input, now)}
                      currency={currency}
                      locale={locale}
                    />
                  </dd>
                </div>
              ) : null}
            </dl>
          </section>
        ) : null}
      </div>
    </div>
  );
}
