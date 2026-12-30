import { describe, expect, it } from 'vitest';
import {
  buildAccountLinks,
  buildNav,
  buildNewActions,
  isActivePath,
  type NavContext,
} from './navigation';
import { homePathForMode, panelModeFromBusinessType, panelModeFromOrganization } from './panel';

const everything: NavContext = { can: () => true, isPlatformAdmin: false };
const only = (...keys: string[]): NavContext => ({
  can: (key) => keys.includes(key),
  isPlatformAdmin: false,
});
const labels = (groups: ReturnType<typeof buildNav>) =>
  groups.flatMap((group) => group.items.map((item) => item.label));

describe('panel mode', () => {
  it('maps businessType to a panel', () => {
    expect(panelModeFromBusinessType('freelancer')).toBe('freelancer');
    expect(panelModeFromBusinessType(' Freelancer ')).toBe('freelancer');
    expect(panelModeFromBusinessType('agency')).toBe('agency');
    expect(panelModeFromBusinessType('Marketing agency')).toBe('agency');
    expect(panelModeFromBusinessType(null)).toBe('agency');
  });

  it('has a home screen per panel', () => {
    expect(homePathForMode('freelancer')).toBe('/today');
    expect(homePathForMode('agency')).toBe('/dashboard');
  });
});

describe('freelancer menu', () => {
  it('shows the main items in the agreed order for an owner', () => {
    expect(labels(buildNav('freelancer', everything))).toEqual([
      'Today',
      'Clients',
      'Proposals',
      'Projects',
      'Time',
      'Money',
      'Emails',
      'Client Hub',
      'Interns',
    ]);
  });

  it('does not mark built screens as soon', () => {
    const items = buildNav('freelancer', everything)[0]!.items;
    expect(items.every((item) => !('soon' in item))).toBe(true);
  });

  it('hides items the user has no permission for', () => {
    expect(labels(buildNav('freelancer', only('crm.companies.read')))).toEqual([
      'Today',
      'Clients',
      'Emails',
    ]);
  });

  it('keeps settings outside the main menu', () => {
    expect(buildAccountLinks('freelancer', everything).map((link) => link.label)).toEqual([
      'Settings',
      'My profile',
    ]);
    expect(buildAccountLinks('freelancer', only()).map((link) => link.label)).toEqual([
      'My profile',
    ]);
  });
});

describe('agency menu', () => {
  it('is grouped and shows only built screens', () => {
    const groups = buildNav('agency', everything);
    expect(groups.map((group) => group.label)).toEqual([
      null,
      'Sales',
      'Work',
      'Team',
      'Workspace',
    ]);
  });

  it('filters by role permissions and drops empty groups', () => {
    const groups = buildNav('agency', only('platform.members.read'));
    expect(groups.map((group) => group.label)).toEqual([null, 'Work', 'Team']);
    expect(labels(groups)).toEqual(['Home', 'Emails', 'Members', 'Interns']);
  });

  it('shows platform administration to platform admins only', () => {
    expect(labels(buildNav('agency', { can: () => true, isPlatformAdmin: true }))).toContain(
      'Administration',
    );
    expect(labels(buildNav('agency', everything))).not.toContain('Administration');
  });
});

describe('New button', () => {
  it('lists built freelancer actions', () => {
    const actions = buildNewActions('freelancer', everything);
    expect(actions.map((action) => action.id)).toEqual([
      'client',
      'proposal',
      'project',
      'invoice',
      'time',
      'lead',
    ]);
  });

  it('only lists built agency actions the role allows', () => {
    expect(
      buildNewActions('agency', only('platform.members.create')).map((action) => action.id),
    ).toEqual(['invite']);
    expect(buildNewActions('agency', everything).every((action) => Boolean(action.href))).toBe(
      true,
    );
  });
});

describe('isActivePath', () => {
  it('matches the page and its children only', () => {
    expect(isActivePath('/clients', '/clients')).toBe(true);
    expect(isActivePath('/clients/abc', '/clients')).toBe(true);
    expect(isActivePath('/clientsx', '/clients')).toBe(false);
  });
});

describe('features hide menu items', () => {
  it('drops items whose feature is off, in both panels', () => {
    const noProjects: NavContext = {
      ...everything,
      hasFeature: (key) => key !== 'delivery.projects',
    };
    expect(labels(buildNav('freelancer', noProjects))).toEqual([
      'Today',
      'Clients',
      'Proposals',
      'Money',
      'Emails',
      'Client Hub',
      'Interns',
    ]);
    const noTeams: NavContext = {
      ...everything,
      hasFeature: (key) => key !== 'governance.departments_teams',
    };
    expect(labels(buildNav('agency', noTeams))).toEqual([
      'Home',
      'Leads',
      'Clients',
      'Proposals',
      'Contracts',
      'Services',
      'Projects',
      'Time',
      'Money',
      'Emails',
      'Client Hub',
      'Members',
      'Interns',
      'Roles & access',
      'Settings',
    ]);
    expect(buildNewActions('agency', noTeams).map((action) => action.id)).toEqual([
      'client',
      'proposal',
      'project',
      'invoice',
      'time',
      'lead',
      'invite',
    ]);
  });

  it('shows everything while entitlements are unknown', () => {
    expect(labels(buildNav('freelancer', everything))).toHaveLength(9);
  });
});

describe('panelModeFromOrganization', () => {
  it('prefers workspaceType and falls back to businessType', () => {
    expect(panelModeFromOrganization({ workspaceType: 'freelancer' })).toBe('freelancer');
    expect(
      panelModeFromOrganization({
        workspaceType: 'agency',
        profile: { businessType: 'freelancer' },
      }),
    ).toBe('agency');
    expect(panelModeFromOrganization({ profile: { businessType: 'freelancer' } })).toBe(
      'freelancer',
    );
    expect(panelModeFromOrganization(null)).toBe('agency');
  });
});
