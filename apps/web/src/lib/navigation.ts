import type { IconName } from '@/components/icons';
import type { PanelMode } from './panel';

export interface NavItem {
  id: string;
  href: string;
  label: string;
  icon: IconName;
  /** Hidden unless the user has this permission. */
  permission?: string;
  /** Screen not built yet: shown with a "Soon" tag in the freelancer menu, never in the agency menu. */
  soon?: boolean;
  platformOnly?: boolean;
  /** Hidden when this feature is off for the workspace (the API blocks it too). */
  feature?: string;
  /** Extra words that help global search find this page. */
  keywords?: string[];
}

export interface NavGroup {
  id: string;
  /** Null for the ungrouped top section. */
  label: string | null;
  items: NavItem[];
}

export interface NavContext {
  can: (permission: string) => boolean;
  isPlatformAdmin: boolean;
  hasFeature?: (key: string) => boolean;
}

const FREELANCER_NAV: NavGroup[] = [
  {
    id: 'main',
    label: null,
    items: [
      {
        id: 'today',
        href: '/today',
        label: 'Today',
        icon: 'today',
        keywords: ['home', 'dashboard', 'money path'],
      },
      {
        id: 'clients',
        href: '/clients',
        label: 'Clients',
        icon: 'clients',
        permission: 'crm.companies.read',
        feature: 'crm.basic',
        keywords: ['customers', 'companies'],
      },
      {
        id: 'proposals',
        href: '/proposals',
        label: 'Proposals',
        icon: 'proposals',
        permission: 'crm.quotations.read',
        feature: 'sales.proposals_contracts',
        soon: true,
        keywords: ['quotes', 'estimates'],
      },
      {
        id: 'projects',
        href: '/projects',
        label: 'Projects',
        icon: 'projects',
        permission: 'delivery.projects.read',
        feature: 'delivery.projects',
        soon: true,
        keywords: ['work', 'tasks'],
      },
      {
        id: 'time',
        href: '/time',
        label: 'Time',
        icon: 'time',
        permission: 'delivery.time.read',
        feature: 'delivery.projects',
        soon: true,
        keywords: ['hours', 'timer', 'timesheet'],
      },
      {
        id: 'money',
        href: '/money',
        label: 'Money',
        icon: 'money',
        permission: 'finance.invoices.read',
        feature: 'finance.invoicing',
        soon: true,
        keywords: ['invoices', 'payments', 'billing'],
      },
      {
        id: 'client-hub',
        href: '/client-hub',
        label: 'Client Hub',
        icon: 'hub',
        permission: 'portal.accounts.read',
        feature: 'portal.client_hub',
        soon: true,
        keywords: ['portal', 'share'],
      },
    ],
  },
];

const AGENCY_NAV: NavGroup[] = [
  {
    id: 'main',
    label: null,
    items: [
      {
        id: 'home',
        href: '/dashboard',
        label: 'Home',
        icon: 'home',
        keywords: ['dashboard', 'overview'],
      },
    ],
  },
  {
    id: 'work',
    label: 'Work',
    items: [
      {
        id: 'clients',
        href: '/clients',
        label: 'Clients',
        icon: 'clients',
        permission: 'crm.companies.read',
        feature: 'crm.basic',
        keywords: ['customers', 'companies'],
      },
    ],
  },
  {
    id: 'team',
    label: 'Team',
    items: [
      {
        id: 'members',
        href: '/members',
        label: 'Members',
        icon: 'members',
        permission: 'platform.members.read',
        keywords: ['people', 'invite', 'staff'],
      },
      {
        id: 'departments',
        href: '/departments',
        label: 'Departments',
        icon: 'departments',
        permission: 'platform.departments.read',
        feature: 'governance.departments_teams',
      },
      {
        id: 'teams',
        href: '/teams',
        label: 'Teams',
        icon: 'teams',
        permission: 'platform.teams.read',
        feature: 'governance.departments_teams',
      },
      {
        id: 'roles',
        href: '/roles',
        label: 'Roles & access',
        icon: 'roles',
        permission: 'platform.roles.read',
        keywords: ['permissions'],
      },
    ],
  },
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      {
        id: 'settings',
        href: '/settings',
        label: 'Settings',
        icon: 'settings',
        permission: 'platform.organization.read',
        keywords: ['organization', 'branding', 'security'],
      },
    ],
  },
  {
    id: 'platform',
    label: 'Platform',
    items: [
      {
        id: 'platform',
        href: '/platform',
        label: 'Administration',
        icon: 'platform',
        platformOnly: true,
        keywords: ['admin', 'tenants'],
      },
    ],
  },
];

function allowed(item: NavItem, mode: PanelMode, ctx: NavContext): boolean {
  if (item.platformOnly && !ctx.isPlatformAdmin) return false;
  if (item.permission && !ctx.can(item.permission)) return false;
  if (mode === 'agency' && item.soon) return false;
  if (item.feature && ctx.hasFeature && !ctx.hasFeature(item.feature)) return false;
  return true;
}

/** Menu for a panel, filtered by the user's permissions. Empty groups are dropped. */
export function buildNav(mode: PanelMode, ctx: NavContext): NavGroup[] {
  const source = mode === 'freelancer' ? FREELANCER_NAV : AGENCY_NAV;
  return source
    .map((group) => ({ ...group, items: group.items.filter((item) => allowed(item, mode, ctx)) }))
    .filter((group) => group.items.length > 0);
}

/** Links shown under the menu in the freelancer sidebar (the main menu stays at seven items). */
export function buildAccountLinks(mode: PanelMode, ctx: NavContext): NavItem[] {
  const links: NavItem[] = [];
  if (mode === 'freelancer' && ctx.can('platform.organization.read')) {
    links.push({
      id: 'settings',
      href: '/settings',
      label: 'Settings',
      icon: 'settings',
      keywords: ['business', 'organization'],
    });
  }
  links.push({
    id: 'profile',
    href: '/profile',
    label: 'My profile',
    icon: 'user',
    keywords: ['account', 'password'],
  });
  return links;
}

export function isActivePath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export interface NewAction {
  id: string;
  label: string;
  description: string;
  icon: IconName;
  href?: string;
  permission?: string;
  soon?: boolean;
  feature?: string;
}

const FREELANCER_NEW: NewAction[] = [
  {
    id: 'client',
    label: 'Client',
    description: 'Add someone you work for',
    icon: 'clients',
    href: '/clients/new',
    permission: 'crm.companies.create',
    feature: 'crm.basic',
  },
  {
    id: 'proposal',
    label: 'Proposal',
    description: 'Send a price for new work',
    icon: 'proposals',
    permission: 'crm.quotations.create',
    feature: 'sales.proposals_contracts',
    soon: true,
  },
  {
    id: 'invoice',
    label: 'Invoice',
    description: 'Ask a client to pay',
    icon: 'money',
    permission: 'finance.invoices.create',
    feature: 'finance.invoicing',
    soon: true,
  },
  {
    id: 'time',
    label: 'Time entry',
    description: 'Log hours you worked',
    icon: 'time',
    permission: 'delivery.time.create',
    feature: 'delivery.projects',
    soon: true,
  },
];

const AGENCY_NEW: NewAction[] = [
  {
    id: 'client',
    label: 'Client',
    description: 'Add a company you work for',
    icon: 'clients',
    href: '/clients/new',
    permission: 'crm.companies.create',
    feature: 'crm.basic',
  },
  {
    id: 'invite',
    label: 'Invite a teammate',
    description: 'Send a join link by email',
    icon: 'members',
    href: '/members?tab=invitations',
    permission: 'platform.members.create',
  },
  {
    id: 'department',
    label: 'Department',
    description: 'Group people by function',
    icon: 'departments',
    href: '/departments',
    permission: 'platform.departments.create',
    feature: 'governance.departments_teams',
  },
  {
    id: 'team',
    label: 'Team',
    description: 'Group people who work together',
    icon: 'teams',
    href: '/teams',
    permission: 'platform.teams.create',
    feature: 'governance.departments_teams',
  },
];

/** Items for the global "New" button. The agency list only contains built actions. */
export function buildNewActions(mode: PanelMode, ctx: NavContext): NewAction[] {
  const source = mode === 'freelancer' ? FREELANCER_NEW : AGENCY_NEW;
  return source.filter((action) => {
    if (action.permission && !ctx.can(action.permission)) return false;
    if (mode === 'agency' && action.soon) return false;
    if (action.feature && ctx.hasFeature && !ctx.hasFeature(action.feature)) return false;
    return true;
  });
}
