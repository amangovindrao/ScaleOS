'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo } from 'react';
import { cn } from '@scaleon/ui';
import { Icon } from '@/components/icons';
import { MoneyPath } from '@/components/MoneyPath';
import { useSession } from '@/components/SessionProvider';
import { useWorkspace } from '@/components/WorkspaceProvider';
import {
  EmptyState,
  ErrorState,
  LinkButton,
  Money,
  PageHeader,
  SampleDataTag,
  Skeleton,
} from '@/components/ui';
import { SampleLoadError, useDemoState } from '@/lib/demo-state';
import { daysFrom, greeting, plural } from '@/lib/format';
import { moneyPathStages, needsAttention } from '@/lib/money-path';
import { emptyWorld } from '@/lib/sample-data';
import { sampleNow, useSampleWorld } from '@/lib/sample-store';

export default function TodayPage() {
  const router = useRouter();
  const { me, can } = useSession();
  const { mode, currency, locale } = useWorkspace();
  const demo = useDemoState();
  const sample = useSampleWorld();
  const now = sampleNow();
  const world = useMemo(() => (demo === 'empty' ? emptyWorld() : sample), [demo, sample]);

  const stages = useMemo(() => moneyPathStages(world, now), [world, now]);
  const attention = useMemo(() => needsAttention(world, now), [world, now]);
  const paidThisWeek = useMemo(
    () =>
      world.invoices
        .filter(
          (invoice) =>
            invoice.status === 'paid' &&
            invoice.paidOn &&
            -daysFrom(new Date(invoice.paidOn), now) < 7,
        )
        .reduce((sum, invoice) => sum + invoice.amount, 0),
    [world, now],
  );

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
  const addClient = can('crm.companies.create') ? (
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
          {demo === null ? (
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

  if (demo === 'loading') {
    return (
      <div className="space-y-8" role="status" aria-label="Loading today">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-80 w-full" />
        <div className="grid gap-6 lg:grid-cols-2">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      </div>
    );
  }

  if (demo === 'error') {
    return (
      <div className="space-y-8">
        {header}
        <ErrorState
          title="We couldn’t load your money path"
          error={new SampleLoadError()}
          onRetry={() => router.replace('/today')}
        />
      </div>
    );
  }

  const isEmpty = stages.every((stage) => stage.amount === 0);

  return (
    <div className="space-y-8">
      {header}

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
          <SampleDataTag />
        </div>
        <MoneyPath stages={stages} currency={currency} locale={locale} />
        {isEmpty ? (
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
                    href={`/clients/${item.clientId}`}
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

        <section
          aria-labelledby="week-title"
          className="rounded-xl border border-border bg-surface p-5 shadow-e1 lg:col-span-2"
        >
          <div className="flex items-start justify-between gap-2">
            <h2 id="week-title" className="text-lg font-semibold text-text">
              This week
            </h2>
            <SampleDataTag />
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-4">
            <div className="rounded-lg bg-surface-subtle p-4">
              <dt className="text-sm text-text-muted">Hours logged</dt>
              <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-text">
                {world.hoursThisWeek}
              </dd>
            </div>
            <div className="rounded-lg bg-surface-subtle p-4">
              <dt className="text-sm text-text-muted">Paid to you</dt>
              <dd className="mt-1 font-display text-2xl font-bold text-paid">
                <Money amount={paidThisWeek} currency={currency} locale={locale} />
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
