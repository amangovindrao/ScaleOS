'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card } from '@scaleos/ui';
import { api, buildQuery, describeError } from '@/lib/api';
import type { AuditEventView, Paginated } from '@/lib/types';
import { useSession } from '@/components/SessionProvider';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  PageHeader,
  Pagination,
  Skeleton,
  TableSkeleton,
  formatDateTime,
  selectClass,
} from '@/components/ui';

type Tab = 'overview' | 'organizations' | 'users' | 'audit';

interface PlatformOverview {
  organizations: { total: number; byStatus: Record<string, number> };
  users: { total: number; active: number };
  subscriptions: { byStatus: Record<string, number>; activeTrials: number };
  recentEvents: Array<{
    id: string;
    organizationId: string | null;
    organizationName: string | null;
    actorType: string;
    action: string;
    resourceType: string;
    createdAt: string;
  }>;
}

interface PlatformOrganization {
  id: string;
  name: string;
  slug: string;
  status: string;
  ownerEmail: string | null;
  businessType: string | null;
  country: string | null;
  memberCount: number;
  createdAt: string;
}

interface PlatformUser {
  id: string;
  email: string;
  status: string;
  firstName: string;
  lastName: string;
  lastLoginAt: string | null;
  createdAt: string;
}

const inputClass =
  'h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text placeholder:text-text-subtle focus-visible:outline-2 focus-visible:outline-focus-ring';

export default function PlatformPage() {
  const { platformPermissions } = useSession();
  const canRead = platformPermissions.includes('platform.organization.read');
  const canManage = platformPermissions.includes('platform.organization.manage');
  const canAudit = platformPermissions.includes('platform.audit.read');
  const canUsers = platformPermissions.includes('platform.members.read');

  const [tab, setTab] = useState<Tab>('overview');
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [orgs, setOrgs] = useState<Paginated<PlatformOrganization> | null>(null);
  const [orgQuery, setOrgQuery] = useState('');
  const [orgStatus, setOrgStatus] = useState('');
  const [orgPage, setOrgPage] = useState(1);
  const [users, setUsers] = useState<Paginated<PlatformUser> | null>(null);
  const [userQuery, setUserQuery] = useState('');
  const [userPage, setUserPage] = useState(1);
  const [audit, setAudit] = useState<Paginated<AuditEventView> | null>(null);
  const [auditAction, setAuditAction] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusTarget, setStatusTarget] = useState<{
    org: PlatformOrganization;
    next: 'active' | 'suspended';
  } | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOverview(await api<PlatformOverview>('/platform/overview'));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadOrgs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOrgs(
        await api<Paginated<PlatformOrganization>>(
          `/platform/organizations${buildQuery({ q: orgQuery.trim(), status: orgStatus, page: orgPage, pageSize: 20 })}`,
        ),
      );
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [orgQuery, orgStatus, orgPage]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setUsers(
        await api<Paginated<PlatformUser>>(
          `/platform/users${buildQuery({ q: userQuery.trim(), page: userPage, pageSize: 20 })}`,
        ),
      );
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [userQuery, userPage]);

  const loadAudit = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setAudit(
        await api<Paginated<AuditEventView>>(
          `/platform/audit-logs${buildQuery({ action: auditAction.trim(), page: auditPage, pageSize: 25 })}`,
        ),
      );
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [auditAction, auditPage]);

  useEffect(() => {
    const handle = setTimeout(() => {
      if (!canRead) {
        setLoading(false);
        return;
      }
      if (tab === 'overview') void loadOverview();
      else if (tab === 'organizations') void loadOrgs();
      else if (tab === 'users' && canUsers) void loadUsers();
      else if (tab === 'audit' && canAudit) void loadAudit();
    }, 0);
    return () => clearTimeout(handle);
  }, [tab, canRead, canUsers, canAudit, loadOverview, loadOrgs, loadUsers, loadAudit]);

  const confirmStatusChange = async () => {
    if (!statusTarget) return;
    setStatusBusy(true);
    try {
      await api(`/platform/organizations/${statusTarget.org.id}/status`, {
        method: 'POST',
        body: { status: statusTarget.next },
      });
      setNotice(`${statusTarget.org.name} is now ${statusTarget.next}.`);
      setStatusTarget(null);
      await loadOrgs();
    } catch (err) {
      setError(describeError(err));
      setStatusTarget(null);
    } finally {
      setStatusBusy(false);
    }
  };

  if (!canRead) {
    return (
      <div className="space-y-4">
        <PageHeader title="Platform administration" />
        <EmptyState
          title="Platform access required"
          description="This area is restricted to ScaleOs platform administrators. Organization roles cannot open it."
        />
      </div>
    );
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'organizations', label: 'Organizations' },
    ...(canUsers ? [{ id: 'users' as Tab, label: 'Users' }] : []),
    ...(canAudit ? [{ id: 'audit' as Tab, label: 'Platform audit log' }] : []),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform administration"
        description="ScaleOs-level oversight of organizations, users, subscriptions and platform audit events. Every privileged action is logged."
      />
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <ErrorBanner message={error} onRetry={() => setTab((current) => current)} /> : null}

      <div
        className="flex flex-wrap gap-1 rounded-lg border border-border bg-surface p-1"
        role="tablist"
        aria-label="Platform sections"
      >
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`h-9 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
              tab === item.id
                ? 'bg-primary-soft text-primary'
                : 'text-text-muted hover:bg-surface-subtle'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'overview' ? (
        loading && !overview ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-24" />
            ))}
          </div>
        ) : overview ? (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card>
                <p className="text-sm text-text-muted">Organizations</p>
                <p className="mt-1 text-3xl font-semibold tabular-nums">
                  {overview.organizations.total}
                </p>
                <p className="mt-1 text-xs text-text-subtle">
                  {Object.entries(overview.organizations.byStatus)
                    .map(([status, count]) => `${count} ${status}`)
                    .join(' · ') || 'No organizations yet'}
                </p>
              </Card>
              <Card>
                <p className="text-sm text-text-muted">Users</p>
                <p className="mt-1 text-3xl font-semibold tabular-nums">{overview.users.total}</p>
                <p className="mt-1 text-xs text-text-subtle">{overview.users.active} active</p>
              </Card>
              <Card>
                <p className="text-sm text-text-muted">Active trials</p>
                <p className="mt-1 text-3xl font-semibold tabular-nums">
                  {overview.subscriptions.activeTrials}
                </p>
                <p className="mt-1 text-xs text-text-subtle">
                  {Object.entries(overview.subscriptions.byStatus)
                    .map(([status, count]) => `${count} ${status}`)
                    .join(' · ') || 'No subscriptions yet'}
                </p>
              </Card>
              <Card>
                <p className="text-sm text-text-muted">Platform events</p>
                <p className="mt-1 text-3xl font-semibold tabular-nums">
                  {overview.recentEvents.length}
                </p>
                <p className="mt-1 text-xs text-text-subtle">Most recent audit entries</p>
              </Card>
            </div>
            <Card
              header={
                <h2 className="text-base font-semibold text-text">Recent platform activity</h2>
              }
            >
              {overview.recentEvents.length === 0 ? (
                <p className="text-sm text-text-muted">No platform events recorded yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {overview.recentEvents.map((event) => (
                    <li
                      key={event.id}
                      className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                    >
                      <span className="font-medium text-text">{event.action}</span>
                      <span className="text-xs text-text-muted">
                        {event.organizationName ?? 'Platform'} · {event.actorType} ·{' '}
                        {formatDateTime(event.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        ) : null
      ) : null}

      {tab === 'organizations' ? (
        <Card
          header={
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="flex-1 text-sm">
                <span className="mb-1 block font-medium text-text">Search organizations</span>
                <input
                  className={inputClass}
                  value={orgQuery}
                  onChange={(event) => {
                    setOrgQuery(event.target.value);
                    setOrgPage(1);
                  }}
                  placeholder="Name or slug"
                />
              </label>
              <label className="text-sm sm:w-44">
                <span className="mb-1 block font-medium text-text">Status</span>
                <select
                  className={selectClass}
                  value={orgStatus}
                  onChange={(event) => {
                    setOrgStatus(event.target.value);
                    setOrgPage(1);
                  }}
                >
                  <option value="">All</option>
                  <option value="pending">Pending</option>
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                  <option value="archived">Archived</option>
                </select>
              </label>
            </div>
          }
        >
          {loading && !orgs ? (
            <TableSkeleton />
          ) : !orgs || orgs.items.length === 0 ? (
            <EmptyState
              title="No organizations found"
              description="No organizations match this search. Organizations appear when a user creates a workspace."
            />
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase tracking-wide text-text-subtle">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Organization</th>
                      <th className="py-2 pr-4 font-medium">Owner</th>
                      <th className="py-2 pr-4 font-medium">Members</th>
                      <th className="py-2 pr-4 font-medium">Created</th>
                      <th className="py-2 pr-4 font-medium">Status</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {orgs.items.map((org) => (
                      <tr key={org.id}>
                        <td className="py-3 pr-4">
                          <Link
                            href={`/platform/organizations/${org.id}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {org.name}
                          </Link>
                          <p className="text-xs text-text-muted">{org.slug}</p>
                        </td>
                        <td className="py-3 pr-4">{org.ownerEmail ?? '—'}</td>
                        <td className="py-3 pr-4 tabular-nums">{org.memberCount}</td>
                        <td className="py-3 pr-4 text-text-muted">
                          {formatDateTime(org.createdAt)}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              org.status === 'active'
                                ? 'success'
                                : org.status === 'suspended'
                                  ? 'danger'
                                  : 'warning'
                            }
                          >
                            {org.status}
                          </Badge>
                        </td>
                        <td className="py-3 text-right">
                          {canManage && org.status !== 'archived' ? (
                            <Button
                              size="sm"
                              variant={org.status === 'suspended' ? 'secondary' : 'danger'}
                              onClick={() =>
                                setStatusTarget({
                                  org,
                                  next: org.status === 'suspended' ? 'active' : 'suspended',
                                })
                              }
                            >
                              {org.status === 'suspended' ? 'Activate' : 'Suspend'}
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={orgs.page}
                pageSize={orgs.pageSize}
                total={orgs.total}
                onPage={setOrgPage}
              />
            </div>
          )}
        </Card>
      ) : null}

      {tab === 'users' ? (
        <Card
          header={
            <label className="block max-w-sm text-sm">
              <span className="mb-1 block font-medium text-text">Search users</span>
              <input
                className={inputClass}
                value={userQuery}
                onChange={(event) => {
                  setUserQuery(event.target.value);
                  setUserPage(1);
                }}
                placeholder="Email or name"
              />
            </label>
          }
        >
          {loading && !users ? (
            <TableSkeleton />
          ) : !users || users.items.length === 0 ? (
            <EmptyState
              title="No users found"
              description="Registered users appear here. No demo accounts exist."
            />
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase tracking-wide text-text-subtle">
                    <tr>
                      <th className="py-2 pr-4 font-medium">User</th>
                      <th className="py-2 pr-4 font-medium">Status</th>
                      <th className="py-2 pr-4 font-medium">Last sign-in</th>
                      <th className="py-2 pr-4 font-medium">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {users.items.map((user) => (
                      <tr key={user.id}>
                        <td className="py-3 pr-4">
                          <p className="font-medium text-text">
                            {[user.firstName, user.lastName].filter(Boolean).join(' ') || '—'}
                          </p>
                          <p className="text-xs text-text-muted">{user.email}</p>
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              user.status === 'active'
                                ? 'success'
                                : user.status === 'suspended'
                                  ? 'danger'
                                  : 'warning'
                            }
                          >
                            {user.status}
                          </Badge>
                        </td>
                        <td className="py-3 pr-4 text-text-muted">
                          {formatDateTime(user.lastLoginAt)}
                        </td>
                        <td className="py-3 pr-4 text-text-muted">
                          {formatDateTime(user.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={users.page}
                pageSize={users.pageSize}
                total={users.total}
                onPage={setUserPage}
              />
            </div>
          )}
        </Card>
      ) : null}

      {tab === 'audit' ? (
        <Card
          header={
            <label className="block max-w-sm text-sm">
              <span className="mb-1 block font-medium text-text">Filter by action</span>
              <input
                className={inputClass}
                value={auditAction}
                onChange={(event) => {
                  setAuditAction(event.target.value);
                  setAuditPage(1);
                }}
                placeholder="e.g. platform.organization.suspended"
              />
            </label>
          }
        >
          {loading && !audit ? (
            <TableSkeleton />
          ) : !audit || audit.items.length === 0 ? (
            <EmptyState
              title="No audit events"
              description="Platform and organization events appear here in append-only order."
            />
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase tracking-wide text-text-subtle">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Action</th>
                      <th className="py-2 pr-4 font-medium">Organization</th>
                      <th className="py-2 pr-4 font-medium">Actor</th>
                      <th className="py-2 pr-4 font-medium">When</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {audit.items.map((event) => (
                      <tr key={event.id}>
                        <td className="py-3 pr-4">
                          <p className="font-medium text-text">{event.action}</p>
                          <p className="text-xs text-text-muted">{event.resourceType}</p>
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs text-text-muted">
                          {event.organizationId ?? 'Platform'}
                        </td>
                        <td className="py-3 pr-4">{event.actorUserId ?? event.actorType}</td>
                        <td className="py-3 pr-4 text-text-muted">
                          {formatDateTime(event.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={audit.page}
                pageSize={audit.pageSize}
                total={audit.total}
                onPage={setAuditPage}
              />
            </div>
          )}
        </Card>
      ) : null}

      <ConfirmDialog
        open={Boolean(statusTarget)}
        title={
          statusTarget?.next === 'suspended' ? 'Suspend organization' : 'Activate organization'
        }
        message={
          statusTarget
            ? statusTarget.next === 'suspended'
              ? `Suspend ${statusTarget.org.name}? Members of this organization will be blocked from using it until it is reactivated.`
              : `Activate ${statusTarget.org.name}? Members will regain access immediately.`
            : ''
        }
        confirmLabel={
          statusTarget?.next === 'suspended' ? 'Suspend organization' : 'Activate organization'
        }
        busy={statusBusy}
        onConfirm={() => void confirmStatusChange()}
        onCancel={() => setStatusTarget(null)}
      />
    </div>
  );
}
