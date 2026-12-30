import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, withPlatformAccess, type TenantTransaction } from '@scaleos/database';
import { FEATURES, LIMITS } from '@scaleos/types';
import { getAuthConfig } from '../src/auth/auth-config';
import { hashToken } from '../src/auth/crypto';
import { enrollmentLink } from '../src/console/cli';
import { getConsoleConfig, isIpAllowed } from '../src/console/console-config';
import { ConsoleDatabase } from '../src/console/console-db';
import {
  ConsoleAuthController,
  ConsoleControlsController,
} from '../src/console/console.controller';
import { ConsoleModule } from '../src/console/console.module';
import { configureConsoleApp } from '../src/console/console.setup';
import { OWNER_PUBLIC_KEY, OWNER_REVERIFY_KEY } from '../src/console/console.types';
import { OwnerAuditService } from '../src/console/owner-audit.service';
import { OwnerAuthService } from '../src/console/owner-auth.service';
import { FeatureService } from '../src/features/feature.service';
import {
  bootTestApp,
  createWorkspace,
  securityDbReady,
  TEST_PASSWORD,
  uniqueSuffix,
  type TestApp,
  type Workspace,
} from './helpers';
import { SoftAuthenticator } from './soft-authenticator';

const ORIGIN = 'http://localhost:3200';
const RP_ID = 'localhost';
const BASE = '/api/v1/console';
/** No other suite depends on this feature. */
const GLOBAL_FEATURE = FEATURES.automationWorkflows;
const GLOBAL_ROUTE = '/api/v1/automation/rules';

type Method = 'get' | 'post' | 'put' | 'delete';
const METHODS: Method[] = ['get', 'post', 'put', 'delete'];

function consoleRoutes() {
  const routes: Array<{ method: Method; path: string; isPublic: boolean; risky: boolean }> = [];
  for (const controller of [ConsoleAuthController, ConsoleControlsController]) {
    const proto = controller.prototype as unknown as Record<string, object>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (!handler || name === 'constructor') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
      if (method === undefined) continue;
      routes.push({
        method: METHODS[method] as Method,
        path: Reflect.getMetadata(PATH_METADATA, handler) as string,
        isPublic: Reflect.getMetadata(OWNER_PUBLIC_KEY, handler) === true,
        risky: Reflect.getMetadata(OWNER_REVERIFY_KEY, handler) === true,
      });
    }
  }
  return routes;
}

const concrete = (route: string) =>
  `${BASE}/${route.replace(':id', randomUUID()).replace(':key', GLOBAL_FEATURE)}`;

function cookiePair(response: { headers: Record<string, unknown> }): string {
  const header = response.headers['set-cookie'] as string[] | undefined;
  return (header?.[0] ?? '').split(';')[0] ?? '';
}

describe('Owner Console policy', () => {
  const env = { DATABASE_URL_CONSOLE: 'postgresql://console@127.0.0.1/none' };

  it('only sign-in, enrollment, recovery and health are public', () => {
    expect(
      consoleRoutes()
        .filter((route) => route.isPublic)
        .map((route) => route.path)
        .sort(),
    ).toEqual([
      'auth/enrollment/options',
      'auth/enrollment/verify',
      'auth/login/options',
      'auth/login/verify',
      'auth/recover',
      'health',
    ]);
  });

  it('every signed-in change except logout and re-verification needs re-verification', () => {
    const exempt = consoleRoutes()
      .filter((route) => !route.isPublic && !route.risky && route.method !== 'get')
      .map((route) => route.path)
      .sort();
    expect(exempt).toEqual(['auth/logout', 'auth/reverify/options', 'auth/reverify/verify']);
  });

  it('refuses unsafe production settings', () => {
    const prod = { ...env, NODE_ENV: 'production', CONSOLE_WEB_ORIGIN: 'https://owner.example' };
    expect(getConsoleConfig(prod).cookieName).toBe('__Host-scaleos_owner');
    expect(() =>
      getConsoleConfig({ ...prod, DATABASE_URL_CONSOLE: '', DATABASE_URL: 'x' }),
    ).toThrow();
    expect(() => getConsoleConfig({ ...prod, CONSOLE_COOKIE_SECURE: 'false' })).toThrow();
    expect(() =>
      getConsoleConfig({ ...prod, CONSOLE_WEB_ORIGIN: 'http://owner.example' }),
    ).toThrow();
    expect(() => getConsoleConfig({ ...prod, CONSOLE_RP_ID: 'other.example' })).toThrow();
    expect(() => getConsoleConfig({ ...env, CONSOLE_IP_ALLOWLIST: 'nonsense' })).toThrow();
  });

  it('matches IP allowlist entries and ranges', () => {
    expect(isIpAllowed('10.1.2.3', ['10.0.0.0/8'])).toBe(true);
    expect(isIpAllowed('::ffff:192.0.2.7', ['192.0.2.7'])).toBe(true);
    expect(isIpAllowed('192.0.2.8', ['192.0.2.7'])).toBe(false);
    expect(isIpAllowed('2001:db8::1', ['2001:db8::/32'])).toBe(true);
    expect(isIpAllowed(null, ['192.0.2.7'])).toBe(false);
  });

  it('puts the enrollment token in the URL fragment', () => {
    const link = new URL(enrollmentLink(ORIGIN, 'abc'));
    expect(link.search).toBe('');
    expect(link.hash).toBe('#token=abc');
  });
});

const suite = securityDbReady && process.env.DATABASE_URL_CONSOLE ? describe : describe.skip;

suite('Owner Console', () => {
  let t: TestApp;
  let app: NestExpressApplication;
  let auth: OwnerAuthService;
  let audit: OwnerAuditService;
  let consoleDb: ConsoleDatabase;
  let workspace: Workspace;
  let ownerEmail: string;
  let enrollmentToken: string;
  let originalPlanId: string;
  let planId: string;
  let exportDir: string;
  let exportFile: string;
  const exported: string[] = [];
  const first = new SoftAuthenticator(RP_ID, ORIGIN);
  const second = new SoftAuthenticator(RP_ID, ORIGIN);
  let backup = second;
  let session = { cookie: '', csrf: '' };

  const owner = <T>(fn: (tx: TenantTransaction) => Promise<T>) => withPlatformAccess(t.owner, fn);

  function call(method: Method, route: string, body?: object, as = session) {
    const req = request(app.getHttpServer())[method](`${BASE}${route}`).set('Origin', ORIGIN);
    if (as.cookie) req.set('Cookie', as.cookie);
    if (as.csrf) req.set('x-csrf-token', as.csrf);
    return body === undefined ? req : req.send(body);
  }
  const anon = { cookie: '', csrf: '' };
  const pub = (route: string, body: object) => call('post', route, body, anon);

  async function enroll(key: SoftAuthenticator, label: string, token = enrollmentToken) {
    const options = await pub('/auth/enrollment/options', { token });
    expect(options.status).toBe(200);
    return pub('/auth/enrollment/verify', {
      token,
      challengeId: options.body.challengeId,
      label,
      response: key.register(options.body.options),
    });
  }

  async function loginAttempt(key: SoftAuthenticator) {
    const options = await pub('/auth/login/options', { email: ownerEmail });
    expect(options.status).toBe(200);
    const body = {
      challengeId: options.body.challengeId,
      response: key.assert(options.body.options),
    };
    return {
      body,
      challenge: options.body.options.challenge as string,
      response: await pub('/auth/login/verify', body),
    };
  }

  async function login(key: SoftAuthenticator) {
    const { response } = await loginAttempt(key);
    expect(response.status).toBe(200);
    return { cookie: cookiePair(response), csrf: response.body.csrfToken as string };
  }

  async function reverify(key: SoftAuthenticator, as = session) {
    const options = await call('post', '/auth/reverify/options', undefined, as);
    expect(options.status).toBe(200);
    const verified = await call(
      'post',
      '/auth/reverify/verify',
      { challengeId: options.body.challengeId, response: key.assert(options.body.options) },
      as,
    );
    expect(verified.status).toBe(200);
  }

  /** The decision the running main API enforces. */
  const entitlement = (key: string) =>
    t.app.get(FeatureService).resolve(workspace.organizationId, key);

  function expectError(response: request.Response, status: number, code: string) {
    expect({ status: response.status, code: response.body.error?.code }).toEqual({ status, code });
  }

  const ws = (suffix = '') => `/workspaces/${workspace.organizationId}${suffix}`;

  beforeAll(async () => {
    exportDir = mkdtempSync(path.join(tmpdir(), 'owner-console-'));
    exportFile = path.join(exportDir, 'audit.jsonl');
    Object.assign(process.env, {
      FEATURE_CACHE_TTL_MS: '0',
      LOG_LEVEL: 'error',
      CONSOLE_WEB_ORIGIN: ORIGIN,
      CONSOLE_RP_ID: RP_ID,
      CONSOLE_COOKIE_SECURE: 'false',
      CONSOLE_IP_ALLOWLIST: '',
      CONSOLE_TRUST_PROXY_HOPS: '0',
      CONSOLE_PUBLIC_RATE_LIMIT: '1000',
      CONSOLE_RATE_LIMIT: '10000',
      CONSOLE_AUDIT_EXPORT_FILE: exportFile,
    });
    t = await bootTestApp();
    workspace = await createWorkspace(t, 'console', 'agency');

    const moduleRef = await Test.createTestingModule({ imports: [ConsoleModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
      bodyParser: false,
    });
    configureConsoleApp(app);
    await app.init();
    auth = app.get(OwnerAuthService);
    audit = app.get(OwnerAuditService);
    consoleDb = app.get(ConsoleDatabase);
    audit.useStream(
      new Writable({
        write(chunk: Buffer, _encoding, done) {
          exported.push(chunk.toString());
          done();
        },
      }),
    );

    // The owner is a singleton and the test database persists between runs.
    const existing = await t.owner.ownerAccount.findFirst();
    if (existing) {
      ownerEmail = existing.email;
      enrollmentToken = (await auth.resetKeysFromServer()).enrollmentToken;
    } else {
      ownerEmail = 'owner@scaleos.test';
      const created = await auth.createOwner({ email: ownerEmail, displayName: 'Test Owner' });
      expect(created.recoveryCodes).toHaveLength(10);
      enrollmentToken = created.enrollmentToken;
    }

    await owner(async (tx) => {
      const subscription = await tx.organizationSubscription.findFirstOrThrow({
        where: { organizationId: workspace.organizationId },
      });
      originalPlanId = subscription.planId;
      const rows = await tx.planFeature.findMany({ where: { planId: originalPlanId } });
      const plan = await tx.plan.create({
        data: {
          key: `console_test_${uniqueSuffix()}`,
          name: 'Console test plan',
          priceMonthly: '0',
          currency: 'INR',
          isActive: false,
          sortOrder: 1000,
          planFeatures: {
            create: rows.map((row) => ({
              featureId: row.featureId,
              enabled: row.enabled,
              limitValue: row.limitValue,
            })),
          },
        },
      });
      planId = plan.id;
      await tx.organizationSubscription.update({
        where: { id: subscription.id },
        data: { planId },
      });
    });
  }, 120_000);

  afterAll(async () => {
    if (t) {
      await owner(async (tx) => {
        await tx.feature.update({ where: { key: GLOBAL_FEATURE }, data: { globalEnabled: true } });
        if (planId) {
          await tx.organizationSubscription.updateMany({
            where: { planId },
            data: { planId: originalPlanId },
          });
          await tx.plan.delete({ where: { id: planId } });
        }
      });
    }
    if (auth) await auth.resetKeysFromServer();
    await app?.close();
    await t?.close();
    if (exportDir) rmSync(exportDir, { recursive: true, force: true });
  });

  // ------------------------------------------------------------ isolation

  it('console routes do not exist on the main API', async () => {
    for (const route of consoleRoutes()) {
      const response = await workspace.agent[route.method](concrete(route.path));
      expect(response.status, route.path).toBe(404);
    }
  });

  it('a customer session cannot reach the console under either cookie name', async () => {
    const login = await request(t.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: workspace.email, password: TEST_PASSWORD });
    const pair = cookiePair(login);
    const [name, token] = pair.split('=') as [string, string];
    expect(name).toBe(getAuthConfig().cookieName);
    for (const cookie of [pair, `scaleos_owner=${token}`]) {
      for (const route of consoleRoutes().filter((item) => !item.isPublic)) {
        const response = await request(app.getHttpServer())
          [route.method](concrete(route.path))
          .set('Origin', ORIGIN)
          .set('Cookie', cookie)
          .set('x-csrf-token', String(login.body.csrfToken ?? 'x'));
        expect(response.status, route.path).toBe(401);
      }
    }
  });

  it('the app and platform database logins cannot read owner tables', async () => {
    const tables = [
      'owner_accounts',
      'owner_credentials',
      'owner_enrollment_tokens',
      'owner_challenges',
      'owner_sessions',
      'owner_recovery_codes',
      'owner_audit_events',
    ];
    const platform = createPrismaClient({
      connectionString: process.env.DATABASE_URL_PLATFORM as string,
    });
    try {
      for (const table of tables) {
        for (const client of [t.appDb, platform]) {
          await expect(client.$queryRawUnsafe(`SELECT 1 FROM ${table} LIMIT 1`)).rejects.toThrow(
            /permission denied/,
          );
        }
      }
    } finally {
      await platform.$disconnect();
    }
  });

  it('the console database login cannot read customer content', async () => {
    for (const sql of [
      'SELECT name FROM clients LIMIT 1',
      'SELECT name FROM projects LIMIT 1',
      'SELECT * FROM finance_invoices LIMIT 1',
      'SELECT * FROM users LIMIT 1',
      'SELECT * FROM sessions LIMIT 1',
      'SELECT * FROM audit_events LIMIT 1',
      'SELECT user_id FROM organization_memberships LIMIT 1',
    ]) {
      await expect(
        consoleDb.run((tx) => tx.$queryRawUnsafe(sql)),
        sql,
      ).rejects.toThrow(/permission denied/);
    }
    await expect(
      consoleDb.run((tx) =>
        tx.$executeRawUnsafe(`UPDATE organizations SET name = name WHERE false`),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  // ------------------------------------------------------------ enrollment and login

  it('refuses a second owner, even when two commands race', async () => {
    const results = await Promise.allSettled([
      auth.createOwner({ email: 'second@scaleos.test', displayName: 'Second' }),
      auth.createOwner({ email: 'third@scaleos.test', displayName: 'Third' }),
    ]);
    for (const result of results) {
      expect(result.status).toBe('rejected');
      expect((result as PromiseRejectedResult).reason.status).toBe(409);
    }
    expect(await t.owner.ownerAccount.count()).toBe(1);
  });

  it('one key is not enough to sign in', async () => {
    const synced = await enroll(new SoftAuthenticator(RP_ID, ORIGIN, { synced: true }), 'Synced');
    expectError(synced, 422, 'PRECONDITION_FAILED');

    const added = await enroll(first, 'Primary');
    expect(added.body).toEqual({ keysAdded: 1, keysRequired: 2, complete: false });
    expectError((await loginAttempt(first)).response, 401, 'UNAUTHENTICATED');

    // Even a challenge bound to the owner is refused while enrollment is incomplete.
    const account = await t.owner.ownerAccount.findFirstOrThrow();
    const challengeId = randomUUID();
    const challenge = 'Y2hhbGxlbmdlLWZvci1vbmUta2V5LXRlc3Q';
    await t.owner.ownerChallenge.create({
      data: {
        id: challengeId,
        ownerId: account.id,
        purpose: 'login',
        challenge,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    expectError(
      await pub('/auth/login/verify', { challengeId, response: first.assert({ challenge }) }),
      401,
      'UNAUTHENTICATED',
    );
  });

  it('a failed enrollment uses up its challenge, and concurrent enrollments stop at two keys', async () => {
    const options = await pub('/auth/enrollment/options', { token: enrollmentToken });
    const base = { token: enrollmentToken, challengeId: options.body.challengeId, label: 'Backup' };
    const wrong = second.register({ challenge: 'd3Jvbmc' });
    expect((await pub('/auth/enrollment/verify', { ...base, response: wrong })).status).toBe(401);
    const retry = second.register(options.body.options);
    expect((await pub('/auth/enrollment/verify', { ...base, response: retry })).status).toBe(401);

    const attempts = await Promise.all(
      [second, new SoftAuthenticator(RP_ID, ORIGIN)].map(async (key) => {
        const next = await pub('/auth/enrollment/options', { token: enrollmentToken });
        return {
          key,
          body: {
            token: enrollmentToken,
            challengeId: next.body.challengeId,
            label: 'Backup',
            response: key.register(next.body.options),
          },
        };
      }),
    );
    const results = await Promise.all(
      attempts.map((attempt) => pub('/auth/enrollment/verify', attempt.body)),
    );
    expect(results.map((result) => result.status).sort()).toEqual([200, 401]);
    backup = (attempts[results[0]?.status === 200 ? 0 : 1] as { key: SoftAuthenticator }).key;
    expect(await t.owner.ownerCredential.count({ where: { revokedAt: null } })).toBe(2);
  });

  it('signs in with a strict cookie and refuses a replayed challenge', async () => {
    const { body, response, challenge } = await loginAttempt(first);
    expect(response.status).toBe(200);
    expect(response.body.token).toBeUndefined();
    const cookie = (response.headers['set-cookie'] as unknown as string[])[0] ?? '';
    expect(cookie).toMatch(/^scaleos_owner=/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toContain('Domain');
    session = { cookie: cookiePair(response), csrf: response.body.csrfToken };

    // A fresh, valid signature over the same challenge is still refused.
    const replay = await pub('/auth/login/verify', {
      challengeId: body.challengeId,
      response: first.assert({ challenge }),
    });
    expectError(replay, 401, 'UNAUTHENTICATED');

    const options = await pub('/auth/login/options', { email: ownerEmail });
    const phished = await pub('/auth/login/verify', {
      challengeId: options.body.challengeId,
      response: first.assert(options.body.options, 'https://evil.example'),
    });
    expectError(phished, 401, 'UNAUTHENTICATED');
  });

  it('the owner session does not work on the main API', async () => {
    const token = session.cookie.split('=')[1];
    const response = await request(t.app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', `${getAuthConfig().cookieName}=${token}`);
    expect(response.status).toBe(401);
  });

  it('enforces origin, CSRF, validation, headers, allowlist and rate limits', async () => {
    const current = await call('get', '/auth/session');
    expect(current.status).toBe(200);
    expect(current.headers['cache-control']).toBe('no-store');
    expect(current.headers['x-content-type-options']).toBe('nosniff');
    expect(current.headers['content-security-policy']).toContain("default-src 'none'");
    expect(current.headers['x-powered-by']).toBeUndefined();
    expect(current.headers['access-control-allow-origin']).toBeUndefined();

    const server = app.getHttpServer();
    expect(
      (await request(server).post(`${BASE}/auth/login/options`).send({ email: ownerEmail })).status,
    ).toBe(403);
    expect(
      (
        await pub('/auth/login/options', { email: ownerEmail }).set(
          'Origin',
          'http://localhost:3000',
        )
      ).status,
    ).toBe(403);
    expect((await call('get', '/features').set('Origin', 'https://evil.example')).status).toBe(403);
    expect((await call('get', '/features').set('Sec-Fetch-Site', 'same-site')).status).toBe(403);
    expectError(
      await call('post', '/auth/logout', undefined, { ...session, csrf: '' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', '/auth/logout', undefined, { ...session, csrf: 'wrong' }),
      403,
      'FORBIDDEN',
    );

    expectError(await call('get', '/features?extra=1'), 400, 'VALIDATION_FAILED');
    expectError(await call('get', '/workspaces/not-an-id'), 400, 'VALIDATION_FAILED');
    expectError(await call('post', '/auth/logout', { extra: true }), 400, 'VALIDATION_FAILED');
    expectError(await pub('/auth/login/options', { email: 'nope' }), 400, 'VALIDATION_FAILED');

    process.env.CONSOLE_IP_ALLOWLIST = '192.0.2.0/24';
    try {
      expectError(await call('get', '/features'), 403, 'FORBIDDEN');
      expectError(await call('get', '/missing'), 403, 'FORBIDDEN');
      process.env.CONSOLE_IP_ALLOWLIST = '127.0.0.0/8,::1';
      expect((await call('get', '/features')).status).toBe(200);
    } finally {
      process.env.CONSOLE_IP_ALLOWLIST = '';
    }

    process.env.CONSOLE_PUBLIC_RATE_LIMIT = '3';
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 4; i += 1) statuses.push((await call('get', '/health')).status);
      expect(statuses).toEqual([200, 200, 200, 429]);
    } finally {
      process.env.CONSOLE_PUBLIC_RATE_LIMIT = '1000';
    }
  });

  // ------------------------------------------------------------ controls

  it('risky actions need a fresh key touch after login', async () => {
    const row = await t.owner.ownerSession.findUniqueOrThrow({
      where: { tokenHash: hashToken(session.cookie.split('=')[1] as string) },
    });
    expect(row.reverifiedAt).toBeNull();
    expectError(await call('post', ws('/suspend'), { reason: 'Test' }), 403, 'REVERIFY_REQUIRED');
    expectError(
      await call('post', '/security/recovery-codes/regenerate'),
      403,
      'REVERIFY_REQUIRED',
    );

    // A challenge issued to another session cannot re-verify this one.
    const other = await login(backup);
    const foreign = await call('post', '/auth/reverify/options', undefined, other);
    expectError(
      await call('post', '/auth/reverify/verify', {
        challengeId: foreign.body.challengeId,
        response: first.assert(foreign.body.options),
      }),
      403,
      'FORBIDDEN',
    );
    await reverify(first);

    await t.owner.ownerSession.update({
      where: { id: row.id },
      data: { reverifiedAt: new Date(Date.now() - 60 * 60_000) },
    });
    expectError(await call('post', ws('/suspend'), { reason: 'Test' }), 403, 'REVERIFY_REQUIRED');
    await reverify(first);
  });

  it('global off takes effect in the main API and beats an override', async () => {
    const route = `/features/${GLOBAL_FEATURE}/global`;
    expect((await call('put', ws(`/overrides/${GLOBAL_FEATURE}`), { enabled: true })).status).toBe(
      200,
    );
    expect((await workspace.agent.get(GLOBAL_ROUTE)).status).toBe(200);
    try {
      const off = await call('put', route, { enabled: false, reason: 'Console test' });
      expect(off.status).toBe(200);
      expect(off.body.feature.globalEnabled).toBe(false);
      expectError(await workspace.agent.get(GLOBAL_ROUTE), 403, 'FEATURE_NOT_ENTITLED');
      expect(await entitlement(GLOBAL_FEATURE)).toMatchObject({
        enabled: false,
        source: 'global_off',
      });
      const detail = await call('get', ws());
      expect(
        detail.body.features.find((item: { key: string }) => item.key === GLOBAL_FEATURE).effective,
      ).toMatchObject({ enabled: false, source: 'global_off' });
    } finally {
      expect(
        (await call('put', route, { enabled: true, reason: 'Console test done' })).status,
      ).toBe(200);
    }
    expect((await workspace.agent.get(GLOBAL_ROUTE)).status).toBe(200);
    expect((await call('delete', ws(`/overrides/${GLOBAL_FEATURE}`))).status).toBe(200);
  });

  it('plan toggles and limits take effect in the main API', async () => {
    const feature = FEATURES.governanceDepartmentsTeams;
    const route = `/plans/${planId}/features`;
    expect((await call('put', `${route}/${feature}`, { enabled: false })).status).toBe(200);
    expectError(await workspace.agent.get('/api/v1/departments'), 403, 'FEATURE_NOT_ENTITLED');

    expect((await call('put', `${route}/${LIMITS.activeProjects}`, { limitValue: 0 })).status).toBe(
      200,
    );
    expect(await entitlement(LIMITS.activeProjects)).toMatchObject({ limit: 0, source: 'plan' });
    expectError(
      await workspace.agent.post('/api/v1/projects').send({ name: 'Blocked' }),
      403,
      'LIMIT_REACHED',
    );
    expectError(
      await call('put', `${route}/${LIMITS.activeProjects}`, { limitValue: -1 }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('put', `${route}/${feature}`, { enabled: true, limitValue: 3 }),
      400,
      'VALIDATION_FAILED',
    );

    const plans = await call('get', '/plans');
    const plan = plans.body.items.find((item: { id: string }) => item.id === planId);
    expect(plan.workspaces).toBe(1);
    expect(plan.features.find((item: { key: string }) => item.key === feature).enabled).toBe(false);
  });

  it('workspace overrides and limits apply, expire and can be removed', async () => {
    const feature = FEATURES.governanceDepartmentsTeams;
    const route = ws(`/overrides/${feature}`);
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    expect((await call('put', route, { enabled: true, expiresAt })).status).toBe(200);
    expect((await workspace.agent.get('/api/v1/departments')).status).toBe(200);

    const past = new Date(Date.now() - 60_000);
    expectError(
      await call('put', route, { enabled: true, expiresAt: past.toISOString() }),
      400,
      'VALIDATION_FAILED',
    );
    await owner((tx) =>
      tx.organizationFeatureEntitlement.updateMany({
        where: { organizationId: workspace.organizationId },
        data: { expiresAt: past },
      }),
    );
    expectError(await workspace.agent.get('/api/v1/departments'), 403, 'FEATURE_NOT_ENTITLED');
    const detail = await call('get', ws());
    const row = detail.body.features.find((item: { key: string }) => item.key === feature);
    expect(row.override.expired).toBe(true);
    expect(row.effective.source).toBe('plan');

    expect((await call('put', route, { enabled: true })).status).toBe(200);
    expect((await call('delete', route)).status).toBe(200);
    expectError(await workspace.agent.get('/api/v1/departments'), 403, 'FEATURE_NOT_ENTITLED');
    expectError(await call('delete', route), 404, 'NOT_FOUND');

    const limit = ws(`/overrides/${LIMITS.activeProjects}`);
    expect((await call('put', limit, { limitValue: 5 })).status).toBe(200);
    expect(await entitlement(LIMITS.activeProjects)).toMatchObject({
      limit: 5,
      source: 'workspace',
    });
    expect(
      (await workspace.agent.post('/api/v1/projects').send({ name: 'Allowed' })).status,
    ).toBeLessThan(300);
    expect((await call('get', ws())).body.usage).toEqual({
      activeMembers: 1,
      activeProjects: 1,
      activeClients: 0,
    });
  });

  it('lists workspaces and assigns a plan', async () => {
    const detail = await call('get', ws());
    const list = await call(
      'get',
      `/workspaces?q=${encodeURIComponent(detail.body.workspace.slug)}`,
    );
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ id: workspace.organizationId, activeMembers: 1 });
    expect(JSON.stringify(list.body)).not.toContain(workspace.email);
    const wildcard = await call(
      'get',
      `/workspaces?q=${encodeURIComponent(`%${uniqueSuffix()}%`)}`,
    );
    expect(wildcard.body.total).toBe(0);

    expectError(await call('put', ws('/plan'), { planId }), 400, 'VALIDATION_FAILED');
    expect((await call('put', ws('/plan'), { planId: originalPlanId })).status).toBe(200);
    expect((await workspace.agent.get('/api/v1/departments')).status).toBe(200);
  });

  it('suspending blocks the workspace and is visible in its audit log', async () => {
    const current = () => workspace.agent.get('/api/v1/organizations/current');
    expect((await call('post', ws('/suspend'), { reason: 'Console test' })).status).toBe(200);
    expectError(await current(), 403, 'ORGANIZATION_SUSPENDED');
    expectError(await call('post', ws('/suspend'), { reason: 'Again' }), 409, 'CONFLICT');
    const events = await owner((tx) =>
      tx.auditEvent.findMany({
        where: {
          organizationId: workspace.organizationId,
          action: 'platform.organization.suspended',
        },
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorType: 'platform_admin', actorIp: null });

    expect((await call('post', ws('/restore'), { reason: 'Console test done' })).status).toBe(200);
    expect((await current()).status).toBe(200);
  });

  // ------------------------------------------------------------ keys, recovery, audit

  it('manages keys and never drops below two, even under concurrency', async () => {
    const keys = await call('get', '/security/keys');
    const active = keys.body.items.filter((key: { revokedAt: string | null }) => !key.revokedAt);
    expectError(await call('delete', `/security/keys/${active[0].id}`), 422, 'PRECONDITION_FAILED');

    const third = new SoftAuthenticator(RP_ID, ORIGIN);
    const options = await call('post', '/security/keys/options');
    const added = await call('post', '/security/keys/verify', {
      challengeId: options.body.challengeId,
      label: 'Spare',
      response: third.register(options.body.options),
    });
    expect(added.status).toBe(201);
    const backupRow = await t.owner.ownerCredential.findUniqueOrThrow({
      where: { credentialId: backup.id },
    });
    const results = await Promise.all([
      call('delete', `/security/keys/${added.body.id}`),
      call('delete', `/security/keys/${backupRow.id}`),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 422]);
    expect(await t.owner.ownerCredential.count({ where: { revokedAt: null } })).toBe(2);
    expect((await call('get', '/security/sessions')).body.items).toHaveLength(1);
  });

  it('every control change is audited, exported, chained and immutable', async () => {
    const list = await call('get', '/audit?limit=100');
    expect(list.status).toBe(200);
    const actions = new Set(list.body.items.map((item: { action: string }) => item.action));
    for (const action of [
      'owner.login',
      'owner.reverified',
      'feature.global_changed',
      'plan.feature_changed',
      'workspace.override_set',
      'workspace.override_removed',
      'workspace.plan_changed',
      'workspace.suspended',
      'workspace.restored',
      'owner.key_revoked',
    ]) {
      expect(actions.has(action), action).toBe(true);
    }
    const verified = await call('get', '/audit/verify');
    expect(verified.body).toMatchObject({ ok: true, brokenAt: null });

    const lines = readFileSync(exportFile, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(exported.length);
    const last = JSON.parse(lines.at(-1) as string);
    expect(last).toMatchObject({ kind: 'owner_audit', hash: verified.body.headHash });
    expect(last.ipAddress).toBeUndefined();

    const before = exported.length;
    await expect(
      consoleDb.run(async (tx) => {
        await audit.record({ ownerId: null, action: 'test.rolled_back' }, tx);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(exported).toHaveLength(before);

    await expect(
      consoleDb.run((tx) => tx.$executeRaw`UPDATE owner_audit_events SET action = 'x'`),
    ).rejects.toThrow(/permission denied/);
    await expect(t.owner.$executeRaw`UPDATE owner_audit_events SET action = 'x'`).rejects.toThrow(
      /append-only/,
    );
    await expect(t.owner.$executeRaw`DELETE FROM owner_audit_events`).rejects.toThrow(
      /append-only/,
    );
    await expect(t.owner.$executeRaw`TRUNCATE owner_audit_events`).rejects.toThrow(/append-only/);
  });

  it('a recovery code works once and revokes every key and session', async () => {
    const regenerated = await call('post', '/security/recovery-codes/regenerate');
    const code = regenerated.body.recoveryCodes[0] as string;
    expect((await call('get', '/security/recovery-codes')).body.remaining).toBe(10);
    expectError(
      await pub('/auth/recover', { email: ownerEmail, code: 'AAAA-AAAA-AAAA-AAAA' }),
      401,
      'UNAUTHENTICATED',
    );

    const recovered = await pub('/auth/recover', { email: ownerEmail, code: code.toLowerCase() });
    expect(recovered.status).toBe(200);
    expect(recovered.body.remainingCodes).toBe(9);
    expect((await call('get', '/auth/session')).status).toBe(401);
    expectError(await pub('/auth/recover', { email: ownerEmail, code }), 401, 'UNAUTHENTICATED');

    const a = new SoftAuthenticator(RP_ID, ORIGIN);
    const b = new SoftAuthenticator(RP_ID, ORIGIN);
    await enroll(a, 'New primary', recovered.body.enrollmentToken);
    await enroll(b, 'New backup', recovered.body.enrollmentToken);
    session = await login(a);
    expect((await call('post', '/auth/logout')).status).toBe(200);
    expect((await call('get', '/auth/session')).status).toBe(401);

    const idle = await login(b);
    await t.owner.ownerSession.update({
      where: { tokenHash: hashToken(idle.cookie.split('=')[1] as string) },
      data: { lastUsedAt: new Date(Date.now() - 2 * 3_600_000) },
    });
    expect((await call('get', '/auth/session', undefined, idle)).status).toBe(401);
  });
});
