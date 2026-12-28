'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { describeError } from '@/lib/api';
import { PANEL_LABELS, type PanelMode } from '@/lib/panel';
import { selectClass } from '../ui';
import { useSession } from '../SessionProvider';

/** Workspace name and panel type, with a switcher when the user belongs to several workspaces. */
export function WorkspaceCard({ name, mode }: { name: string; mode: PanelMode }) {
  const { me, switchOrganization } = useSession();
  const router = useRouter();
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const organizations = me?.organizations ?? [];

  const onSwitch = async (organizationId: string) => {
    if (!organizationId || organizationId === me?.activeOrganizationId) return;
    setSwitching(true);
    setError(null);
    try {
      await switchOrganization(organizationId);
      router.refresh();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5">
      {organizations.length > 1 ? (
        <label className="block">
          <span className="sr-only">Switch workspace</span>
          <select
            value={me?.activeOrganizationId ?? ''}
            disabled={switching}
            onChange={(event) => void onSwitch(event.target.value)}
            className={`${selectClass} font-semibold`}
          >
            {organizations.map((org) => (
              <option key={org.organizationId} value={org.organizationId}>
                {org.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="truncate text-sm font-semibold text-text" title={name}>
          {name}
        </p>
      )}
      <p className="mt-1 text-xs text-text-muted">{PANEL_LABELS[mode]} workspace</p>
      {error ? (
        <p role="alert" className="mt-1 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
