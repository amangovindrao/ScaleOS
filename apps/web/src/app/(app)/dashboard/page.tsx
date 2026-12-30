'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Badge, type BadgeVariant } from '@scaleos/ui';
import { Icon } from '@/components/icons';
import { useSession } from '@/components/SessionProvider';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { ErrorState, LinkButton, PageHeader, Skeleton, StatTile } from '@/components/ui';
import { api } from '@/lib/api';
import { describeAuditAction, formatShortDate, greeting, timeAgo } from '@/lib/format';
import type { DashboardResponse } from '@/lib/types';

/** Where each setup step is done, and the permission needed to open that page. */
const CHECKLIST_LINKS: Record<string, { href: string; permission: string }> = {
  profile: { href: '/settings', permission: 'platform.organization.manage' },
  branding: { href: '/settings?tab=branding', permission: 'platform.organization.manage' },
  departments: { href: '/departments', permission: 'platform.departments.create' },
  teams: { href: '/teams', permission: 'platform.teams.create' },
  members: { href: '/members?tab=invitations', permission: 'platform.members.create' },
  roles: { href: '/roles', permission: 'platform.roles.read' },
};

const SUBSCRIPTION_STATUS: Record<string, { label: string; variant: BadgeVariant }> = {
  trialing: { label: 'Trial', variant: 'info' },
  active: { label: 'Active', variant: 'paid' },
  past_due: { label: 'Payment due', variant: 'due' },
  canceled: { label: 'Cancelled', variant: 'neutral' },
};

export default function AgencyHomePage() {
  const router = useRouter();
  const { me, can } = useSession();
  const { mode, locale } = useWorkspace();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api<DashboardResponse>('/organizations/current/dashboard'));
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mode === 'freelancer') {
      router.replace('/today');
      return;
    }
    const handle = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(handle);
  }, [mode, router, load]);

  if (mode === 'freelancer') return null;

  const now = new Date();
  const firstName = me?.user.firstName || 'there';
  const invite = can('platform.members.create') ? (
    <LinkButton href="/members?tab=invitations" icon="plus">
      Invite a teammate
    </LinkButton>
  ) : null;

  if (loading && !data) {
    return (
      <div className="space-y-8" role="status" aria-label="Loading home">
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-8">
        <PageHeader title={`${greeting(now)}, ${firstName}`} />
        <ErrorState
          title="We couldn’t load your home screen"
          error={error}
          onRetry={() => void load()}
        />
      </div>
    );
  }

  if (!data) return null;

  const org = data.organization;
  const done = data.checklist.filter((item) => item.done).length;
  const total = data.checklist.length;
  const allDone = total > 0 && done === total;
  const stats = [
    {
      label: 'Members',
      value: data.counts.members,
      href: can('platform.members.read') ? '/members' : undefined,
    },
    {
      label: 'Departments',
      value: data.counts.departments,
      href: can('platform.departments.read') ? '/departments' : undefined,
    },
    {
      label: 'Teams',
      value: data.counts.teams,
      href: can('platform.teams.read') ? '/teams' : undefined,
    },
    ...(data.counts.pendingInvitations === null
      ? []
      : [
          {
            label: 'Invites waiting',
            value: data.counts.pendingInvitations,
            href: can('platform.members.read') ? '/members?tab=invitations' : undefined,
          },
        ]),
  ];
  const subscription = data.subscription
    ? (SUBSCRIPTION_STATUS[data.subscription.status] ?? {
        label: data.subscription.status,
        variant: 'neutral' as const,
      })
    : null;

  return (
    <div className="space-y-8">
      <PageHeader
        title={`${greeting(now)}, ${firstName}`}
        description={
          allDone
            ? `${org.name} is set up. Here’s what’s happening.`
            : `${org.name} is ${done} of ${total} steps from fully set up.`
        }
        actions={invite}
      />

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(
          [
            ['Leads', '/leads'],
            ['Clients', '/clients'],
            ['Projects', '/projects'],
            ['Interns', '/interns'],
          ] as const
        ).map(([label, href]) => (
          <Link key={href} href={href} className="glass-panel rounded-2xl px-4 py-4 font-semibold hover:bg-primary-soft">
            {label}
          </Link>
        ))}
      </section>

      <section
        aria-label="Team at a glance"
        className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
      >
        {stats.map((stat) => (
          <StatTile
            key={stat.label}
            label={stat.label}
            tone="primary"
            value={<span className="tabular-nums">{stat.value}</span>}
            href={stat.href}
          />
        ))}
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        <section
          aria-labelledby="setup-title"
          className="rounded-xl border border-border bg-surface p-5 shadow-e1 lg:col-span-3"
        >
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="setup-title" className="text-lg font-semibold text-text">
              {allDone ? 'Setup complete' : 'Getting set up'}
            </h2>
            <span className="text-sm font-semibold tabular-nums text-text-muted">
              {done} of {total} done
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            className="mt-3 h-2.5 overflow-hidden rounded-full bg-surface-sunken shadow-[inset_0_1px_2px_rgba(23,33,58,0.12)]"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
              style={{ width: `${total ? (done / total) * 100 : 0}%` }}
            />
          </div>
          <ul className="mt-4 divide-y divide-border">
            {data.checklist.map((item) => {
              const link = CHECKLIST_LINKS[item.key];
              const canOpen = link && can(link.permission);
              return (
                <li key={item.key} className="flex items-center gap-3 py-3">
                  <span
                    aria-hidden="true"
                    className={
                      item.done
                        ? 'flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-paid-soft text-paid'
                        : 'h-6 w-6 shrink-0 rounded-full border-2 border-border-strong'
                    }
                  >
                    {item.done ? <Icon name="check" className="h-4 w-4" /> : null}
                  </span>
                  <span
                    className={
                      item.done
                        ? 'min-w-0 flex-1 text-sm text-text-muted'
                        : 'min-w-0 flex-1 text-sm font-semibold text-text'
                    }
                  >
                    <span className="sr-only">{item.done ? 'Done: ' : 'To do: '}</span>
                    {item.label}
                  </span>
                  {!item.done && canOpen ? (
                    <Link
                      href={link.href}
                      aria-label={`Start: ${item.label}`}
                      className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-semibold text-primary hover:bg-primary-soft"
                    >
                      Start
                      <Icon name="chevronRight" className="h-4 w-4" />
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>

        <div className="space-y-6 lg:col-span-2">
          <section
            aria-labelledby="activity-title"
            className="rounded-xl border border-border bg-surface p-5 shadow-e1"
          >
            <h2 id="activity-title" className="text-lg font-semibold text-text">
              Recent activity
            </h2>
            {data.recentActivity.length === 0 ? (
              <p className="mt-3 text-sm text-text-muted">
                Nothing yet. Invites, new teams and setting changes will show up here.
              </p>
            ) : (
              <ol className="mt-3 space-y-3">
                {data.recentActivity.slice(0, 6).map((event) => (
                  <li key={event.id} className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-text">
                        {describeAuditAction(event.action)}
                      </p>
                      <p className="text-xs text-text-muted">
                        <time dateTime={event.createdAt}>
                          {timeAgo(new Date(event.createdAt), now, locale)}
                        </time>
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section
            aria-labelledby="plan-title"
            className="rounded-xl border border-border bg-surface p-5 shadow-e1"
          >
            <h2 id="plan-title" className="text-lg font-semibold text-text">
              Your plan
            </h2>
            {data.subscription && subscription ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-text">
                  <span className="font-semibold">{data.subscription.planName}</span>
                  {data.subscription.trialEndsAt ? (
                    <span className="text-text-muted">
                      {' '}
                      · trial ends {formatShortDate(data.subscription.trialEndsAt, locale)}
                    </span>
                  ) : null}
                </p>
                <Badge variant={subscription.variant}>{subscription.label}</Badge>
              </div>
            ) : (
              <p className="mt-3 text-sm text-text-muted">
                No plan is set up yet. A platform administrator can add one.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
