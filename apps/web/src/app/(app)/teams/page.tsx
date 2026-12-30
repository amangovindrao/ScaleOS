'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import type { DepartmentView, MemberView, Paginated, TeamView } from '@/lib/types';
import { useSession } from '@/components/SessionProvider';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  Modal,
  PageHeader,
  Skeleton,
  fullName,
  selectClass,
  textareaClass,
} from '@/components/ui';

interface TeamMemberRow {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
}

export default function TeamsPage() {
  const { can } = useSession();
  const canCreate = can('platform.teams.create');
  const canUpdate = can('platform.teams.update');
  const canDelete = can('platform.teams.delete');

  const [teams, setTeams] = useState<TeamView[] | null>(null);
  const [departments, setDepartments] = useState<DepartmentView[]>([]);
  const [members, setMembers] = useState<MemberView[]>([]);
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<TeamView | null>(null);
  const [form, setForm] = useState({
    name: '',
    description: '',
    objectives: '',
    departmentId: '',
    leadUserId: '',
    status: 'active',
    visibility: 'organization',
  });
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [archiving, setArchiving] = useState<TeamView | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  const [membersOpen, setMembersOpen] = useState(false);
  const [membersTarget, setMembersTarget] = useState<TeamView | null>(null);
  const [teamMemberIds, setTeamMemberIds] = useState<Set<string>>(new Set());
  const [membersBusy, setMembersBusy] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query = departmentFilter ? `?departmentId=${encodeURIComponent(departmentFilter)}` : '';
      const response = await api<{ items: TeamView[] }>(`/teams${query}`);
      setTeams(response.items);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [departmentFilter]);

  useEffect(() => {
    const handle = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(handle);
  }, [load]);

  useEffect(() => {
    if (!can('platform.departments.read')) return;
    api<{ items: DepartmentView[] }>('/departments')
      .then((response) => setDepartments(response.items.filter((dept) => dept.status === 'active')))
      .catch(() => setDepartments([]));
  }, [can]);

  useEffect(() => {
    if (!can('platform.members.read')) return;
    api<Paginated<MemberView>>('/organizations/current/members?pageSize=100&status=active')
      .then((response) => setMembers(response.items))
      .catch(() => setMembers([]));
  }, [can]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      description: '',
      objectives: '',
      departmentId: departmentFilter,
      leadUserId: '',
      status: 'active',
      visibility: 'organization',
    });
    setSaveError(null);
    setEditorOpen(true);
  };

  const openEdit = (team: TeamView) => {
    setEditing(team);
    setForm({
      name: team.name,
      description: team.description ?? '',
      objectives: team.objectives ?? '',
      departmentId: team.departmentId ?? '',
      leadUserId: team.leadUserId ?? '',
      status: team.status,
      visibility: team.visibility,
    });
    setSaveError(null);
    setEditorOpen(true);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaveError(null);
    setSaveBusy(true);
    try {
      const body = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        objectives: form.objectives.trim() || null,
        departmentId: form.departmentId || null,
        leadUserId: form.leadUserId || null,
        status: form.status as 'active' | 'inactive' | 'archived',
        visibility: form.visibility as 'organization' | 'department' | 'private',
      };
      if (editing) {
        await api(`/teams/${editing.id}`, { method: 'PATCH', body });
        setNotice(`Updated ${body.name}.`);
      } else {
        await api('/teams', { method: 'POST', body });
        setNotice(`Created ${body.name}.`);
      }
      setEditorOpen(false);
      await load();
    } catch (err) {
      setSaveError(describeError(err));
    } finally {
      setSaveBusy(false);
    }
  };

  const confirmArchive = async () => {
    if (!archiving) return;
    setArchiveBusy(true);
    try {
      await api(`/teams/${archiving.id}`, { method: 'DELETE' });
      setNotice(`Archived ${archiving.name}.`);
      setArchiving(null);
      await load();
    } catch (err) {
      setError(describeError(err));
      setArchiving(null);
    } finally {
      setArchiveBusy(false);
    }
  };

  const openMembers = async (team: TeamView) => {
    setMembersTarget(team);
    setMembersError(null);
    setTeamMemberIds(new Set());
    setMembersOpen(true);
    try {
      const response = await api<{ team: TeamView; members: TeamMemberRow[] }>(`/teams/${team.id}`);
      setTeamMemberIds(new Set(response.members.map((member) => member.userId)));
    } catch (err) {
      setMembersError(describeError(err));
    }
  };

  const saveMembers = async () => {
    if (!membersTarget) return;
    setMembersBusy(true);
    setMembersError(null);
    try {
      await api(`/teams/${membersTarget.id}/members`, {
        method: 'PUT',
        body: { userIds: [...teamMemberIds] },
      });
      setNotice(`Updated members for ${membersTarget.name}.`);
      setMembersOpen(false);
      await load();
    } catch (err) {
      setMembersError(describeError(err));
    } finally {
      setMembersBusy(false);
    }
  };

  const toggleMember = (userId: string) => {
    setTeamMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teams"
        description="Group people into teams inside departments. A member can belong to more than one team without duplicating their profile."
        actions={canCreate ? <Button onClick={openCreate}>Create team</Button> : undefined}
      />
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

      <div className="max-w-xs">
        <Field label="Filter by department">
          <select
            className={selectClass}
            value={departmentFilter}
            onChange={(event) => {
              setDepartmentFilter(event.target.value);
            }}
          >
            <option value="">All departments</option>
            {departments.map((dept) => (
              <option key={dept.id} value={dept.id}>
                {dept.name}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {loading && !teams ? (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : !teams || teams.length === 0 ? (
        <EmptyState
          title="No teams yet"
          description="Create a team inside a department, assign a lead and add members."
          action={canCreate ? <Button onClick={openCreate}>Create team</Button> : undefined}
        />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-border text-xs uppercase tracking-wide text-text-subtle">
                <tr>
                  <th className="py-2 pr-4 font-medium">Team</th>
                  <th className="py-2 pr-4 font-medium">Department</th>
                  <th className="py-2 pr-4 font-medium">Lead</th>
                  <th className="py-2 pr-4 font-medium">Members</th>
                  <th className="py-2 pr-4 font-medium">Visibility</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {teams.map((team) => (
                  <tr key={team.id}>
                    <td className="py-3 pr-4">
                      <p className="font-medium text-text">{team.name}</p>
                      {team.objectives ? (
                        <p className="line-clamp-1 text-xs text-text-muted">{team.objectives}</p>
                      ) : null}
                    </td>
                    <td className="py-3 pr-4">{team.departmentName ?? '—'}</td>
                    <td className="py-3 pr-4">{team.leadName ?? '—'}</td>
                    <td className="py-3 pr-4 tabular-nums">{team.memberCount}</td>
                    <td className="py-3 pr-4 capitalize">{team.visibility}</td>
                    <td className="py-3 pr-4">
                      <Badge variant={team.status === 'active' ? 'success' : 'neutral'}>
                        {team.status}
                      </Badge>
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-2">
                        {canUpdate ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void openMembers(team)}
                              className="h-9 rounded-md border border-border-strong px-3 text-sm hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring"
                            >
                              Members
                            </button>
                            <button
                              type="button"
                              onClick={() => openEdit(team)}
                              className="h-9 rounded-md border border-border-strong px-3 text-sm hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring"
                            >
                              Edit
                            </button>
                          </>
                        ) : null}
                        {canDelete ? (
                          <button
                            type="button"
                            onClick={() => setArchiving(team)}
                            className="h-9 rounded-md px-3 text-sm text-danger hover:bg-danger-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
                          >
                            Archive
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={editorOpen}
        title={editing ? `Edit ${editing.name}` : 'Create team'}
        onClose={() => setEditorOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="team-form" loading={saveBusy}>
              {editing ? 'Save changes' : 'Create team'}
            </Button>
          </>
        }
      >
        <form
          id="team-form"
          onSubmit={(event) => {
            void save(event);
          }}
          className="space-y-4"
        >
          {saveError ? <Alert variant="danger">{saveError}</Alert> : null}
          <Field label="Name">
            <input
              required
              minLength={2}
              maxLength={160}
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              placeholder="Performance Creatives"
              className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Department">
              <select
                className={selectClass}
                value={form.departmentId}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, departmentId: event.target.value }))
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
            <Field label="Team lead">
              <select
                className={selectClass}
                value={form.leadUserId}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, leadUserId: event.target.value }))
                }
              >
                <option value="">No lead</option>
                {members.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {fullName(member.firstName, member.lastName, member.email)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Status">
              <select
                className={selectClass}
                value={form.status}
                onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value }))}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="archived">Archived</option>
              </select>
            </Field>
            <Field label="Visibility">
              <select
                className={selectClass}
                value={form.visibility}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, visibility: event.target.value }))
                }
              >
                <option value="organization">Whole organization</option>
                <option value="department">Department only</option>
                <option value="private">Team only</option>
              </select>
            </Field>
          </div>
          <Field label="Description (optional)">
            <textarea
              className={textareaClass}
              maxLength={2000}
              value={form.description}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, description: event.target.value }))
              }
            />
          </Field>
          <Field label="Objectives (optional)">
            <textarea
              className={textareaClass}
              maxLength={4000}
              value={form.objectives}
              onChange={(event) => setForm((prev) => ({ ...prev, objectives: event.target.value }))}
              placeholder="Ship 20 ad creatives per month with a 48-hour turnaround."
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={membersOpen}
        title={membersTarget ? `Members of ${membersTarget.name}` : 'Team members'}
        onClose={() => setMembersOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMembersOpen(false)}>
              Cancel
            </Button>
            <Button loading={membersBusy} onClick={() => void saveMembers()}>
              Save members
            </Button>
          </>
        }
      >
        {membersError ? <Alert variant="danger">{membersError}</Alert> : null}
        {members.length === 0 ? (
          <p className="text-sm text-text-muted">
            No active organization members are available to assign. Invite members first.
          </p>
        ) : (
          <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border border-border p-2">
            {members.map((member) => (
              <label
                key={member.userId}
                className="flex min-h-10 cursor-pointer items-center gap-3 rounded px-2 text-sm hover:bg-surface-subtle"
              >
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={teamMemberIds.has(member.userId)}
                  onChange={() => toggleMember(member.userId)}
                />
                <span className="flex-1">
                  {fullName(member.firstName, member.lastName, member.email)}
                  <span className="block text-xs text-text-muted">{member.email}</span>
                </span>
              </label>
            ))}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(archiving)}
        title="Archive team"
        message={
          archiving
            ? `Archive ${archiving.name}? Team memberships for this team will be removed.`
            : ''
        }
        confirmLabel="Archive team"
        busy={archiveBusy}
        onConfirm={() => void confirmArchive()}
        onCancel={() => setArchiving(null)}
      />
    </div>
  );
}
