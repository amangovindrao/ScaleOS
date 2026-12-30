'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import type { PermissionView, RoleView } from '@/lib/types';
import { useSession } from '@/components/SessionProvider';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  Modal,
  PageHeader,
  TableSkeleton,
  textareaClass,
} from '@/components/ui';

export default function RolesPage() {
  const { can } = useSession();
  const canManage = can('platform.roles.manage');
  const [roles, setRoles] = useState<RoleView[] | null>(null);
  const [permissions, setPermissions] = useState<PermissionView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleView | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<RoleView | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rolesResponse, permissionsResponse] = await Promise.all([
        api<{ items: RoleView[] }>('/roles'),
        api<{ items: PermissionView[] }>('/roles/permissions'),
      ]);
      setRoles(rolesResponse.items);
      setPermissions(permissionsResponse.items);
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

  const grouped = useMemo(() => {
    const term = search.trim().toLowerCase();
    const groups = new Map<string, PermissionView[]>();
    for (const permission of permissions) {
      if (
        term &&
        !`${permission.key} ${permission.resource} ${permission.action}`
          .toLowerCase()
          .includes(term)
      )
        continue;
      const list = groups.get(permission.resource) ?? [];
      list.push(permission);
      groups.set(permission.resource, list);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [permissions, search]);

  const openCreate = () => {
    setEditingRole(null);
    setName('');
    setDescription('');
    setSelected(new Set());
    setSearch('');
    setSaveError(null);
    setEditorOpen(true);
  };

  const openEdit = (role: RoleView) => {
    setEditingRole(role);
    setName(role.name);
    setDescription(role.description ?? '');
    setSelected(new Set(role.permissionKeys));
    setSearch('');
    setSaveError(null);
    setEditorOpen(true);
  };

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaveError(null);
    setSaveBusy(true);
    try {
      const body = {
        name: name.trim(),
        description: description.trim() || null,
        permissionKeys: [...selected],
      };
      if (editingRole) {
        await api(`/roles/${editingRole.id}`, { method: 'PATCH', body });
        setNotice(`Updated ${body.name}.`);
      } else {
        await api('/roles', { method: 'POST', body });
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

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await api(`/roles/${deleting.id}`, { method: 'DELETE' });
      setNotice(`Deleted ${deleting.name}.`);
      setDeleting(null);
      await load();
    } catch (err) {
      setError(describeError(err));
      setDeleting(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles & permissions"
        description="Roles bundle permissions. Every API request checks permissions on the server, independent of what the interface shows."
        actions={canManage ? <Button onClick={openCreate}>Create role</Button> : undefined}
      />
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && !roles ? (
        <TableSkeleton rows={6} />
      ) : !roles || roles.length === 0 ? (
        <EmptyState
          title="No roles found"
          description="Roles are created with the organization. Reload or contact an organization owner."
        />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-border text-xs uppercase tracking-wide text-text-subtle">
                <tr>
                  <th className="py-2 pr-4 font-medium">Role</th>
                  <th className="py-2 pr-4 font-medium">Key</th>
                  <th className="py-2 pr-4 font-medium">Permissions</th>
                  <th className="py-2 pr-4 font-medium">Members</th>
                  <th className="py-2 pr-4 font-medium">Type</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {roles.map((role) => {
                  const protectedRole = role.isSystem || role.key === 'org_owner';
                  return (
                    <tr key={role.id}>
                      <td className="py-3 pr-4">
                        <p className="font-medium text-text">{role.name}</p>
                        {role.description ? (
                          <p className="text-xs text-text-muted">{role.description}</p>
                        ) : null}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs text-text-muted">{role.key}</td>
                      <td className="py-3 pr-4 tabular-nums">
                        {role.permissionKeys.includes('*') ? 'All' : role.permissionKeys.length}
                      </td>
                      <td className="py-3 pr-4 tabular-nums">{role.memberCount}</td>
                      <td className="py-3 pr-4">
                        {role.isSystem ? (
                          <Badge variant="info">System</Badge>
                        ) : (
                          <Badge>Custom</Badge>
                        )}
                      </td>
                      <td className="py-3 text-right">
                        {canManage && !protectedRole ? (
                          <div className="inline-flex gap-2">
                            <button
                              type="button"
                              onClick={() => openEdit(role)}
                              className="h-9 rounded-md border border-border-strong px-3 text-sm hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={role.memberCount > 0}
                              title={
                                role.memberCount > 0
                                  ? 'Remove this role from members before deleting it'
                                  : undefined
                              }
                              onClick={() => setDeleting(role)}
                              className="h-9 rounded-md px-3 text-sm text-danger hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-focus-ring"
                            >
                              Delete
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-text-subtle">
                            {protectedRole ? 'Protected' : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={editorOpen}
        title={editingRole ? `Edit ${editingRole.name}` : 'Create role'}
        onClose={() => setEditorOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="role-form" loading={saveBusy}>
              {editingRole ? 'Save role' : 'Create role'}
            </Button>
          </>
        }
      >
        <form
          id="role-form"
          onSubmit={(event) => {
            void save(event);
          }}
          className="space-y-4"
        >
          {saveError ? <Alert variant="danger">{saveError}</Alert> : null}
          <Field label="Role name">
            <input
              required
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
          </Field>
          <Field label="Description">
            <textarea
              className={textareaClass}
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <Field
            label="Permissions"
            hint={`${selected.size} selected. You can only grant permissions you already hold.`}
          >
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter permissions"
              className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text placeholder:text-text-subtle focus-visible:outline-2 focus-visible:outline-focus-ring"
            />
          </Field>
          <div className="max-h-72 space-y-4 overflow-y-auto rounded-md border border-border p-3">
            {grouped.length === 0 ? (
              <p className="text-sm text-text-muted">No permissions match this filter.</p>
            ) : null}
            {grouped.map(([resource, list]) => (
              <fieldset key={resource}>
                <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-subtle">
                  {resource}
                </legend>
                <div className="grid gap-1 sm:grid-cols-2">
                  {list.map((permission) => (
                    <label
                      key={permission.key}
                      className="flex min-h-9 cursor-pointer items-start gap-2 rounded px-2 py-1 text-sm hover:bg-surface-subtle"
                    >
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4"
                        checked={selected.has(permission.key)}
                        onChange={() => toggle(permission.key)}
                      />
                      <span>
                        <span className="block text-text">
                          {permission.action.replace(/_/g, ' ')}
                        </span>
                        <span className="block font-mono text-[11px] text-text-subtle">
                          {permission.key}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete role"
        message={deleting ? `Delete the role "${deleting.name}"? This cannot be undone.` : ''}
        confirmLabel="Delete role"
        busy={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
