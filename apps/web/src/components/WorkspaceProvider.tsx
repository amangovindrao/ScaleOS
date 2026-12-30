'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api } from '@/lib/api';
import { panelModeFromOrganization, type PanelMode } from '@/lib/panel';
import type { OrganizationDetail } from '@/lib/types';
import { useSession } from './SessionProvider';

export interface WorkspaceValue {
  status: 'loading' | 'ready' | 'error';
  organization: OrganizationDetail | null;
  mode: PanelMode;
  /** Same decision the API enforces. Unknown until loaded: everything is shown. */
  hasFeature: (key: string) => boolean;
  currency: string;
  locale: string | undefined;
  error: unknown;
  reload: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceValue | null>(null);

/** Loads the active organization once per switch and derives the panel (freelancer or agency). */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const organizationId = me?.activeOrganizationId ?? null;
  const [organization, setOrganization] = useState<OrganizationDetail | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [enabledFeatures, setEnabledFeatures] = useState<Set<string> | null>(null);

  const reload = useCallback(async () => {
    if (!organizationId) return;
    setError(null);
    try {
      const [response, entitlements] = await Promise.all([
        api<{ organization: OrganizationDetail }>('/organizations/current'),
        api<{ entitlements: Array<{ key: string; enabled: boolean }> }>(
          '/organizations/current/entitlements',
        ).catch(() => null),
      ]);
      setOrganization(response.organization);
      setEnabledFeatures(
        entitlements
          ? new Set(
              entitlements.entitlements.filter((item) => item.enabled).map((item) => item.key),
            )
          : null,
      );
      setLoadedFor(organizationId);
    } catch (err) {
      setError(err);
      setLoadedFor(organizationId);
    }
  }, [organizationId]);

  useEffect(() => {
    const handle = setTimeout(() => {
      void reload();
    }, 0);
    return () => clearTimeout(handle);
  }, [reload]);

  const value = useMemo<WorkspaceValue>(() => {
    const current = loadedFor === organizationId ? organization : null;
    const status: WorkspaceValue['status'] =
      loadedFor !== organizationId ? 'loading' : error ? 'error' : current ? 'ready' : 'loading';
    return {
      status,
      organization: current,
      mode: panelModeFromOrganization(current),
      hasFeature: (key: string) => (enabledFeatures ? enabledFeatures.has(key) : true),
      currency: current?.settings.currency || 'INR',
      locale: me?.user.locale || undefined,
      error,
      reload,
    };
  }, [organization, loadedFor, organizationId, error, me?.user.locale, reload, enabledFeatures]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return context;
}
