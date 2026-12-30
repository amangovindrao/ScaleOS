'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card, Input } from '@scaleos/ui';
import { api, buildQuery, describeError } from '@/lib/api';
import type { DepartmentView, InvitationView, MemberView, Paginated, RoleView } from '@/lib/types';
import { useSession } from '@/components/SessionProvider';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  Modal,
  PageHeader,
  Pagination,
  TableSkeleton,
  formatDate,
  formatDateTime,
  fullName,
  selectClass,
} from '@/components/ui';

type Tab = 'members' | 'invitations';

function statusBadge(status: string) {
  if (status === 'active' || status === 'accepted')
    return <Badge variant="success">{status}</Badge>;
  if (status === 'suspended') return <Badge variant="danger">{status}</Badge>;
  if (status === 'invited' || status === 'pending')
    return <Badge variant="warning">{status}</Badge>;
  return <Badge>{status}</Badge>;
}

function MembersView() {
  const searchParams = useSearchParams();
  const { can } = useSession();
  const [tab, setTab] = useState<Tab>(
    searchParams.get('tab') === 'invitations' ? 'invitations' : 'members',
  );

  const [members, setMembers] = useState<Paginated<MemberView> | null>(null);
  const [invitations, setInvitations] = useState<Paginated<InvitationView> | null>(null);
  const [roles, setRoles] = useState<RoleView[]>([]);
  const [departments, setDepartments] = useState<DepartmentView[]>([]);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleId, setInviteRoleId] = useState('');
  const [inviteDepartmentId, setInviteDepartmentId] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteDelivery, setInviteDelivery] = useState<string | null>(null);

  const [editing, setEditing] = useState<MemberView | null>(null);
  const [editForm, setEditForm] = useState({
    roleId: '',
    departmentId: '',
    jobTitle: '',
    status: 'active',
  });
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<MemberView | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const loadMembers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setMembers(
        await api<Paginated<MemberView>>(
          `/organizations/current/members${buildQuery({ q: query.trim(), status: statusFilter, page, pageSize: 20 })}`,
        ),
      );
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [query, statusFilter, page]);

  const loadInvitations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setInvitations(
        await api<Paginated<InvitationView>>(
          `/organizations/current/invitations${buildQuery({ page, pageSize: 20 })}`,
        ),
      );
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    const handle = setTimeout(() => {
      void (tab === 'members' ? loadMembers() : loadInvitations());
    }, 0);
    return () => clearTimeout(handle);
  }, [tab, loadMembers, loadInvitations]);

  useEffect(() => {
    if (!can('platform.roles.read')) return;
    api<{ items: RoleView[] }>('/roles')
      .then((response) => {
        const assignable = response.items.filter((role) => role.isAssignable);
        setRoles(assignable);
        setInviteRoleId(
          (current) =>
            current ||
            assignable.find((role) => role.key === 'employee')?.id ||
            assignable[0]?.id ||
            '',
        );
      })
      .catch(() => setRoles([]));
  }, [can]);

  useEffect(() => {
    if (!can('platform.departments.read')) return;
    api<{ items: DepartmentView[] }>('/departments')
      .then((response) => setDepartments(response.items.filter((dept) => dept.status === 'active')))
      .catch(() => setDepartments([]));
  }, [can]);

  const roleName = useMemo(() => new Map(roles.map((role) => [role.id, role.name])), [roles]);

  const openInvite = () => {
    setInviteEmail('');
    setInviteDepartmentId('');
    setInviteError(null);
    setInviteLink(null);
    setInviteDelivery(null);
    setInviteOpen(true);
  };

  const submitInvite = async (event: FormEvent) => {
    event.preventDefault();
    setInviteError(null);
    setInviteBusy(true);
    try {
      const response = await api<{
        invitation: InvitationView;
        emailDelivery: { status: string; message: string };
        devInvitationUrl?: string;
      }>('/organizations/current/invitations', {
        method: 'POST',
        body: {
          email: inviteEmail.trim(),
          roleId: inviteRoleId,
          departmentId: inviteDepartmentId || null,
        },
      });
      setInviteDelivery(response.emailDelivery.message);
      setInviteLink(response.devInvitationUrl ?? null);
      setNotice(`Invitation created for ${response.invitation.email}.`);
      await loadInvitations();
    } catch (err) {
      setInviteError(describeError(err));
    } finally {
      setInviteBusy(false);
    }
  };

  const openEdit = (member: MemberView) => {
    setEditing(member);
    setEditError(null);
    setEditForm({
      roleId: member.roles[0]?.id ?? '',
      departmentId: member.departments[0]?.id ?? '',
      jobTitle: member.jobTitle ?? '',
      status: member.status === 'suspended' ? 'suspended' : 'active',
    });
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    setEditError(null);
    setEditBusy(true);
    try {
      await api(`/organizations/current/members/${editing.membershipId}`, {
        method: 'PATCH',
        body: {
          status: editForm.status,
          ...(editForm.roleId ? { roleId: editForm.roleId } : {}),
          departmentId: editForm.departmentId || null,
          jobTitle: editForm.jobTitle.trim() || null,
        },
      });
      setNotice(`Updated ${fullName(editing.firstName, editing.lastName, editing.email)}.`);
      setEditing(null);
      await loadMembers();
    } catch (err) {
      setEditError(describeError(err));
    } finally {
      setEditBusy(false);
    }
  };

  const confirmRemove = async () => {
    if (!removing) return;
    setRemoveBusy(true);
    try {
      await api(`/organizations/current/members/${removing.membershipId}`, { method: 'DELETE' });
      setNotice(
        `Removed ${fullName(removing.firstName, removing.lastName, removing.email)} from the organization.`,
      );
      setRemoving(null);
      await loadMembers();
    } catch (err) {
      setError(describeError(err));
      setRemoving(null);
    } finally {
      setRemoveBusy(false);
    }
  };

  const resendInvitation = async (invitation: InvitationView) => {
    setError(null);
    try {
      const response = await api<{
        emailDelivery?: { status: string; message: string };
        devInvitationUrl?: string;
      }>(`/organizations/current/invitations/${invitation.id}/resend`, { method: 'POST' });
      setNotice(
        response.devInvitationUrl
          ? `Invitation renewed. Delivery unavailable — share this link: ${response.devInvitationUrl}`
          : `Invitation resent to ${invitation.email}.`,
      );
      await loadInvitations();
    } catch (err) {
      setError(describeError(err));
    }
  };

  const revokeInvitation = async (invitation: InvitationView) => {
    setError(null);
    try {
      await api(`/organizations/current/invitations/${invitation.id}`, { method: 'DELETE' });
      setNotice(`Revoked the invitation for ${invitation.email}.`);
      await loadInvitations();
    } catch (err) {
      setError(describeError(err));
    }
  };

  const canInvite = can('platform.members.create');
  const canUpdate = can('platform.members.update');
  const canRemove = can('platform.members.delete');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Members"
        description="View organization members, invite new teammates and manage access."
        actions={canInvite ? <Button onClick={openInvite}>Invite member</Button> : undefined}
      />

      <div
        className="flex gap-1 rounded-lg border border-border bg-surface p-1"
        role="tablist"
        aria-label="Members and invitations"
      >
        {(['members', 'invitations'] as Tab[]).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => {
              setTab(value);
              setPage(1);
            }}
            className={`h-9 flex-1 rounded-md px-3 text-sm font-medium capitalize transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
              tab === value
                ? 'bg-primary-soft text-primary'
                : 'text-text-muted hover:bg-surface-subtle'
            }`}
          >
            {value === 'members' ? 'Members' : 'Invitations'}
          </button>
        ))}
      </div>

      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? (
        <ErrorBanner
          message={error}
          onRetry={() => void (tab === 'members' ? loadMembers() : loadInvitations())}
        />
      ) : null}

      {tab === 'members' ? (
        <Card
          header={
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="flex-1 text-sm">
                <span className="mb-1 block font-medium text-text">Search</span>
                <input
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(1);
                  }}
                  placeholder="Name, email or job title"
                  className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text placeholder:text-text-subtle focus-visible:outline-2 focus-visible:outline-focus-ring"
                />
              </label>
              <label className="text-sm sm:w-48">
                <span className="mb-1 block font-medium text-text">Status</span>
                <select
                  className={selectClass}
                  value={statusFilter}
                  onChange={(event) => {
                    setStatusFilter(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">All statuses</option>
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                  <option value="invited">Invited</option>
                </select>
              </label>
            </div>
          }
        >
          {loading && !members ? (
            <TableSkeleton />
          ) : !members || members.items.length === 0 ? (
            <EmptyState
              title={query || statusFilter ? 'No members match these filters' : 'No members yet'}
              description={
                query || statusFilter
                  ? 'Try a different search or status filter.'
                  : 'Invite your team to start collaborating in this organization.'
              }
              action={
                canInvite && !query && !statusFilter ? (
                  <Button onClick={openInvite}>Invite member</Button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase tracking-wide text-text-subtle">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Member</th>
                      <th className="py-2 pr-4 font-medium">Role</th>
                      <th className="py-2 pr-4 font-medium">Department</th>
                      <th className="py-2 pr-4 font-medium">Status</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {members.items.map((member) => (
                      <tr key={member.membershipId}>
                        <td className="py-3 pr-4">
                          <p className="font-medium text-text">
                            {fullName(member.firstName, member.lastName, member.email)}
                          </p>
                          <p className="text-xs text-text-muted">{member.email}</p>
                          {member.jobTitle ? (
                            <p className="text-xs text-text-subtle">{member.jobTitle}</p>
                          ) : null}
                        </td>
                        <td className="py-3 pr-4">
                          {member.roles.length > 0
                            ? member.roles.map((role) => role.name).join(', ')
                            : '—'}
                        </td>
                        <td className="py-3 pr-4">
                          {member.departments.length > 0
                            ? member.departments.map((dept) => dept.name).join(', ')
                            : '—'}
                        </td>
                        <td className="py-3 pr-4">{statusBadge(member.status)}</td>
                        <td className="py-3 text-right">
                          <div className="inline-flex gap-2">
                            {canUpdate ? (
                              <button
                                type="button"
                                onClick={() => openEdit(member)}
                                className="h-9 rounded-md border border-border-strong px-3 text-sm hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring"
                              >
                                Manage
                              </button>
                            ) : null}
                            {canRemove ? (
                              <button
                                type="button"
                                onClick={() => setRemoving(member)}
                                className="h-9 rounded-md px-3 text-sm text-danger hover:bg-danger-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
                              >
                                Remove
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={members.page}
                pageSize={members.pageSize}
                total={members.total}
                onPage={setPage}
              />
            </div>
          )}
        </Card>
      ) : (
        <Card>
          {loading && !invitations ? (
            <TableSkeleton />
          ) : !invitations || invitations.items.length === 0 ? (
            <EmptyState
              title="No invitations yet"
              description="Invite a teammate by email. Invitations expire automatically and can be revoked at any time."
            />
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase tracking-wide text-text-subtle">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Email</th>
                      <th className="py-2 pr-4 font-medium">Role</th>
                      <th className="py-2 pr-4 font-medium">Status</th>
                      <th className="py-2 pr-4 font-medium">Expires</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {invitations.items.map((invitation) => (
                      <tr key={invitation.id}>
                        <td className="py-3 pr-4 font-medium text-text">{invitation.email}</td>
                        <td className="py-3 pr-4">{invitation.roleName ?? '—'}</td>
                        <td className="py-3 pr-4">{statusBadge(invitation.status)}</td>
                        <td className="py-3 pr-4 text-text-muted">
                          {formatDate(invitation.expiresAt)}
                        </td>
                        <td className="py-3 text-right">
                          {invitation.status === 'pending' ? (
                            <div className="inline-flex gap-2">
                              {canInvite ? (
                                <button
                                  type="button"
                                  onClick={() => void resendInvitation(invitation)}
                                  className="h-9 rounded-md border border-border-strong px-3 text-sm hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring"
                                >
                                  Resend
                                </button>
                              ) : null}
                              {canRemove || canInvite ? (
                                <button
                                  type="button"
                                  onClick={() => void revokeInvitation(invitation)}
                                  className="h-9 rounded-md px-3 text-sm text-danger hover:bg-danger-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
                                >
                                  Revoke
                                </button>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-xs text-text-subtle">
                              {invitation.acceptedAt
                                ? `Accepted ${formatDateTime(invitation.acceptedAt)}`
                                : '—'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={invitations.page}
                pageSize={invitations.pageSize}
                total={invitations.total}
                onPage={setPage}
              />
            </div>
          )}
        </Card>
      )}

      <Modal
        open={inviteOpen}
        title="Invite a member"
        onClose={() => setInviteOpen(false)}
        footer={
          inviteLink ? (
            <Button onClick={() => setInviteOpen(false)}>Done</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setInviteOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" form="invite-form" loading={inviteBusy}>
                Send invitation
              </Button>
            </>
          )
        }
      >
        {inviteLink || inviteDelivery ? (
          <div className="space-y-3">
            <Alert variant={inviteLink ? 'warning' : 'success'}>
              {inviteLink
                ? 'The invitation was saved, but email delivery is not configured on this server. Share this single-use link directly:'
                : inviteDelivery}
            </Alert>
            {inviteLink ? (
              <p className="break-all rounded-md border border-border bg-surface-subtle p-3 text-sm text-text">
                {inviteLink}
              </p>
            ) : null}
          </div>
        ) : (
          <form
            id="invite-form"
            onSubmit={(event) => {
              void submitInvite(event);
            }}
            className="space-y-4"
          >
            {inviteError ? <Alert variant="danger">{inviteError}</Alert> : null}
            <Input
              label="Email"
              type="email"
              required
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
              placeholder="teammate@agency.com"
            />
            <Field label="Role">
              <select
                className={selectClass}
                value={inviteRoleId}
                onChange={(event) => setInviteRoleId(event.target.value)}
                required
              >
                {roles.length === 0 ? (
                  <option value="">No assignable roles available</option>
                ) : null}
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Department (optional)">
              <select
                className={selectClass}
                value={inviteDepartmentId}
                onChange={(event) => setInviteDepartmentId(event.target.value)}
              >
                <option value="">No department</option>
                {departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))}
              </select>
            </Field>
            {roleName.size === 0 ? (
              <p className="text-xs text-text-muted">
                Roles could not be loaded. Check your permissions or try again.
              </p>
            ) : null}
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(editing)}
        title="Manage member"
        onClose={() => setEditing(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" form="edit-member-form" loading={editBusy}>
              Save changes
            </Button>
          </>
        }
      >
        {editing ? (
          <form
            id="edit-member-form"
            onSubmit={(event) => {
              void submitEdit(event);
            }}
            className="space-y-4"
          >
            {editError ? <Alert variant="danger">{editError}</Alert> : null}
            <div>
              <p className="font-medium text-text">
                {fullName(editing.firstName, editing.lastName, editing.email)}
              </p>
              <p className="text-sm text-text-muted">{editing.email}</p>
            </div>
            <Field label="Role">
              <select
                className={selectClass}
                value={editForm.roleId}
                onChange={(event) =>
                  setEditForm((prev) => ({ ...prev, roleId: event.target.value }))
                }
              >
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Department">
              <select
                className={selectClass}
                value={editForm.departmentId}
                onChange={(event) =>
                  setEditForm((prev) => ({ ...prev, departmentId: event.target.value }))
                }
              >
                <option value="">No department</option>
                {departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))}
              </select>
            </Field>
            <Input
              label="Job title"
              value={editForm.jobTitle}
              onChange={(event) =>
                setEditForm((prev) => ({ ...prev, jobTitle: event.target.value }))
              }
            />
            <Field label="Membership status">
              <select
                className={selectClass}
                value={editForm.status}
                onChange={(event) =>
                  setEditForm((prev) => ({ ...prev, status: event.target.value }))
                }
              >
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
            </Field>
          </form>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(removing)}
        title="Remove member"
        message={
          removing
            ? `Remove ${fullName(removing.firstName, removing.lastName, removing.email)} from this organization? Their sessions are revoked and their role assignments are removed.`
            : ''
        }
        confirmLabel="Remove member"
        busy={removeBusy}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}

export default function MembersPage() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <MembersView />
    </Suspense>
  );
}
