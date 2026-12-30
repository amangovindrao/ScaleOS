import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withPlatformAccess } from '@scaleos/database';
import { FEATURES, LIMITS } from '@scaleos/types';
import {
  bootTestApp,
  createWorkspace,
  idOf,
  securityDbReady,
  type TestApp,
  type Workspace,
} from './helpers';

/**
 * Proves a disabled feature is blocked by the API (not just hidden in the UI), in the order from
 * dual_panel_plan_v2.md section 12: global off > workspace override > plan > default.
 * Changes are made directly in the catalogue tables, as the Owner Console will.
 */
const suite = securityDbReady ? describe : describe.skip;

suite('Feature gating', () => {
  let t: TestApp;
  let solo: Workspace;
  let agency: Workspace;

  const owner = <T>(
    fn: (tx: Parameters<Parameters<typeof withPlatformAccess>[1]>[0]) => Promise<T>,
  ) => withPlatformAccess(t.owner, fn);

  async function featureId(key: string): Promise<string> {
    return owner(
      async (tx) =>
        (await tx.feature.findUniqueOrThrow({ where: { key }, select: { id: true } })).id,
    );
  }

  async function setGlobal(key: string, enabled: boolean) {
    await owner((tx) =>
      tx.feature.update({
        where: { key },
        data: { globalEnabled: enabled, globalChangedAt: new Date() },
      }),
    );
  }

  async function setPlanFeature(
    planKey: string,
    key: string,
    enabled: boolean,
    limitValue: number | null = null,
  ) {
    const id = await featureId(key);
    await owner(async (tx) => {
      const plan = await tx.plan.findUniqueOrThrow({ where: { key: planKey } });
      await tx.planFeature.update({
        where: { planId_featureId: { planId: plan.id, featureId: id } },
        data: { enabled, limitValue },
      });
    });
  }

  async function setOverride(
    organizationId: string,
    key: string,
    value: { enabled: boolean; limitValue?: number | null; expiresAt?: Date | null } | null,
  ) {
    const id = await featureId(key);
    await owner(async (tx) => {
      await tx.organizationFeatureEntitlement.deleteMany({
        where: { organizationId, featureId: id },
      });
      if (value) {
        await tx.organizationFeatureEntitlement.create({
          data: {
            organizationId,
            featureId: id,
            enabled: value.enabled,
            limitValue: value.limitValue ?? null,
            source: 'override',
            expiresAt: value.expiresAt ?? null,
          },
        });
      }
    });
  }

  function expectBlocked(response: { status: number; body: { error?: { code?: string } } }) {
    expect(response.status).toBe(403);
    expect(response.body.error?.code).toBe('FEATURE_NOT_ENTITLED');
  }

  beforeAll(async () => {
    process.env.FEATURE_CACHE_TTL_MS = '0';
    t = await bootTestApp();
    solo = await createWorkspace(t, 'solo', 'freelancer');
    agency = await createWorkspace(t, 'studio', 'agency');
  }, 120_000);

  afterAll(async () => {
    await setGlobal(FEATURES.deliveryProjects, true).catch(() => undefined);
    await setPlanFeature('freelancer_free', FEATURES.crmBasic, true).catch(() => undefined);
    await t?.close();
  });

  it('a new freelancer workspace gets the freelancer panel and the Freelancer Free plan', async () => {
    const current = await solo.agent.get('/api/v1/organizations/current');
    expect(current.status).toBe(200);
    expect(current.body.organization.workspaceType).toBe('freelancer');
    const plan = await owner((tx) =>
      tx.organizationSubscription.findFirstOrThrow({
        where: { organizationId: solo.organizationId },
        include: { plan: true },
      }),
    );
    expect(plan.plan.key).toBe('freelancer_free');
    const agencyCurrent = await agency.agent.get('/api/v1/organizations/current');
    expect(agencyCurrent.body.organization.workspaceType).toBe('agency');
  });

  it('features outside the plan are blocked by the API', async () => {
    expectBlocked(await solo.agent.get('/api/v1/departments'));
    expectBlocked(await solo.agent.get('/api/v1/hr/employees'));
    expectBlocked(await solo.agent.get('/api/v1/analytics/overview'));
    expectBlocked(
      await solo.agent.post('/api/v1/roles').send({ name: 'Custom', permissionKeys: [] }),
    );
    expect((await solo.agent.get('/api/v1/projects')).status).toBe(200);
    expect((await solo.agent.get('/api/v1/crm/leads')).status).toBe(200);
    expect((await agency.agent.get('/api/v1/departments')).status).toBe(200);
  });

  it('global off blocks every workspace, beats a workspace override, and keeps the data', async () => {
    const project = await agency.agent
      .post('/api/v1/projects')
      .send({ name: 'Kill switch project' });
    const projectId = idOf(project.body);
    await setOverride(agency.organizationId, FEATURES.deliveryProjects, { enabled: true });
    await setGlobal(FEATURES.deliveryProjects, false);
    try {
      const blocked = await agency.agent.get('/api/v1/projects');
      expectBlocked(blocked);
      expect(blocked.body.error.message).toMatch(/temporarily unavailable/i);
      expectBlocked(await solo.agent.get(`/api/v1/projects`));
      expectBlocked(await agency.agent.post('/api/v1/tasks').send({ title: 'Blocked', projectId }));
    } finally {
      await setGlobal(FEATURES.deliveryProjects, true);
      await setOverride(agency.organizationId, FEATURES.deliveryProjects, null);
    }
    const again = await agency.agent.get(`/api/v1/projects/${projectId}`);
    expect(again.status).toBe(200);
    expect(JSON.stringify(again.body)).toContain('Kill switch project');
  });

  it('turning a feature off in a plan blocks that plan’s workspaces only', async () => {
    await setPlanFeature('freelancer_free', FEATURES.crmBasic, false);
    try {
      expectBlocked(await solo.agent.get('/api/v1/crm/leads'));
      expect((await agency.agent.get('/api/v1/crm/leads')).status).toBe(200);
    } finally {
      await setPlanFeature('freelancer_free', FEATURES.crmBasic, true);
    }
    expect((await solo.agent.get('/api/v1/crm/leads')).status).toBe(200);
  });

  it('a workspace override can turn a feature on or off, and expires', async () => {
    await setOverride(solo.organizationId, FEATURES.governanceDepartmentsTeams, { enabled: true });
    expect((await solo.agent.get('/api/v1/departments')).status).toBe(200);
    await setOverride(solo.organizationId, FEATURES.governanceDepartmentsTeams, {
      enabled: true,
      expiresAt: new Date(Date.now() - 1000),
    });
    expectBlocked(await solo.agent.get('/api/v1/departments'));
    await setOverride(solo.organizationId, FEATURES.governanceDepartmentsTeams, null);

    await setOverride(agency.organizationId, FEATURES.crmBasic, { enabled: false });
    expectBlocked(await agency.agent.get('/api/v1/crm/leads'));
    await setOverride(agency.organizationId, FEATURES.crmBasic, null);
    expect((await agency.agent.get('/api/v1/crm/leads')).status).toBe(200);
  });

  it('seat limits stop invitations', async () => {
    const roles = await solo.agent.get('/api/v1/roles');
    const roleId = roles.body.items.find((role: { key: string }) => role.key === 'employee').id;
    const invite = await solo.agent
      .post('/api/v1/organizations/current/invitations')
      .send({ email: `second-${Date.now()}@scaleos.test`, roleId });
    expect(invite.status).toBe(403);
    expect(invite.body.error.code).toBe('LIMIT_REACHED');
    expect(invite.body.error.message).toMatch(/1 team members/);
  });

  it('project limits stop new projects but never touch existing ones', async () => {
    const existing = await owner((tx) =>
      tx.project.count({ where: { organizationId: agency.organizationId, archivedAt: null } }),
    );
    await setOverride(agency.organizationId, LIMITS.activeProjects, {
      enabled: true,
      limitValue: existing,
    });
    try {
      const blocked = await agency.agent.post('/api/v1/projects').send({ name: 'Over the limit' });
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('LIMIT_REACHED');
      expect((await agency.agent.get('/api/v1/projects')).status).toBe(200);
    } finally {
      await setOverride(agency.organizationId, LIMITS.activeProjects, null);
    }
    expect(
      (await agency.agent.post('/api/v1/projects').send({ name: 'Back under the limit' })).status,
    ).toBeLessThan(300);
  });

  it('workspace type changes: freelancer to agency works, back is refused with a team', async () => {
    const up = await solo.agent
      .post('/api/v1/organizations/current/workspace-type')
      .send({ workspaceType: 'agency' });
    expect(up.status).toBeLessThan(300);
    expect(up.body.organization.workspaceType).toBe('agency');
    const back = await solo.agent
      .post('/api/v1/organizations/current/workspace-type')
      .send({ workspaceType: 'freelancer' });
    expect(back.body.organization.workspaceType).toBe('freelancer');

    await owner(async (tx) => {
      const helper = await tx.user.create({
        data: { email: `helper-${Date.now()}@scaleos.test`, passwordHash: 'x', status: 'active' },
      });
      await tx.organizationMembership.create({
        data: {
          organizationId: agency.organizationId,
          userId: helper.id,
          memberType: 'internal',
          status: 'active',
          joinedAt: new Date(),
        },
      });
    });
    const refused = await agency.agent
      .post('/api/v1/organizations/current/workspace-type')
      .send({ workspaceType: 'freelancer' });
    expect(refused.status).toBe(409);
    const audit = await owner((tx) =>
      tx.auditEvent.count({
        where: {
          organizationId: solo.organizationId,
          action: 'organization.workspace_type_changed',
        },
      }),
    );
    expect(audit).toBe(2);
  });
});
