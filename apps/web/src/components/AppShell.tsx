'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { fetchAll, optional } from '@/lib/flow';
import type { Client, InvoiceRow, ProjectRow, ProposalRow } from '@/lib/flow-types';
import {
  buildAccountLinks,
  buildNav,
  buildNewActions,
  buildSearchPages,
  type NavContext,
} from '@/lib/navigation';
import { homePathForMode } from '@/lib/panel';
import { recordSearchItems, type SearchItem } from '@/lib/search';
import { useResource } from '@/lib/use-resource';
import { useAccess } from './flow/access';
import { BradLauncher } from './brad/BradLauncher';
import { Icon } from './icons';
import { useSession } from './SessionProvider';
import { WorkspaceProvider, useWorkspace } from './WorkspaceProvider';
import { Brand } from './shell/Brand';
import { MobileDrawer } from './shell/MobileDrawer';
import { NewMenu } from './shell/NewMenu';
import { SearchDialog } from './shell/SearchDialog';
import { AccountLinks, SidebarNav } from './shell/SidebarNav';
import { UserCard } from './shell/UserCard';
import { WorkspaceCard } from './shell/WorkspaceCard';
import { ErrorState, Skeleton } from './ui';

function FullScreenLoading({ label }: { label: string }) {
  return (
    <div
      className="flex min-h-screen items-center justify-center bg-background text-sm text-text-muted"
      role="status"
    >
      {label}
    </div>
  );
}

/** Session gate: signed-out users go to login, users without a workspace go to onboarding. */
export function AppShell({ children }: { children: ReactNode }) {
  const { me, loading } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const needsLogin = !loading && !me;
  const needsWorkspace = !loading && Boolean(me) && !me?.activeOrganizationId;
  const internOnly =
    Boolean(me?.roleKeys.includes('intern')) &&
    !me?.roleKeys.includes('org_owner') &&
    !me?.roleKeys.includes('agency_admin');

  useEffect(() => {
    if (needsLogin) router.replace(`/login?next=${encodeURIComponent(pathname || '/')}`);
    else if (needsWorkspace) router.replace('/welcome');
    else if (internOnly) router.replace('/intern/home');
  }, [needsLogin, needsWorkspace, internOnly, pathname, router]);

  if (loading) return <FullScreenLoading label="Loading your workspace…" />;
  if (!me) return null;
  if (needsWorkspace) return <FullScreenLoading label="Setting up…" />;
  if (internOnly) return <FullScreenLoading label="Opening intern panel…" />;

  return (
    <WorkspaceProvider>
      <PanelShell>{children}</PanelShell>
    </WorkspaceProvider>
  );
}

/** Pages and actions come from the menu; records are fetched each time search opens. */
function useSearchSources(ctx: NavContext, open: boolean) {
  const workspace = useWorkspace();
  const { sees } = useAccess();
  const records = useResource(open ? 'search' : null, async (signal) => {
    const recent = { signal, maxPages: 1 };
    const [clients, proposals, projects, invoices] = await Promise.all([
      optional(sees('clients'), () => fetchAll<Client>('/clients', {}, { signal })),
      optional(sees('proposals'), () => fetchAll<ProposalRow>('/proposals', {}, recent)),
      optional(sees('projects'), () => fetchAll<ProjectRow>('/projects', {}, recent)),
      optional(sees('invoices'), () => fetchAll<InvoiceRow>('/finance/invoices', {}, recent)),
    ]);
    return recordSearchItems({
      clients: clients ?? [],
      proposals: proposals ?? [],
      projects: projects ?? [],
      invoices: invoices ?? [],
    });
  });
  const items = useMemo(() => {
    const pages: SearchItem[] = buildSearchPages(workspace.mode, ctx).map((item) => ({
      id: `page-${item.id}`,
      label: item.label,
      group: 'Pages',
      href: item.href,
      keywords: item.keywords,
    }));
    const create: SearchItem[] = buildNewActions(workspace.mode, ctx).map((action) => ({
      id: `new-${action.id}`,
      label: `New ${action.label.toLowerCase()}`,
      group: 'Create',
      href: action.href,
      hint: action.description,
      keywords: [action.label],
    }));
    return [...pages, ...(records.data ?? []), ...create];
  }, [workspace.mode, ctx, records.data]);
  const status = records.error
    ? 'We couldn’t load your records. Pages are still searchable.'
    : records.loading
      ? 'Loading your records…'
      : null;
  return { items, status };
}

function PanelShell({ children }: { children: ReactNode }) {
  const { can, isPlatformAdmin } = useSession();
  const workspace = useWorkspace();
  const pathname = usePathname();
  const [drawerFor, setDrawerFor] = useState<string | null>(null);
  const drawerOpen = drawerFor === pathname;
  const [searchOpen, setSearchOpen] = useState(false);

  const ctx = useMemo<NavContext>(
    () => ({ can, isPlatformAdmin, hasFeature: workspace.hasFeature }),
    [can, isPlatformAdmin, workspace.hasFeature],
  );
  const groups = useMemo(() => buildNav(workspace.mode, ctx), [workspace.mode, ctx]);
  const accountLinks = useMemo(() => buildAccountLinks(workspace.mode, ctx), [workspace.mode, ctx]);
  const actions = useMemo(() => buildNewActions(workspace.mode, ctx), [workspace.mode, ctx]);
  const searchSources = useSearchSources(ctx, searchOpen);
  const ready = workspace.status === 'ready';
  const home = homePathForMode(workspace.mode);

  useEffect(() => {
    if (!ready) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.closest('input, textarea, select, [contenteditable="true"]');
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      } else if (
        event.key === '/' &&
        !typing &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ready]);

  const closeDrawer = () => setDrawerFor(null);
  const orgName = workspace.organization?.name ?? '';

  const navBody = (onNavigate?: () => void) =>
    ready ? (
      <>
        <div className="px-3">
          <WorkspaceCard name={orgName} mode={workspace.mode} />
        </div>
        <div className="flex-1 px-3 py-5">
          <SidebarNav groups={groups} pathname={pathname} onNavigate={onNavigate} />
        </div>
        <div className="space-y-3 border-t border-border p-3">
          <AccountLinks links={accountLinks} pathname={pathname} onNavigate={onNavigate} />
          <UserCard />
        </div>
      </>
    ) : (
      <div className="space-y-3 px-4 py-2" aria-hidden="true">
        <Skeleton className="h-14 w-full" />
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-9 w-full" />
        ))}
      </div>
    );

  return (
    <div className="min-h-screen bg-background text-text">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 font-semibold text-primary-text focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to main content
      </a>

      <aside
        className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col overflow-y-auto border-r border-border bg-surface shadow-e1 lg:flex"
        aria-label="Sidebar"
      >
        <div className="flex h-16 shrink-0 items-center px-5">
          <Brand href={home} />
        </div>
        {navBody()}
      </aside>

      <MobileDrawer id="mobile-menu" open={drawerOpen} onClose={closeDrawer}>
        {navBody(closeDrawer)}
      </MobileDrawer>

      <div className="flex min-h-screen min-w-0 flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-border bg-background/90 px-3 backdrop-blur sm:gap-3 sm:px-6">
          <button
            type="button"
            aria-label="Open menu"
            aria-expanded={drawerOpen}
            aria-controls="mobile-menu"
            onClick={() => setDrawerFor(pathname)}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-text hover:bg-surface-subtle lg:hidden"
          >
            <Icon name="menu" className="h-6 w-6" />
          </button>
          <div className="lg:hidden">
            <Brand href={home} />
          </div>
          <div className="min-w-0 flex-1">
            {ready ? (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-keyshortcuts="Control+K"
                className="hidden h-10 w-full max-w-md items-center gap-3 rounded-md border border-border-strong/60 bg-surface px-3 text-left text-sm text-text-muted shadow-button-quiet hover:border-border-strong sm:flex"
              >
                <Icon name="search" className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">Search clients and pages</span>
                <kbd className="rounded border border-border bg-surface-subtle px-1.5 py-0.5 font-sans text-[11px] font-semibold text-text-muted">
                  Ctrl K
                </kbd>
              </button>
            ) : null}
          </div>
          {ready ? (
            <>
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Search"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-text hover:bg-surface-subtle sm:hidden"
              >
                <Icon name="search" className="h-5 w-5" />
              </button>
              <NewMenu actions={actions} />
            </>
          ) : null}
        </header>

        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:px-8 lg:py-8"
        >
          {workspace.status === 'error' ? (
            <ErrorState
              headingLevel={1}
              title="We couldn’t open your workspace"
              error={workspace.error}
              onRetry={() => void workspace.reload()}
            />
          ) : ready ? (
            children
          ) : (
            <div className="space-y-6" role="status" aria-label="Loading">
              <Skeleton className="h-10 w-64" />
              <Skeleton className="h-56 w-full" />
              <div className="grid gap-4 sm:grid-cols-3">
                <Skeleton className="h-28" />
                <Skeleton className="h-28" />
                <Skeleton className="h-28" />
              </div>
            </div>
          )}
        </main>
      </div>

      {ready ? (
        <SearchDialog
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          items={searchSources.items}
          status={searchSources.status}
        />
      ) : null}
      {ready ? <BradLauncher /> : null}
    </div>
  );
}
