import type { IconName } from '@/components/icons';
import { AREAS, LINK_READ_PERMISSIONS } from './flow';
import type { PanelMode } from './panel';

export interface NavItem {
  id: string;
  href: string;
  label: string;
  icon: IconName;
  /** Hidden unless the user has this permission. */
  permission?: string;
  /** Hidden unless the user has at least one of these permissions. */
  anyPermission?: string[];
  /** Hidden when this feature is off for the workspace (the API blocks it too). */
  feature?: string;
  platformOnly?: boolean;
  /** Extra words that help global search find this page. */
  keywords?: string[];
  /** Other paths that belong to this menu item and keep it highlighted. */
  also?: string[];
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

const CLIENTS: NavItem = {
  id: 'clients',
  href: '/clients',
  label: 'Clients',
  icon: 'clients',
  ...AREAS.clients,
  keywords: ['customers', 'companies'],
};
const LEADS: NavItem = {
  id: 'leads',
  href: '/leads',
  label: 'Leads',
  icon: 'leads',
  ...AREAS.leads,
  keywords: ['prospects', 'enquiries', 'pipeline'],
};
const PROPOSALS: NavItem = {
  id: 'proposals',
  href: '/proposals',
  label: 'Proposals',
  icon: 'proposals',
  ...AREAS.proposals,
  keywords: ['quotes', 'estimates'],
};
const CONTRACTS: NavItem = {
  id: 'contracts',
  href: '/contracts',
  label: 'Contracts',
  icon: 'contracts',
  ...AREAS.contracts,
  keywords: ['agreements'],
};
const SERVICES: NavItem = {
  id: 'services',
  href: '/services',
  label: 'Services',
  icon: 'services',
  ...AREAS.services,
  keywords: ['catalogue', 'catalog', 'prices', 'rates'],
};
const PROJECTS: NavItem = {
  id: 'projects',
  href: '/projects',
  label: 'Projects',
  icon: 'projects',
  ...AREAS.projects,
  keywords: ['work', 'tasks', 'change requests'],
};
const TIME: NavItem = {
  id: 'time',
  href: '/time',
  label: 'Time',
  icon: 'time',
  ...AREAS.time,
  keywords: ['hours', 'timer', 'timesheet'],
};
const MONEY: NavItem = {
  id: 'money',
  href: '/money',
  label: 'Money',
  icon: 'money',
  ...AREAS.invoices,
  keywords: ['invoices', 'payments', 'billing'],
};
const CLIENT_HUB: NavItem = {
  id: 'client-hub',
  href: '/client-hub',
  label: 'Client Hub',
  icon: 'hub',
  anyPermission: LINK_READ_PERMISSIONS,
  feature: 'portal.client_hub',
  keywords: ['portal', 'share', 'links'],
};

/** Related pages that share one entry in the freelancer menu. The first allowed page leads. */
const SECTIONS: Record<string, NavItem[]> = {
  clients: [CLIENTS, LEADS],
  proposals: [PROPOSALS, CONTRACTS, SERVICES],
};

const MONEY_SECTION: NavItem[] = [
  { ...MONEY, label: 'Invoices' },
  {
    ...MONEY,
    id: 'money-reminders',
    href: '/money/reminders',
    label: 'Reminders',
    keywords: ['follow up', 'chase'],
  },
  {
    ...MONEY,
    id: 'money-tax',
    href: '/money/tax-rules',
    label: 'Tax rules',
    ...AREAS.tax,
    keywords: ['gst', 'tds'],
  },
  {
    ...MONEY,
    id: 'money-settings',
    href: '/money/settings',
    label: 'Billing settings',
    keywords: ['gst', 'gateway', 'razorpay', 'stripe', 'reminders'],
  },
];

const FREELANCER_NAV: NavItem[][] = [
  [
    {
      id: 'today',
      href: '/today',
      label: 'Today',
      icon: 'today',
      keywords: ['home', 'dashboard', 'money path'],
    },
  ],
  SECTIONS.clients!,
  SECTIONS.proposals!,
  [PROJECTS],
  [TIME],
  [MONEY],
  [
    {
      id: 'emails',
      href: '/emails',
      label: 'Emails',
      icon: 'mail',
      keywords: ['inbox', 'gmail', 'outlook', 'hostinger', 'godaddy'],
    },
  ],
  [CLIENT_HUB],
  [
    {
      id: 'interns',
      href: '/interns',
      label: 'Interns',
      icon: 'members',
      permission: 'platform.members.read',
      keywords: ['internship', 'batch', 'program'],
    },
  ],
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
  { id: 'sales', label: 'Sales', items: [LEADS, CLIENTS, PROPOSALS, CONTRACTS, SERVICES] },
  {
    id: 'work',
    label: 'Work',
    items: [
      PROJECTS,
      TIME,
      MONEY,
      {
        id: 'emails',
        href: '/emails',
        label: 'Emails',
        icon: 'mail',
        keywords: ['inbox', 'gmail', 'outlook', 'hostinger', 'godaddy'],
      },
      CLIENT_HUB,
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
        id: 'interns',
        href: '/interns',
        label: 'Interns',
        icon: 'members',
        permission: 'platform.members.read',
        keywords: ['internship', 'batch', 'program'],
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

function allowed(item: NavItem, ctx: NavContext): boolean {
  if (item.platformOnly && !ctx.isPlatformAdmin) return false;
  if (item.permission && !ctx.can(item.permission)) return false;
  if (item.anyPermission && !item.anyPermission.some((key) => ctx.can(key))) return false;
  if (item.feature && ctx.hasFeature && !ctx.hasFeature(item.feature)) return false;
  return true;
}

/** Menu for a panel, filtered by permissions and features. Empty groups are dropped. */
export function buildNav(mode: PanelMode, ctx: NavContext): NavGroup[] {
  if (mode === 'freelancer') {
    const items = FREELANCER_NAV.flatMap((section) => {
      const [lead, ...rest] = section.filter((item) => allowed(item, ctx));
      if (!lead) return [];
      return [rest.length > 0 ? { ...lead, also: rest.map((item) => item.href) } : lead];
    });
    return [{ id: 'main', label: null, items }];
  }
  return AGENCY_NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => allowed(item, ctx)),
  })).filter((group) => group.items.length > 0);
}

/** Links between related pages, shown above a list. Empty when there is nothing to switch to. */
export function buildSectionNav(
  section: 'clients' | 'proposals' | 'money',
  mode: PanelMode,
  ctx: NavContext,
): NavItem[] {
  // The agency menu already lists these pages one by one.
  if (section !== 'money' && mode === 'agency') return [];
  const source = section === 'money' ? MONEY_SECTION : (SECTIONS[section] ?? []);
  const items = source.filter((item) => allowed(item, ctx));
  return items.length > 1 ? items : [];
}

/** Every page the user can open, for global search. */
export function buildSearchPages(mode: PanelMode, ctx: NavContext): NavItem[] {
  const pages = buildNav(mode, ctx).flatMap((group) => group.items);
  const extra = [...Object.values(SECTIONS).flat(), ...MONEY_SECTION.slice(1)].filter(
    (item) => allowed(item, ctx) && !pages.some((page) => page.id === item.id),
  );
  return [...pages, ...extra, ...buildAccountLinks(mode, ctx)];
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
  href: string;
  permission?: string;
  feature?: string;
}

const NEW_CLIENT: NewAction = {
  id: 'client',
  label: 'Client',
  description: 'Add someone you work for',
  icon: 'clients',
  href: '/clients/new',
  permission: 'crm.companies.create',
  feature: 'crm.basic',
};

const NEW_WORK: NewAction[] = [
  {
    id: 'proposal',
    label: 'Proposal',
    description: 'Send a price for new work',
    icon: 'proposals',
    href: '/proposals/new',
    permission: 'crm.quotations.create',
    feature: 'sales.proposals_contracts',
  },
  {
    id: 'project',
    label: 'Project',
    description: 'Start tracking work',
    icon: 'projects',
    href: '/projects/new',
    permission: 'delivery.projects.create',
    feature: 'delivery.projects',
  },
  {
    id: 'invoice',
    label: 'Invoice',
    description: 'Ask a client to pay',
    icon: 'money',
    href: '/money/new',
    permission: 'finance.invoices.create',
    feature: 'finance.invoicing',
  },
  {
    id: 'time',
    label: 'Time entry',
    description: 'Log hours you worked',
    icon: 'time',
    href: '/time/new',
    permission: 'delivery.time.create',
    feature: 'delivery.projects',
  },
  {
    id: 'lead',
    label: 'Lead',
    description: 'Note a new enquiry',
    icon: 'leads',
    href: '/leads/new',
    permission: 'crm.leads.create',
    feature: 'crm.basic',
  },
];

const FREELANCER_NEW: NewAction[] = [NEW_CLIENT, ...NEW_WORK];

const AGENCY_NEW: NewAction[] = [
  { ...NEW_CLIENT, description: 'Add a company you work for' },
  ...NEW_WORK,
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

/** Items for the global "New" button. */
export function buildNewActions(mode: PanelMode, ctx: NavContext): NewAction[] {
  const source = mode === 'freelancer' ? FREELANCER_NEW : AGENCY_NEW;
  return source.filter((action) => {
    if (action.permission && !ctx.can(action.permission)) return false;
    if (action.feature && ctx.hasFeature && !ctx.hasFeature(action.feature)) return false;
    return true;
  });
}
