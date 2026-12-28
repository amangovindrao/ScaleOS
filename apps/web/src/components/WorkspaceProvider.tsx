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
import { panelModeFromBusinessType, type PanelMode } from '@/lib/panel';
import type { OrganizationDetail } from '@/lib/types';
import { useSession } from './SessionProvider';

export interface WorkspaceValue {
  status: 'loading' | 'ready' | 'error';
  organization: OrganizationDetail | null;
  mode: PanelMode;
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

  const reload = useCallback(async () => {
    if (!organizationId) return;
    setError(null);
    try {
      const response = await api<{ organization: OrganizationDetail }>('/organizations/current');
      setOrganization(response.organization);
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
      mode: panelModeFromBusinessType(current?.profile.businessType),
      currency: current?.settings.currency || 'INR',
      locale: me?.user.locale || undefined,
      error,
      reload,
    };
  }, [organization, loadedFor, organizationId, error, me?.user.locale, reload]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return context;
}
