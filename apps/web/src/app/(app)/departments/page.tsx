'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import type { DepartmentView, MemberView, Paginated } from '@/lib/types';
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

interface DepartmentMember {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  role: string;
}

export default function DepartmentsPage() {
  const { can } = useSession();
  const canCreate = can('platform.departments.create');
  const canUpdate = can('platform.departments.update');
  const canDelete = can('platform.departments.delete');

  const [departments, setDepartments] = useState<DepartmentView[] | null>(null);
  const [members, setMembers] = useState<MemberView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<DepartmentView | null>(null);
  const [form, setForm] = useState({
    name: '',
    code: '',
    description: '',
    parentDepartmentId: '',
    managerUserId: '',
    status: 'active',
  });
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [archiving, setArchiving] = useState<DepartmentView | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  const [membersOpen, setMembersOpen] = useState(false);
  const [membersTarget, setMembersTarget] = useState<DepartmentView | null>(null);
  const [departmentMembers, setDepartmentMembers] = useState<DepartmentMember[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<Set<string>>(new Set());
  const [membersBusy, setMembersBusy] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api<{ items: DepartmentView[] }>('/departments');
      setDepartments(response.items);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const handle = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(handle);
  }, [load]);

  useEffect(() => {
    if (!can('platform.members.read')) return;
    api<Paginated<MemberView>>('/organizations/current/members?pageSize=100&status=active')
      .then((response) => setMembers(response.items))
      .catch(() => setMembers([]));
  }, [can]);

  const activeDepartments = useMemo(
    () => (departments ?? []).filter((dept) => dept.status === 'active'),
    [departments],
  );

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      code: '',
      description: '',
      parentDepartmentId: '',
      managerUserId: '',
      status: 'active',
    });
    setSaveError(null);
    setEditorOpen(true);
  };

  const openEdit = (department: DepartmentView) => {
    setEditing(department);
    setForm({
      name: department.name,
      code: department.code,
      description: department.description ?? '',
      parentDepartmentId: department.parentDepartmentId ?? '',
      managerUserId: department.managerUserId ?? '',
      status: department.status,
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
        code: form.code.trim() || null,
        description: form.description.trim() || null,
        parentDepartmentId: form.parentDepartmentId || null,
        managerUserId: form.managerUserId || null,
        status: form.status as 'active' | 'inactive',
      };
      if (editing) {
        await api(`/departments/${editing.id}`, { method: 'PATCH', body });
        setNotice(`Updated ${body.name}.`);
      } else {
        await api('/departments', { method: 'POST', body });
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
      await api(`/departments/${archiving.id}`, { method: 'DELETE' });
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

  const openMembers = async (department: DepartmentView) => {
    setMembersTarget(department);
    setMembersError(null);
    setDepartmentMembers([]);
    setSelectedMembers(new Set());
    setMembersOpen(true);
    try {
      const response = await api<{ department: DepartmentView; members: DepartmentMember[] }>(
        `/departments/${department.id}`,
      );
      setDepartmentMembers(response.members);
      setSelectedMembers(new Set(response.members.map((member) => member.userId)));
    } catch (err) {
      setMembersError(describeError(err));
    }
  };

  const saveMembers = async () => {
    if (!membersTarget) return;
    setMembersBusy(true);
    setMembersError(null);
    try {
      const response = await api<{ members: DepartmentMember[] }>(
        `/departments/${membersTarget.id}/members`,
        {
          method: 'PUT',
          body: { userIds: [...selectedMembers] },
        },
      );
      setDepartmentMembers(response.members);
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
    setSelectedMembers((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Departments"
        description="Organize work into departments such as Design, Content, Sales or Finance. Departments start empty until you create them."
        actions={canCreate ? <Button onClick={openCreate}>Create department</Button> : undefined}
      />
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !departments ? (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : !departments || departments.length === 0 ? (
        <EmptyState
          title="No departments yet"
          description="Create your first department to group teams and people. Examples: Graphic Design, Video Editing, Sales, Finance."
          action={canCreate ? <Button onClick={openCreate}>Create department</Button> : undefined}
        />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-border text-xs uppercase tracking-wide text-text-subtle">
                <tr>
                  <th className="py-2 pr-4 font-medium">Department</th>
                  <th className="py-2 pr-4 font-medium">Code</th>
                  <th className="py-2 pr-4 font-medium">Manager</th>
                  <th className="py-2 pr-4 font-medium">Members</th>
                  <th className="py-2 pr-4 font-medium">Teams</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {departments.map((department) => (
                  <tr key={department.id}>
                    <td className="py-3 pr-4">
                      <p className="font-medium text-text">{department.name}</p>
                      {department.description ? (
                        <p className="line-clamp-1 text-xs text-text-muted">
                          {department.description}
                        </p>
                      ) : null}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-text-muted">
                      {department.code}
                    </td>
                    <td className="py-3 pr-4">{department.managerName ?? '—'}</td>
                    <td className="py-3 pr-4 tabular-nums">{department.memberCount}</td>
                    <td className="py-3 pr-4 tabular-nums">{department.teamCount}</td>
                    <td className="py-3 pr-4">
                      <Badge variant={department.status === 'active' ? 'success' : 'neutral'}>
                        {department.status}
                      </Badge>
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-2">
                        {canUpdate ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void openMembers(department)}
                              className="h-9 rounded-md border border-border-strong px-3 text-sm hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring"
                            >
                              Members
                            </button>
                            <button
                              type="button"
                              onClick={() => openEdit(department)}
                              className="h-9 rounded-md border border-border-strong px-3 text-sm hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring"
                            >
                              Edit
                            </button>
                          </>
                        ) : null}
                        {canDelete ? (
                          <button
                            type="button"
                            onClick={() => setArchiving(department)}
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
        title={editing ? `Edit ${editing.name}` : 'Create department'}
        onClose={() => setEditorOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="department-form" loading={saveBusy}>
              {editing ? 'Save changes' : 'Create department'}
            </Button>
          </>
        }
      >
        <form
          id="department-form"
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
              placeholder="Video Editing"
              className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Code (optional)" hint="Auto-generated from the name if left blank.">
              <input
                maxLength={40}
                value={form.code}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, code: event.target.value.toUpperCase() }))
                }
                placeholder="VIDEO"
                className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
              />
            </Field>
            <Field label="Status">
              <select
                className={selectClass}
                value={form.status}
                onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value }))}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </Field>
          </div>
          <Field label="Parent department (optional)">
            <select
              className={selectClass}
              value={form.parentDepartmentId}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, parentDepartmentId: event.target.value }))
              }
            >
              <option value="">No parent</option>
              {activeDepartments
                .filter((dept) => dept.id !== editing?.id)
                .map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Department manager (optional)">
            <select
              className={selectClass}
              value={form.managerUserId}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, managerUserId: event.target.value }))
              }
            >
              <option value="">No manager</option>
              {members.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {fullName(member.firstName, member.lastName, member.email)}
                </option>
              ))}
            </select>
          </Field>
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
        </form>
      </Modal>

      <Modal
        open={membersOpen}
        title={membersTarget ? `Members of ${membersTarget.name}` : 'Department members'}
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
            {members.map((member) => {
              const checked = selectedMembers.has(member.userId);
              const alreadyIn = departmentMembers.some((item) => item.userId === member.userId);
              return (
                <label
                  key={member.userId}
                  className="flex min-h-10 cursor-pointer items-center gap-3 rounded px-2 text-sm hover:bg-surface-subtle"
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={checked || alreadyIn}
                    disabled={alreadyIn}
                    onChange={() => toggleMember(member.userId)}
                  />
                  <span className="flex-1">
                    {fullName(member.firstName, member.lastName, member.email)}
                    <span className="block text-xs text-text-muted">{member.email}</span>
                  </span>
                  {alreadyIn ? <Badge variant="info">In department</Badge> : null}
                </label>
              );
            })}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(archiving)}
        title="Archive department"
        message={
          archiving
            ? `Archive ${archiving.name}? Departments with active child departments or teams must be cleared first.`
            : ''
        }
        confirmLabel="Archive department"
        busy={archiveBusy}
        onConfirm={() => void confirmArchive()}
        onCancel={() => setArchiving(null)}
      />
    </div>
  );
}
