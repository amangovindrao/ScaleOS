'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button, cn } from '@scaleos/ui';
import { api, setCsrfToken, setSessionHandlers } from '@/lib/api';
import { OwnerBrad } from './OwnerBrad';
import { useAction } from '@/lib/hooks';
import type { Session } from '@/lib/types';
import { Dialog, LoadError, Loading } from './ui';

const NAV = [
  { href: '/analytics', label: 'Analytics' },
  { href: '/accounts', label: 'Accounts' },
  { href: '/features', label: 'Features' },
  { href: '/plans', label: 'Plans' },
  { href: '/workspaces', label: 'Workspaces' },
  { href: '/audit', label: 'Audit log' },
  { href: '/security', label: 'Security keys' },
];

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs SessionProvider');
  return session;
}

function ReverifyDialog({ onDone }: { onDone: (ok: boolean) => void }) {
  const { busy, error, run } = useAction();
  const [keyCode, setKeyCode] = useState('');
  async function confirm() {
    const ok = await run(async () => {
      await api('/auth/reverify/key', {
        method: 'POST',
        body: { keyCode },
      });
    });
    if (ok) onDone(true);
  }
  return (
    <Dialog
      title="Confirm with your security key"
      confirmLabel="Confirm"
      busy={busy}
      error={error}
      onConfirm={() => void confirm()}
      onClose={() => onDone(false)}
    >
      <p className="text-text-muted">
        This change needs a fresh check. Enter one of your security keys to continue.
      </p>
      <label className="mt-3 block text-sm">
        <span className="mb-1 block font-medium">Security key</span>
        <input
          type="password"
          value={keyCode}
          onChange={(event) => setKeyCode(event.target.value)}
          className="h-10 w-full rounded-md border border-border-strong px-3"
        />
      </label>
    </Dialog>
  );
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<Session | null>(null);
  const [asking, setAsking] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const load = useAction();
  const logout = useAction();
  const { run: runLoad } = load;

  const fetchSession = useCallback(() => {
    void runLoad(async () => {
      const next = await api<Session>('/auth/session');
      setCsrfToken(next.csrfToken);
      setSession(next);
    });
  }, [runLoad]);

  const finish = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setAsking(false);
  }, []);

  useEffect(() => {
    setSessionHandlers({
      reverify: () =>
        new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setAsking(true);
        }),
      expired: () => {
        finish(false);
        setSession(null);
        router.replace('/login');
      },
    });
    fetchSession();
    return () => {
      setSessionHandlers(null);
      resolver.current?.(false);
      resolver.current = null;
    };
  }, [fetchSession, finish, router]);

  async function signOut() {
    const ok = await logout.run(async () => {
      await api('/auth/logout', { method: 'POST' });
    });
    if (ok) {
      setCsrfToken(null);
      router.replace('/login');
    }
  }

  if (!session) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        {load.error ? <LoadError message={load.error} onRetry={fetchSession} /> : <Loading />}
      </main>
    );
  }

  return (
    <SessionContext.Provider value={session}>
      <div className="min-h-screen lg:grid lg:grid-cols-[15rem_1fr]">
        <header className="flex flex-col gap-4 border-b border-border bg-surface p-4 lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between gap-3 lg:block">
            <p className="font-display text-lg font-bold">
              ScaleOs <span className="text-primary">Owner</span>
            </p>
            <p className="truncate text-sm text-text-muted">{session.owner.email}</p>
          </div>
          <nav
            aria-label="Console"
            className="flex flex-wrap gap-1 lg:flex-1 lg:flex-nowrap lg:flex-col"
          >
            {NAV.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'whitespace-nowrap rounded-md px-3 py-2 text-sm font-semibold',
                    active
                      ? 'bg-primary-soft text-primary'
                      : 'text-text-muted hover:bg-surface-subtle hover:text-text',
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div>
            {logout.error ? (
              <p role="alert" className="mb-2 text-sm text-danger">
                {logout.error}
              </p>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              loading={logout.busy}
              onClick={() => void signOut()}
            >
              Sign out
            </Button>
          </div>
        </header>
        <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 px-4 py-6 sm:px-8 sm:py-8">
          {children}
        </main>
      </div>
      {asking ? <ReverifyDialog onDone={finish} /> : null}
      <OwnerBrad />
    </SessionContext.Provider>
  );
}
