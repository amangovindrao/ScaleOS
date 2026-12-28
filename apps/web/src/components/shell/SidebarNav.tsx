'use client';

import Link from 'next/link';
import { cn } from '@scaleon/ui';
import { isActivePath, type NavGroup, type NavItem } from '@/lib/navigation';
import { Icon } from '../icons';

function NavLink({
  item,
  pathname,
  onNavigate,
}: {
  item: NavItem;
  pathname: string;
  onNavigate?: () => void;
}) {
  const active = isActivePath(pathname, item.href);
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group relative flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-semibold transition-colors lg:min-h-10',
        active
          ? 'bg-primary-soft text-primary'
          : 'text-text-muted hover:bg-surface-subtle hover:text-text',
      )}
    >
      {active ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-2 left-0 w-1 rounded-full bg-primary"
        />
      ) : null}
      <Icon name={item.icon} className="h-5 w-5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.soon ? (
        <span className="rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-text-muted group-hover:bg-surface">
          Soon
        </span>
      ) : null}
    </Link>
  );
}

export function SidebarNav({
  groups,
  pathname,
  onNavigate,
  label = 'Main',
}: {
  groups: NavGroup[];
  pathname: string;
  onNavigate?: () => void;
  label?: string;
}) {
  return (
    <nav aria-label={label} className="space-y-5">
      {groups.map((group) => (
        <div key={group.id}>
          {group.label ? (
            <p
              id={`nav-group-${group.id}`}
              className="px-3 pb-1.5 text-xs font-semibold uppercase tracking-wider text-text-subtle"
            >
              {group.label}
            </p>
          ) : null}
          <ul
            className="space-y-0.5"
            aria-labelledby={group.label ? `nav-group-${group.id}` : undefined}
          >
            {group.items.map((item) => (
              <li key={item.id}>
                <NavLink item={item} pathname={pathname} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AccountLinks({
  links,
  pathname,
  onNavigate,
}: {
  links: NavItem[];
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <ul className="space-y-0.5">
      {links.map((item) => (
        <li key={item.id}>
          <NavLink item={item} pathname={pathname} onNavigate={onNavigate} />
        </li>
      ))}
    </ul>
  );
}
