'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card, Input } from '@scaleon/ui';
import { api, describeError } from '@/lib/api';
import type { DashboardResponse } from '@/lib/types';
import { useSession } from '@/components/SessionProvider';
import { ErrorBanner, PageHeader, Skeleton, formatDateTime, selectClass } from '@/components/ui';

const WORKING_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

function CreateOrganizationForm() {
  const { refresh } = useSession();
  const [form, setForm] = useState({
    name: '',
    businessType: '',
    website: '',
    contactEmail: '',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h' as '12h' | '24h',
  });
  const [workingDays, setWorkingDays] = useState<string[]>(['mon', 'tue', 'wed', 'thu', 'fri']);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    setBusy(true);
    try {
      await api('/organizations', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          businessType: form.businessType.trim() || null,
          website: form.website.trim() || null,
          contactEmail: form.contactEmail.trim() || null,
          timezone: form.timezone.trim() || undefined,
          currency: form.currency.trim().toUpperCase() || undefined,
          dateFormat: form.dateFormat,
          timeFormat: form.timeFormat,
          workingDays,
        },
      });
      await refresh();
      setSuccess(form.name.trim());
    } catch (err) {
      const detail = describeError(err);
      setError(detail);
    } finally {
      setBusy(false);
    }
  };

  if (success) {
    return (
      <Card header={<h2 className="text-base font-semibold text-text">Organization created</h2>}>
        <Alert variant="success">
          {success} is ready. Use the organization switcher in the header if you belong to more than one workspace.
        </Alert>
      </Card>
    );
  }

  return (
    <Card
      header={
        <div>
          <h2 className="text-base font-semibold text-text">Create your organization</h2>
          <p className="mt-0.5 text-sm text-text-muted">Every registered business operates inside its own isolated workspace.</p>
        </div>
      }
    >
      {error ? (
        <div className="mb-4">
          <Alert variant="danger">{error}</Alert>
        </div>
      ) : null}
      <form onSubmit={(event) => { void onSubmit(event); }} className="space-y-4">
        <Input
          label="Organization name"
          required
          value={form.name}
          onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
          placeholder="Northstar Digital"
          error={fieldErrors.name}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Business type" value={form.businessType} onChange={(event) => setForm((prev) => ({ ...prev, businessType: event.target.value }))} placeholder="Marketing agency" />
          <Input label="Website" value={form.website} onChange={(event) => setForm((prev) => ({ ...prev, website: event.target.value }))} placeholder="https://example.com" />
          <Input label="Contact email" type="email" value={form.contactEmail} onChange={(event) => setForm((prev) => ({ ...prev, contactEmail: event.target.value }))} />
          <Input label="Time zone" value={form.timezone} onChange={(event) => setForm((prev) => ({ ...prev, timezone: event.target.value }))} placeholder="Asia/Kolkata" />
          <Input label="Currency" value={form.currency} onChange={(event) => setForm((prev) => ({ ...prev, currency: event.target.value.toUpperCase().slice(0, 3) }))} placeholder="INR" />
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium text-text">Time format</span>
            <select className={selectClass} value={form.timeFormat} onChange={(event) => setForm((prev) => ({ ...prev, timeFormat: event.target.value as '12h' | '24h' }))}>
              <option value="12h">12-hour</option>
              <option value="24h">24-hour</option>
            </select>
          </label>
        </div>
        <fieldset>
          <legend className="text-sm font-medium text-text">Working days</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {WORKING_DAYS.map((day) => {
              const checked = workingDays.includes(day);
              return (
                <label key={day} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-border-strong px-3 text-sm capitalize has-[:checked]:border-primary has-[:checked]:bg-primary-soft">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--s-color-primary)]"
                    checked={checked}
                    onChange={() => setWorkingDays((prev) => (checked ? prev.filter((item) => item !== day) : [...prev, day]))}
                  />
                  {day}
                </label>
              );
            })}
          </div>
        </fieldset>
        <Button type="submit" loading={busy}>
          Create organization
        </Button>
      </form>
    </Card>
  );
}

export default function DashboardPage() {
  const { me, can } = useSession();
  const hasOrg = Boolean(me?.activeOrganizationId);
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(hasOrg);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!hasOrg) return;
    setLoading(true);
    setError(null);
    try {
      setData(await api<DashboardResponse>('/organizations/current/dashboard'));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [hasOrg]);

  useEffect(() => {
    const handle = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(handle);
  }, [load]);

  if (!hasOrg) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Welcome to ScaleOn OS"
          description="You are not part of an organization yet. Create one to start configuring departments, inviting your team and managing work."
        />
        <div className="max-w-2xl">
          <CreateOrganizationForm />
        </div>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-56" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Dashboard" />
        <ErrorBanner message={error} onRetry={() => void load()} />
      </div>
    );
  }

  if (!data) return null;

  const org = data.organization;
  const isEmpty = data.counts.members <= 1 && data.counts.departments === 0 && data.counts.teams === 0;
  const stats = [
    { label: 'Members', value: data.counts.members, href: can('platform.members.read') ? '/members' : undefined },
    { label: 'Departments', value: data.counts.departments, href: can('platform.departments.read') ? '/departments' : undefined },
    { label: 'Teams', value: data.counts.teams, href: can('platform.teams.read') ? '/teams' : undefined },
    { label: 'Pending invitations', value: data.counts.pendingInvitations ?? 0, href: can('platform.members.read') ? '/members?tab=invitations' : undefined },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title={org.name}
        description={org.profile.description || 'Organization overview and configuration status.'}
        actions={
          <>
            <Badge variant={org.status === 'active' ? 'success' : org.status === 'suspended' ? 'danger' : 'warning'}>{org.status}</Badge>
            {can('platform.organization.manage') ? (
              <Link href="/settings" className="inline-flex h-10 items-center rounded-md border border-border-strong px-4 text-sm font-medium text-text hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring">
                Organization settings
              </Link>
            ) : null}
          </>
        }
      />

      {isEmpty ? (
        <Alert variant="info" title="Your organization is ready.">
          Start by configuring your departments and inviting your team.
        </Alert>
      ) : null}

      <section aria-label="Organization stats" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => {
          const body = (
            <Card>
              <p className="text-sm text-text-muted">{stat.label}</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight text-text">{stat.value}</p>
            </Card>
          );
          return stat.href ? (
            <Link key={stat.label} href={stat.href} className="block rounded-lg transition-shadow hover:shadow-sm focus-visible:outline-2 focus-visible:outline-focus-ring">
              {body}
            </Link>
          ) : (
            <div key={stat.label}>{body}</div>
          );
        })}
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        <section className="lg:col-span-3">
          <Card
            header={
              <div>
                <h2 className="text-base font-semibold text-text">Configuration checklist</h2>
                <p className="mt-0.5 text-sm text-text-muted">Complete these steps to get your workspace ready.</p>
              </div>
            }
          >
            <ul className="divide-y divide-border">
              {data.checklist.map((item) => (
                <li key={item.key} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <span className={item.done ? 'text-text' : 'text-text-muted'}>{item.label}</span>
                  <Badge variant={item.done ? 'success' : 'neutral'}>{item.done ? 'Done' : 'To do'}</Badge>
                </li>
              ))}
            </ul>
          </Card>
        </section>
        <section className="lg:col-span-2 space-y-6">
          <Card header={<h2 className="text-base font-semibold text-text">Subscription</h2>}>
            {data.subscription ? (
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-text-muted">Plan</dt>
                  <dd className="font-medium text-text">{data.subscription.planName}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-text-muted">Status</dt>
                  <dd>
                    <Badge variant={data.subscription.status === 'active' ? 'success' : data.subscription.status === 'trialing' ? 'info' : 'warning'}>
                      {data.subscription.status}
                    </Badge>
                  </dd>
                </div>
                {data.subscription.trialEndsAt ? (
                  <div className="flex justify-between gap-2">
                    <dt className="text-text-muted">Trial ends</dt>
                    <dd className="text-text">{formatDateTime(data.subscription.trialEndsAt)}</dd>
                  </div>
                ) : null}
              </dl>
            ) : (
              <p className="text-sm text-text-muted">No subscription plan is assigned yet. A platform administrator can configure one.</p>
            )}
          </Card>
        </section>
      </div>

      <section>
        <Card
          header={
            <div>
              <h2 className="text-base font-semibold text-text">Recent activity</h2>
              <p className="mt-0.5 text-sm text-text-muted">Audit events recorded for this organization.</p>
            </div>
          }
          footer={
            can('platform.audit.read') ? (
              <Link href="/settings?tab=security" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
                View security logs
              </Link>
            ) : undefined
          }
        >
          {data.recentActivity.length === 0 ? (
            <p className="text-sm text-text-muted">No activity has been recorded yet. Actions like inviting members or creating departments will appear here.</p>
          ) : (
            <ul className="divide-y divide-border">
              {data.recentActivity.map((event) => (
                <li key={event.id} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <span className="font-medium text-text">{event.action}</span>
                  <span className="text-xs text-text-muted">
                    {event.resourceType}
                    {event.resourceId ? ` · ${event.resourceId.slice(0, 8)}` : ''} · {formatDateTime(event.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>
    </div>
  );
}
