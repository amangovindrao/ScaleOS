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
import { api, isSessionInvalidError, setCsrfToken } from '@/lib/api';
import type { MeResponse } from '@/lib/types';

interface SessionContextValue {
  me: MeResponse | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<MeResponse | null>;
  switchOrganization: (organizationId: string) => Promise<void>;
  signOut: () => Promise<void>;
  can: (permission: string) => boolean;
  isPlatformAdmin: boolean;
  platformPermissions: string[];
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<MeResponse | null> => {
    try {
      const next = await api<MeResponse>('/auth/me');
      setCsrfToken(next.csrfToken ?? null);
      setMe(next);
      setError(null);
      return next;
    } catch (err) {
      if (isSessionInvalidError(err)) {
        setCsrfToken(null);
        setMe(null);
        setError(null);
        return null;
      }
      setError(err instanceof Error ? err.message : 'Unable to load your session');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const handle = setTimeout(() => {
      if (window.location.pathname === '/c' || window.location.pathname.startsWith('/c/')) {
        setLoading(false);
        return;
      }
      void refresh();
    }, 0);
    return () => clearTimeout(handle);
  }, [refresh]);

  const switchOrganization = useCallback(
    async (organizationId: string) => {
      await api('/auth/switch-organization', { method: 'POST', body: { organizationId } });
      await refresh();
    },
    [refresh],
  );

  const signOut = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      // Even if the session was already revoked, clear the local state.
    }
    setCsrfToken(null);
    setMe(null);
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      me,
      loading,
      error,
      refresh,
      switchOrganization,
      signOut,
      can: (permission: string) =>
        Boolean(
          me?.permissions.includes(permission) || me?.platformPermissions.includes(permission),
        ),
      isPlatformAdmin: Boolean(me?.isPlatformAdmin),
      platformPermissions: me?.platformPermissions ?? [],
    }),
    [me, loading, error, refresh, switchOrganization, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside SessionProvider');
  return context;
}
