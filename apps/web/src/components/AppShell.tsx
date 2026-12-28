'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ThemeToggle } from '@scaleon/ui';
import { cn } from '@scaleon/ui';
import { useSession } from './SessionProvider';

interface NavItem {
  href: string;
  label: string;
  permission?: string;
  platformOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/members', label: 'Members', permission: 'platform.members.read' },
  { href: '/roles', label: 'Roles & permissions', permission: 'platform.roles.read' },
  { href: '/departments', label: 'Departments', permission: 'platform.departments.read' },
  { href: '/teams', label: 'Teams', permission: 'platform.teams.read' },
  { href: '/settings', label: 'Settings', permission: 'platform.organization.read' },
  { href: '/profile', label: 'My profile' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { me, loading, can, isPlatformAdmin, switchOrganization, signOut } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [openForPath, setOpenForPath] = useState<string | null>(null);
  const menuOpen = openForPath === pathname;
  const setMenuOpen = (open: boolean) => setOpenForPath(open ? pathname : null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !me) router.replace(`/login?next=${encodeURIComponent(pathname || '/dashboard')}`);
  }, [loading, me, pathname, router]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-sm text-text-muted" role="status">
        Loading your workspace…
      </div>
    );
  }

  if (!me) return null;

  const activeOrg = me.organizations.find((org) => org.organizationId === me.activeOrganizationId) ?? null;
  const displayName = `${me.user.firstName} ${me.user.lastName}`.trim() || me.user.email;
  const items = NAV_ITEMS.filter((item) => !item.permission || can(item.permission));

  const onSwitch = async (organizationId: string) => {
    if (!organizationId || organizationId === me.activeOrganizationId) return;
    setSwitching(true);
    setSwitchError(null);
    try {
      await switchOrganization(organizationId);
      router.refresh();
    } catch (error) {
      setSwitchError(error instanceof Error ? error.message : 'Could not switch organization');
    } finally {
      setSwitching(false);
    }
  };

  const onSignOut = async () => {
    await signOut();
    router.replace('/login');
  };

  return (
    <div className="flex min-h-screen bg-background text-text">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-border bg-surface transition-transform duration-200',
          menuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
        )}
        aria-label="Primary navigation"
      >
        <div className="flex h-16 items-center gap-2 border-b border-border px-5">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-sm font-semibold text-primary-text">S</span>
          <span className="text-base font-semibold tracking-tight">ScaleOn OS</span>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {items.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex h-10 items-center rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring',
                  active ? 'bg-primary-soft text-primary' : 'text-text-muted hover:bg-surface-subtle hover:text-text',
                )}
                aria-current={active ? 'page' : undefined}
              >
                {item.label}
              </Link>
            );
          })}
          {isPlatformAdmin ? (
            <div className="pt-3">
              <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-text-subtle">Platform</p>
              <Link
                href="/platform"
                className={cn(
                  'flex h-10 items-center rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring',
                  pathname.startsWith('/platform') ? 'bg-primary-soft text-primary' : 'text-text-muted hover:bg-surface-subtle hover:text-text',
                )}
                aria-current={pathname.startsWith('/platform') ? 'page' : undefined}
              >
                Platform administration
              </Link>
            </div>
          ) : null}
        </nav>
        <div className="border-t border-border p-3">
          <p className="truncate px-2 text-sm font-medium text-text">{displayName}</p>
          <p className="truncate px-2 text-xs text-text-muted">{me.user.email}</p>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="mt-2 h-9 w-full rounded-md border border-border-strong px-3 text-sm text-text hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            Sign out
          </button>
        </div>
      </aside>

      {menuOpen ? (
        <button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 z-30 bg-overlay lg:hidden"
          onClick={() => setMenuOpen(false)}
        />
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            aria-label="Open navigation"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-border-strong text-text hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-focus-ring lg:hidden"
          >
            ☰
          </button>
          <div className="min-w-0 flex-1">
            {me.organizations.length > 1 ? (
              <select
                aria-label="Switch organization"
                value={me.activeOrganizationId ?? ''}
                disabled={switching}
                onChange={(event) => void onSwitch(event.target.value)}
                className="h-10 max-w-64 truncate rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-60"
              >
                {!me.activeOrganizationId ? <option value="">No organization selected</option> : null}
                {me.organizations.map((org) => (
                  <option key={org.organizationId} value={org.organizationId}>
                    {org.name}
                  </option>
                ))}
              </select>
            ) : activeOrg ? (
              <p className="truncate text-sm font-medium text-text">{activeOrg.name}</p>
            ) : (
              <p className="truncate text-sm text-text-muted">No organization yet</p>
            )}
            {switchError ? <p className="mt-1 text-xs text-danger">{switchError}</p> : null}
          </div>
          <ThemeToggle />
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
