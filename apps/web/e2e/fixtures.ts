import { test as base, expect, type Page, type Route } from '@playwright/test';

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
  'crm.quotations.read',
  'crm.quotations.create',
  'delivery.projects.read',
  'delivery.time.read',
  'delivery.time.create',
  'finance.invoices.read',
  'finance.invoices.create',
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
      const keys = ['crm.basic', 'sales.proposals_contracts', 'delivery.projects', 'finance.invoicing', 'portal.client_hub', 'governance.departments_teams'];
      return json(route, 200, {
        entitlements: keys.map((key) => ({ key, name: key, category: 'test', enabled: !off.has(key), limitValue: null, source: 'plan' })),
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
