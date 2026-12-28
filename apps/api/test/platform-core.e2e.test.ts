import '../src/load-env';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { asPlatformClient, createPrismaClient, withPlatformAccess, type DatabaseClient } from '@scaleon/database';
import { AppModule } from '../src/app.module';
import { hashPassword } from '../src/auth/crypto';
import { syncCsrf } from './helpers';

const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const suite = connectionString ? describe : describe.skip;
const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const password = 'Str0ng-Passw0rd!';
const ownerEmail = `owner-${suffix}@scaleon.test`;
const outsiderEmail = `outsider-${suffix}@scaleon.test`;
const inviteeEmail = `invitee-${suffix}@scaleon.test`;
const platformEmail = `platform-${suffix}@scaleon.test`;

interface Agent {
  get: (url: string) => request.Test;
  post: (url: string) => request.Test;
  patch: (url: string) => request.Test;
  put: (url: string) => request.Test;
  delete: (url: string) => request.Test;
}

suite('Platform core end-to-end', () => {
  let app: NestExpressApplication;
  let db: DatabaseClient;
  let owner: Agent;
  let outsider: Agent;
  let invitee: Agent;
  let platformAdmin: Agent;
  let organizationId = '';
  let outsiderOrganizationId = '';
  let departmentId = '';
  let teamId = '';
  let employeeRoleId = '';
  let _hasPlatformRole = false;

  beforeAll(async () => {
    process.env.AUTH_DEV_RETURN_TOKENS = 'true';
    process.env.AUTH_COOKIE_SECURE = 'false';
    process.env.EMAIL_PROVIDER = '';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    app.setGlobalPrefix('api/v1');
    await app.init();
    db = createPrismaClient({ connectionString: connectionString as string });

    owner = request.agent(app.getHttpServer());
    outsider = request.agent(app.getHttpServer());
    invitee = request.agent(app.getHttpServer());
    platformAdmin = request.agent(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  it('registers a user, prevents duplicates and rejects invalid credentials', async () => {
    const registered = await owner.post('/api/v1/auth/register').send({
      firstName: 'Asha',
      lastName: 'Owner',
      email: ownerEmail,
      password,
    });
    expect(registered.status).toBe(201);
    await syncCsrf(owner);

    const duplicate = await request(app.getHttpServer()).post('/api/v1/auth/register').send({
      firstName: 'Asha',
      lastName: 'Duplicate',
      email: ownerEmail,
      password,
    });
    expect(duplicate.status).toBe(409);

    const weak = await request(app.getHttpServer()).post('/api/v1/auth/register').send({
      firstName: 'Weak',
      lastName: 'Password',
      email: `weak-${suffix}@scaleon.test`,
      password: 'short',
    });
    expect(weak.status).toBe(400);

    const invalid = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      email: ownerEmail,
      password: 'Wrong-Password-1',
    });
    expect(invalid.status).toBe(401);

    const me = await owner.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(ownerEmail);
  });

  it('creates an organization, persists settings and returns a real dashboard', async () => {
    const created = await owner.post('/api/v1/organizations').send({
      name: `Northstar ${suffix}`,
      businessType: 'Marketing agency',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
    });
    expect([200, 201]).toContain(created.status);
    organizationId = created.body.id ?? created.body.organization?.id;
    expect(organizationId).toBeTruthy();

    const me = await owner.get('/api/v1/auth/me');
    expect(me.body.activeOrganizationId).toBe(organizationId);
    expect(me.body.permissions).toContain('platform.organization.manage');

    const settings = await owner.patch('/api/v1/organizations/current/settings').send({
      localization: { timezone: 'Asia/Kolkata', locale: 'en-IN', currency: 'INR', dateFormat: 'dd MMM yyyy', timeFormat: '24h' },
    });
    expect([200, 204]).toContain(settings.status);

    const reloaded = await owner.get('/api/v1/organizations/current/settings');
    expect(reloaded.status).toBe(200);
    expect(reloaded.body.localization.timeFormat).toBe('24h');

    const dashboard = await owner.get('/api/v1/organizations/current/dashboard');
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.counts.members).toBe(1);
    expect(dashboard.body.counts.departments).toBe(0);
  });

  it('creates departments and teams with tenant-scoped records', async () => {
    const roleList = await owner.get('/api/v1/roles');
    expect(roleList.status).toBe(200);
    const employeeRole = roleList.body.items.find((role: { key: string }) => role.key === 'employee');
    expect(employeeRole).toBeTruthy();
    employeeRoleId = employeeRole.id;

    const department = await owner.post('/api/v1/departments').send({ name: 'Video Editing', description: 'Cuts and post-production' });
    expect([200, 201]).toContain(department.status);
    departmentId = department.body.department.id;

    const team = await owner.post('/api/v1/teams').send({
      name: 'Shorts Team',
      departmentId,
      objectives: 'Publish 30 short-form videos per month',
      visibility: 'organization',
    });
    expect([200, 201]).toContain(team.status);
    teamId = team.body.team.id;

    const teamList = await owner.get(`/api/v1/teams?departmentId=${departmentId}`);
    expect(teamList.status).toBe(200);
    expect(teamList.body.items.some((item: { id: string }) => item.id === teamId)).toBe(true);
  });

  it('invites a member and accepts the invitation securely', async () => {
    const invite = await owner.post('/api/v1/organizations/current/invitations').send({
      email: inviteeEmail,
      roleId: employeeRoleId,
      departmentId,
    });
    expect([200, 201]).toContain(invite.status);
    const token = invite.body.devInvitationUrl
      ? new URL(invite.body.devInvitationUrl).searchParams.get('token')
      : null;
    expect(token).toBeTruthy();

    const preview = await invitee.get(`/api/v1/invitations/${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.invitation.email).toBe(inviteeEmail);

    const accepted = await invitee.post(`/api/v1/invitations/${token}/accept`).send({
      firstName: 'Ishan',
      lastName: 'Invitee',
      password,
    });
    expect([200, 201]).toContain(accepted.status);
    await syncCsrf(invitee);

    const me = await invitee.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.activeOrganizationId).toBe(organizationId);

    const reuse = await request(app.getHttpServer()).post(`/api/v1/invitations/${token}/accept`).send({
      firstName: 'Again',
      lastName: 'Reuse',
      password,
    });
    expect(reuse.status).toBeGreaterThanOrEqual(400);
  });

  it('enforces RBAC on the backend', async () => {
    const denied = await invitee.post('/api/v1/departments').send({ name: 'Unauthorized Department' });
    expect(denied.status).toBe(403);

    const members = await invitee.get('/api/v1/organizations/current/members');
    expect(members.status).toBe(200);
    const memberRows = members.body.items as Array<{ membershipId: string; userId: string; email: string; roles: Array<{ key: string }> }>;
    expect(memberRows.some((row) => row.email === ownerEmail && row.roles.some((role) => role.key === 'org_owner'))).toBe(true);

    const ownerRow = memberRows.find((row) => row.email === ownerEmail);
    expect(ownerRow).toBeTruthy();
    const removeSelf = await invitee.delete(`/api/v1/organizations/current/members/${ownerRow?.membershipId}`);
    expect(removeSelf.status).toBe(403);

    const ownerRemove = await owner.delete(`/api/v1/organizations/current/members/${ownerRow?.membershipId}`);
    expect(ownerRemove.status).toBeGreaterThanOrEqual(400);
  });

  it('isolates tenants by membership, header and resource id', async () => {
    const registered = await outsider.post('/api/v1/auth/register').send({
      firstName: 'Omar',
      lastName: 'Outsider',
      email: outsiderEmail,
      password,
    });
    expect(registered.status).toBe(201);
    await syncCsrf(outsider);

    const created = await outsider.post('/api/v1/organizations').send({ name: `Other Co ${suffix}` });
    expect([200, 201]).toContain(created.status);
    outsiderOrganizationId = created.body.id ?? created.body.organization?.id;
    expect(outsiderOrganizationId).not.toBe(organizationId);

    const switchAttempt = await outsider.post('/api/v1/auth/switch-organization').send({ organizationId });
    expect(switchAttempt.status).toBe(403);

    const headerAttempt = await outsider.get('/api/v1/organizations/current').set('x-organization-id', organizationId);
    expect(headerAttempt.status).toBe(403);

    const foreignDepartment = await outsider.get(`/api/v1/departments/${departmentId}`);
    expect(foreignDepartment.status).toBe(404);

    const foreignTeamPatch = await outsider.patch(`/api/v1/teams/${teamId}`).send({ name: 'Hijacked team' });
    expect(foreignTeamPatch.status).toBe(404);

    const foreignDepartmentDelete = await outsider.delete(`/api/v1/departments/${departmentId}`);
    expect(foreignDepartmentDelete.status).toBe(404);

    const ownTeams = await outsider.get('/api/v1/teams');
    expect(ownTeams.status).toBe(200);
    expect(ownTeams.body.items.some((item: { id: string }) => item.id === teamId)).toBe(false);

    const ownMembers = await outsider.get('/api/v1/organizations/current/members');
    expect(ownMembers.status).toBe(200);
    expect(ownMembers.body.items.some((row: { email: string }) => row.email === ownerEmail)).toBe(false);

    const ownAudit = await outsider.get('/api/v1/organizations/current/audit-logs');
    expect(ownAudit.status).toBe(200);
    expect(ownAudit.body.items.some((event: { resourceId: string | null }) => event.resourceId === departmentId)).toBe(false);
  });

  it('supports password reset with single-use tokens', async () => {
    const forgot = await request(app.getHttpServer()).post('/api/v1/auth/forgot-password').send({ email: outsiderEmail });
    expect(forgot.status).toBe(200);
    const resetToken = forgot.body.devResetToken ?? '';

    if (resetToken) {
      const reset = await request(app.getHttpServer()).post('/api/v1/auth/reset-password').send({
        token: resetToken,
        password: 'N3w-Str0ng-Password!',
      });
      expect([200, 204]).toContain(reset.status);

      const reuse = await request(app.getHttpServer()).post('/api/v1/auth/reset-password').send({
        token: resetToken,
        password: 'An0ther-Str0ng-Password!',
      });
      expect(reuse.status).toBeGreaterThanOrEqual(400);

      const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
        email: outsiderEmail,
        password: 'N3w-Str0ng-Password!',
      });
      expect([200, 201]).toContain(login.status);

      const relogin = await outsider.post('/api/v1/auth/login').send({ email: outsiderEmail, password: 'N3w-Str0ng-Password!' });
      expect([200, 201]).toContain(relogin.status);
      await syncCsrf(outsider);
    }
  });

  it('protects platform administration and audits suspension', async () => {
    const role = await withPlatformAccess(asPlatformClient(db), async (tx) =>
      tx.role.findFirst({ where: { organizationId: null, scope: 'platform', key: 'platform_super_admin', deletedAt: null }, select: { id: true } }),
    );
    if (!role) return;
    _hasPlatformRole = true;
    const passwordHash = await hashPassword(password);
    const adminUser = await withPlatformAccess(asPlatformClient(db), async (tx) => {
      const user = await tx.user.create({
        data: { email: platformEmail, passwordHash, status: 'active', emailVerifiedAt: new Date() },
      });
      await tx.userProfile.create({ data: { userId: user.id, firstName: 'Platform', lastName: 'Admin' } });
      await tx.userRoleAssignment.create({
        data: { userId: user.id, roleId: role.id, organizationId: null, scopeType: 'organization', scopeId: null },
      });
      return user;
    });
    expect(adminUser.email).toBe(platformEmail);

    const forbidden = await owner.get('/api/v1/platform/overview');
    expect(forbidden.status).toBe(403);

    const login = await platformAdmin.post('/api/v1/auth/login').send({ email: platformEmail, password });
    expect([200, 201]).toContain(login.status);
    await syncCsrf(platformAdmin);

    const overview = await platformAdmin.get('/api/v1/platform/overview');
    expect(overview.status).toBe(200);
    expect(overview.body.organizations.total).toBeGreaterThanOrEqual(2);
    expect(overview.body.users.total).toBeGreaterThanOrEqual(3);

    const suspend = await platformAdmin.post(`/api/v1/platform/organizations/${outsiderOrganizationId}/status`).send({ status: 'suspended' });
    expect([200, 201]).toContain(suspend.status);

    const blocked = await outsider.get('/api/v1/organizations/current');
    expect(blocked.status).toBe(403);

    const audit = await platformAdmin.get('/api/v1/platform/audit-logs?action=platform.organization.suspended');
    expect(audit.status).toBe(200);
    expect(audit.body.items.some((event: { resourceId: string | null }) => event.resourceId === outsiderOrganizationId)).toBe(true);

    const activate = await platformAdmin.post(`/api/v1/platform/organizations/${outsiderOrganizationId}/status`).send({ status: 'active' });
    expect([200, 201]).toContain(activate.status);
  });

  it('logs out and revokes the session', async () => {
    const logout = await owner.post('/api/v1/auth/logout');
    expect([200, 204]).toContain(logout.status);
    const me = await owner.get('/api/v1/auth/me');
    expect(me.status).toBe(401);
  });
});
