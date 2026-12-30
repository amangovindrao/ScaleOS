import { test as base, expect, type Page, type Route } from '@playwright/test';
import {
  CLIENTS,
  CONTRACTS,
  INVOICES,
  LEADS,
  LINKS,
  PROJECTS,
  PROPOSALS,
  PUBLIC_VIEW,
  SERVICES,
  SETTINGS,
  TIME_ENTRIES,
  contractDetail,
  dataPage,
  invoiceDetail,
  itemsPage,
  proposalDetail,
} from './mock-data';

/** Permissions an owner gets for the screens in this UI. */
export const OWNER_PERMISSIONS = [
  'platform.organization.read',
  'platform.organization.manage',
  'platform.members.read',
  'platform.members.create',
  'platform.members.update',
  'platform.roles.read',
  'platform.roles.manage',
  'platform.departments.read',
  'platform.departments.create',
  'platform.teams.read',
  'platform.teams.create',
  'platform.audit.read',
  'crm.companies.read',
  'crm.companies.create',
  'crm.companies.update',
  'crm.companies.delete',
  'crm.leads.read',
  'crm.leads.create',
  'crm.leads.update',
  'crm.services.read',
  'crm.services.create',
  'crm.services.update',
  'crm.services.delete',
  'crm.quotations.read',
  'crm.quotations.create',
  'crm.quotations.update',
  'crm.quotations.share',
  'crm.contracts.read',
  'crm.contracts.create',
  'crm.contracts.update',
  'delivery.projects.read',
  'delivery.projects.create',
  'delivery.projects.update',
  'delivery.tasks.read',
  'delivery.tasks.create',
  'delivery.tasks.update',
  'delivery.tasks.assign',
  'delivery.time.read',
  'delivery.time.create',
  'delivery.time.approve',
  'finance.invoices.read',
  'finance.invoices.create',
  'finance.invoices.update',
  'finance.invoices.send',
  'finance.payments.read',
  'finance.payments.create',
  'finance.credit_notes.create',
  'finance.credit_notes.approve',
  'finance.settings.read',
  'finance.settings.manage',
  'finance.gateways.read',
  'finance.gateways.manage',
  'portal.accounts.read',
];

export type Mode = 'freelancer' | 'agency';

export interface Scenario {
  /** null means the user has no workspace yet (onboarding). */
  mode: Mode | null;
  permissions?: string[];
  orgName?: string;
  firstName?: string;
  failOrganizationLoad?: boolean;
  failInvite?: boolean;
  failDashboard?: boolean;
  failClients?: boolean;
  failToday?: boolean;
  emptyRecords?: boolean;
  /** Feature keys the mocked entitlements endpoint reports as off. */
  disabledFeatures?: string[];
}

export interface ApiLog {
  requests: Array<{ method: string; path: string; body: unknown }>;
}

const ORG_ID = '7d1c7e2a-1111-4c1b-9d0a-5f3a2b1c0d01';

function organizationDetail(name: string, businessType: string | null) {
  return {
    id: ORG_ID,
    workspaceType: businessType === 'freelancer' ? 'freelancer' : 'agency',
    name,
    slug: 'asha-studio',
    status: 'active',
    ownerUserId: 'u-1',
    createdAt: '2026-01-02T10:00:00.000Z',
    profile: {
      description: null,
      businessType,
      website: null,
      contactEmail: null,
      contactPhone: null,
      addressLine1: null,
      addressLine2: null,
      city: null,
      state: null,
      postalCode: null,
      country: null,
      logoUrl: null,
      workingDays: null,
    },
    settings: {
      timezone: 'Asia/Kolkata',
      locale: 'en-IN',
      currency: 'INR',
      dateFormat: 'DD/MM/YYYY',
      timeFormat: '12h',
      brandName: null,
      brandPrimaryColor: null,
      brandSecondaryColor: null,
      defaultRoleKey: null,
      workingHours: null,
      notificationDefaults: null,
    },
  };
}

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/** Installs browser-side mocks for every /api/v1 call and returns a log of what the UI sent. */
export async function mockApi(page: Page, scenario: Scenario): Promise<ApiLog> {
  const log: ApiLog = { requests: [] };
  const state = {
    mode: scenario.mode,
    orgName:
      scenario.orgName ?? (scenario.mode === 'agency' ? 'Northstar Agency' : 'Asha Kapoor Design'),
  };
  const permissions = scenario.permissions ?? OWNER_PERMISSIONS;
  const clients = CLIENTS.map((client) => ({ ...client }));

  // The Next.js dev-tools badge sits first in the tab order in `next dev`; production has none.
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = 'nextjs-portal { display: none !important; }';
      document.head.appendChild(style);
    });
  });

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = request.method();
    let body: unknown;
    try {
      body = request.postDataJSON();
    } catch {
      body = request.postData();
    }
    log.requests.push({ method, path, body });

    if (method === 'GET' && path === '/auth/me') {
      const hasOrg = state.mode !== null;
      return json(route, 200, {
        user: {
          id: 'u-1',
          email: 'asha@studio.example',
          status: 'active',
          emailVerifiedAt: null,
          firstName: scenario.firstName ?? 'Asha',
          lastName: 'Kapoor',
          phone: null,
          jobTitle: null,
          locale: 'en-IN',
          timezone: 'Asia/Kolkata',
          avatarUrl: null,
          preferences: {},
        },
        organizations: hasOrg
          ? [
              {
                organizationId: ORG_ID,
                name: state.orgName,
                slug: 'asha-studio',
                status: 'active',
                membershipStatus: 'active',
              },
            ]
          : [],
        activeOrganizationId: hasOrg ? ORG_ID : null,
        roleKeys: hasOrg ? ['org_owner'] : [],
        permissions: hasOrg ? permissions : [],
        platformPermissions: [],
        isPlatformAdmin: false,
        flags: { emailDeliveryConfigured: false },
      });
    }

    if (method === 'GET' && path === '/organizations/current') {
      if (scenario.failOrganizationLoad) {
        return json(route, 503, {
          error: {
            code: 'UNAVAILABLE',
            message: 'The workspace service is not responding.',
            requestId: 'req_e2e_503',
          },
        });
      }
      return json(route, 200, { organization: organizationDetail(state.orgName, state.mode) });
    }

    if (method === 'POST' && path === '/organizations') {
      const input = body as { name: string; workspaceType: Mode };
      state.mode = input.workspaceType;
      state.orgName = input.name;
      return json(route, 201, organizationDetail(input.name, input.workspaceType));
    }

    if (method === 'GET' && path === '/organizations/current/dashboard') {
      if (scenario.failDashboard) {
        return json(route, 500, {
          error: {
            code: 'INTERNAL',
            message: 'Something went wrong on our side.',
            requestId: 'req_e2e_500',
          },
        });
      }
      return json(route, 200, {
        organization: organizationDetail(state.orgName, state.mode),
        counts: { members: 4, departments: 1, teams: 2, pendingInvitations: 1, activeTeams: 2 },
        checklist: [
          { key: 'profile', label: 'Complete your organization profile', done: true },
          { key: 'branding', label: 'Add your logo and brand colors', done: false },
          { key: 'departments', label: 'Create your first department', done: true },
          { key: 'teams', label: 'Create a team inside a department', done: true },
          { key: 'members', label: 'Invite your team', done: true },
          { key: 'roles', label: 'Review roles and permissions', done: false },
        ],
        recentActivity: [
          {
            id: 'e1',
            action: 'member.invited',
            resourceType: 'invitation',
            resourceId: 'i1',
            actorUserId: 'u-1',
            createdAt: new Date(Date.now() - 3_600_000).toISOString(),
          },
          {
            id: 'e2',
            action: 'team.created',
            resourceType: 'team',
            resourceId: 't1',
            actorUserId: 'u-1',
            createdAt: new Date(Date.now() - 86_400_000).toISOString(),
          },
          {
            id: 'e3',
            action: 'organization.created',
            resourceType: 'organization',
            resourceId: ORG_ID,
            actorUserId: 'u-1',
            createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
          },
        ],
        subscription: {
          planKey: 'starter',
          planName: 'Starter',
          status: 'trialing',
          trialEndsAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
          currentPeriodEnd: null,
        },
      });
    }

    if (method === 'GET' && path === '/organizations/current/entitlements') {
      const off = new Set(scenario.disabledFeatures ?? []);
      const keys = [
        'crm.basic',
        'sales.service_catalog',
        'sales.proposals_contracts',
        'delivery.projects',
        'delivery.change_orders',
        'finance.invoicing',
        'finance.gst_tds',
        'portal.client_hub',
        'governance.departments_teams',
      ];
      return json(route, 200, {
        entitlements: keys.map((key) => ({
          key,
          name: key,
          category: 'test',
          enabled: !off.has(key),
          limitValue: null,
          source: 'plan',
        })),
      });
    }

    if (method === 'GET' && path === '/roles') {
      return json(route, 200, {
        items: [
          { id: 'r-owner', key: 'org_owner', name: 'Organization Owner', isAssignable: true },
          { id: 'r-employee', key: 'employee', name: 'Team Member', isAssignable: true },
        ],
      });
    }

    if (method === 'POST' && path === '/organizations/current/invitations') {
      if (scenario.failInvite) {
        return json(route, 422, {
          error: {
            code: 'VALIDATION',
            message: 'This person is already a member.',
            requestId: 'req_e2e_422',
          },
        });
      }
      return json(route, 201, { id: 'inv-1' });
    }

    if (method === 'POST' && path === '/auth/logout') return route.fulfill({ status: 204 });

    const empty = Boolean(scenario.emptyRecords);
    const fail = (message: string) =>
      json(route, 500, { error: { code: 'INTERNAL', message, requestId: 'req_e2e_500' } });

    if (method === 'GET' && path === '/clients') {
      if (scenario.failClients) return fail('We couldn’t load your clients');
      return json(route, 200, itemsPage(empty ? [] : clients, url));
    }
    if (method === 'GET' && path.startsWith('/clients/')) {
      const row = clients.find((item) => item.id === path.slice('/clients/'.length));
      return row
        ? json(route, 200, row)
        : json(route, 404, { error: { code: 'NOT_FOUND', message: 'Not found', requestId: null } });
    }
    if (method === 'POST' && path === '/clients') {
      const input = body as { name: string; contactName?: string; email?: string };
      const created = {
        ...clients[0]!,
        id: 'cedar-new',
        name: input.name,
        contactName: input.contactName ?? '',
        email: input.email ?? '',
      };
      clients.push(created);
      return json(route, 201, created);
    }

    if (method === 'GET' && path === '/crm/leads')
      return json(route, 200, itemsPage(empty ? [] : LEADS, url));
    if (method === 'GET' && path.startsWith('/crm/leads/')) {
      const row = LEADS.find((item) => item.id === path.slice('/crm/leads/'.length));
      return row
        ? json(route, 200, row)
        : json(route, 404, { error: { code: 'NOT_FOUND', message: 'Not found', requestId: null } });
    }
    if (method === 'POST' && path === '/crm/leads') {
      const input = body as { name: string };
      const created = { ...LEADS[0]!, id: 'lead-new', name: input.name };
      return json(route, 201, created);
    }

    if (method === 'GET' && path === '/services')
      return json(route, 200, itemsPage(empty ? [] : SERVICES, url));
    if (method === 'GET' && path === '/proposals') {
      if (scenario.failToday) return fail('We couldn’t load your money path');
      return json(route, 200, itemsPage(empty ? [] : PROPOSALS, url));
    }
    if (method === 'GET' && /^\/proposals\/[^/]+$/.test(path)) {
      const row = proposalDetail(path.slice('/proposals/'.length));
      return row
        ? json(route, 200, row)
        : json(route, 404, { error: { code: 'NOT_FOUND', message: 'Not found', requestId: null } });
    }
    if (method === 'POST' && path === '/proposals') {
      return json(route, 201, proposalDetail('p-wait-1'));
    }
    if (method === 'POST' && /\/proposals\/[^/]+\/send$/.test(path)) {
      return json(route, 200, {
        link: {
          id: 'lnk-new',
          url: 'http://localhost:3100/c#test-token-value-for-e2e-checks-xxxx',
          recipientEmail: 'priya@northwind.example',
          expiresAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
          documentHash: 'a'.repeat(64),
          emailQueued: false,
        },
        proposal: proposalDetail(path.split('/')[2]!),
      });
    }

    if (method === 'GET' && path === '/contracts')
      return json(route, 200, itemsPage(empty ? [] : CONTRACTS, url));
    if (method === 'GET' && /^\/contracts\/[^/]+$/.test(path)) {
      const row = contractDetail(path.slice('/contracts/'.length));
      return row
        ? json(route, 200, row)
        : json(route, 404, { error: { code: 'NOT_FOUND', message: 'Not found', requestId: null } });
    }

    if (method === 'GET' && path === '/projects')
      return json(route, 200, dataPage(empty ? [] : PROJECTS, url));
    if (method === 'GET' && /^\/projects\/[^/]+$/.test(path)) {
      const row = PROJECTS.find((item) => item.id === path.slice('/projects/'.length));
      return row
        ? json(route, 200, row)
        : json(route, 404, { error: { code: 'NOT_FOUND', message: 'Not found', requestId: null } });
    }
    if (method === 'GET' && path === '/tasks')
      return json(route, 200, dataPage(PROJECTS[0]!.tasks, url));
    if (method === 'GET' && path === '/change-orders')
      return json(route, 200, { items: [], total: 0, page: 1, pageSize: 25 });
    if (method === 'GET' && path.startsWith('/billing/projects/')) {
      return json(route, 200, {
        currency: 'INR',
        proposal: { id: 'p-signed-3', number: 'QT-007', total: '3000', invoiced: false },
        deposit: null,
        changeOrders: [],
        approvedMinutes: 90,
        unapprovedMinutes: 0,
      });
    }

    if (method === 'GET' && path === '/time-entries/summary') {
      return json(route, 200, {
        totalMinutes: 90,
        billableMinutes: 90,
        approvedMinutes: 0,
        pendingMinutes: 90,
      });
    }
    if (method === 'GET' && path === '/time-entries')
      return json(route, 200, dataPage(empty ? [] : TIME_ENTRIES, url));
    if (method === 'POST' && path === '/time-entries') return json(route, 201, TIME_ENTRIES[0]);
    if (method === 'POST' && path === '/time-entries/timer/start') {
      return json(route, 201, {
        ...TIME_ENTRIES[0]!,
        id: 'te-run',
        source: 'timer',
        endedAt: null,
        startedAt: new Date().toISOString(),
      });
    }

    if (method === 'GET' && path === '/finance/invoices') {
      if (scenario.failToday) return fail('We couldn’t load your money path');
      return json(route, 200, itemsPage(empty ? [] : INVOICES, url));
    }
    if (method === 'GET' && /^\/finance\/invoices\/[^/]+$/.test(path)) {
      const row = invoiceDetail(path.slice('/finance/invoices/'.length));
      return row
        ? json(route, 200, row)
        : json(route, 404, { error: { code: 'NOT_FOUND', message: 'Not found', requestId: null } });
    }
    if (method === 'POST' && path === '/finance/invoices')
      return json(route, 201, invoiceDetail('inv-014'));
    if (method === 'GET' && path === '/billing/settings') return json(route, 200, SETTINGS);
    if (method === 'GET' && path === '/billing/tax-rules') return json(route, 200, { items: [] });
    if (method === 'GET' && path === '/billing/reminders') return json(route, 200, { items: [] });
    if (method === 'GET' && path === '/finance/gateways') return json(route, 200, []);
    if (method === 'GET' && path === '/client-links')
      return json(route, 200, { items: empty ? [] : LINKS });
    if (method === 'GET' && path === '/organizations/current/members') {
      return json(route, 200, {
        items: [
          {
            userId: 'u-1',
            firstName: 'Asha',
            lastName: 'Kapoor',
            email: 'asha@studio.example',
            memberType: 'employee',
            status: 'active',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 25,
      });
    }

    if (path === '/public/client-link' || path.startsWith('/public/client-link/')) {
      const token = request.headers()['x-client-link'];
      if (!token || token === 'bad') {
        return json(route, 404, {
          error: {
            code: 'NOT_FOUND',
            message: 'This link is invalid, expired or has been turned off.',
            requestId: null,
          },
        });
      }
      if (method === 'GET' && path === '/public/client-link') return json(route, 200, PUBLIC_VIEW);
      if (method === 'POST' && path === '/public/client-link/otp') {
        return json(route, 200, { sentTo: 'p***@northwind.example', devOtp: '123456' });
      }
      if (method === 'POST' && path === '/public/client-link/sign') {
        return json(route, 200, {
          signature: {
            signerName: 'Casey Client',
            signedAt: new Date().toISOString(),
            documentHash: PUBLIC_VIEW.documentHash,
          },
        });
      }
      if (method === 'POST' && path === '/public/client-link/decline')
        return json(route, 200, { declined: true });
      if (method === 'POST' && path === '/public/client-link/pay')
        return json(route, 200, { checkoutUrl: 'https://example.test/checkout' });
    }

    return json(route, 404, {
      error: { code: 'NOT_MOCKED', message: `No e2e mock for ${method} ${path}`, requestId: null },
    });
  });

  return log;
}

export const test = base;
export { expect };

/** Fails if the page is wider than the viewport (horizontal scrolling). */
export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, 'page should not scroll sideways').toBeLessThanOrEqual(0);
}

export async function expectNoBrowserStorage(page: Page) {
  const sizes = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
  }));
  expect(sizes).toEqual({ local: 0, session: 0 });
}
