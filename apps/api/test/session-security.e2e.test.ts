import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withPlatformAccess } from '@scaleon/database';
import {
  TEST_PASSWORD,
  bootTestApp,
  createWorkspace,
  securityDbReady,
  syncCsrf,
  type TestApp,
  type Workspace,
} from './helpers';

const suite = securityDbReady ? describe : describe.skip;

function setCookieHeader(response: { headers: Record<string, unknown> }): string[] {
  const value = response.headers['set-cookie'];
  return Array.isArray(value) ? (value as string[]) : typeof value === 'string' ? [value] : [];
}

suite('Session security', () => {
  let t: TestApp;
  let ws: Workspace;

  beforeAll(async () => {
    t = await bootTestApp();
    ws = await createWorkspace(t, 'session');
  }, 120_000);

  afterAll(async () => {
    process.env.AUTH_COOKIE_SECURE = 'false';
    await t?.close();
  });

  describe('CSRF', () => {
    it('state-changing requests need the session token; reads do not', async () => {
      const bare = t.agent();
      await bare
        .post('/api/v1/auth/login')
        .send({ email: ws.email, password: TEST_PASSWORD })
        .expect(200);
      expect((await bare.get('/api/v1/projects')).status).toBe(200);

      const missing = await bare.post('/api/v1/projects').send({ name: 'No token' });
      expect(missing.status).toBe(403);
      expect(missing.body.error.message).toMatch(/security token/);

      const wrong = await bare
        .post('/api/v1/projects')
        .set('x-csrf-token', 'not-the-token')
        .send({ name: 'Wrong token' });
      expect(wrong.status).toBe(403);

      await syncCsrf(bare);
      expect(
        (await bare.post('/api/v1/projects').send({ name: 'With token' })).status,
      ).toBeLessThan(300);
    });

    it('a token from one session does not work on another', async () => {
      const first = t.agent();
      const login = await first
        .post('/api/v1/auth/login')
        .send({ email: ws.email, password: TEST_PASSWORD });
      expect(typeof login.body.csrfToken).toBe('string');
      const second = t.agent();
      await second.post('/api/v1/auth/login').send({ email: ws.email, password: TEST_PASSWORD });
      const crossed = await second
        .post('/api/v1/projects')
        .set('x-csrf-token', login.body.csrfToken as string)
        .send({ name: 'Crossed' });
      expect(crossed.status).toBe(403);
    });

    it('a foreign Origin is refused even with a valid token', async () => {
      const response = await ws.agent
        .post('/api/v1/projects')
        .set('origin', 'https://evil.example')
        .send({ name: 'Cross site' });
      expect(response.status).toBe(403);
    });
  });

  describe('cookies and sessions', () => {
    it('the session cookie is HttpOnly, SameSite=Lax and Path=/', async () => {
      const response = await t
        .agent()
        .post('/api/v1/auth/login')
        .send({ email: ws.email, password: TEST_PASSWORD });
      const cookie = setCookieHeader(response).find((value) =>
        value.startsWith('scaleon_session='),
      );
      expect(cookie).toBeDefined();
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Path=\//);
    });

    it('over HTTPS the cookie is Secure and uses the __Host- prefix', async () => {
      process.env.AUTH_COOKIE_SECURE = 'true';
      try {
        const response = await t
          .agent()
          .post('/api/v1/auth/login')
          .send({ email: ws.email, password: TEST_PASSWORD });
        const cookie = setCookieHeader(response).find((value) =>
          value.startsWith('__Host-scaleon_session='),
        );
        expect(cookie).toBeDefined();
        expect(cookie).toMatch(/;\s*Secure/i);
        expect(cookie).not.toMatch(/Domain=/i);
      } finally {
        process.env.AUTH_COOKIE_SECURE = 'false';
      }
    });

    it('lists sessions without secrets and revokes another session', async () => {
      const other = t.agent();
      await other.post('/api/v1/auth/login').send({ email: ws.email, password: TEST_PASSWORD });
      expect((await other.get('/api/v1/auth/me')).status).toBe(200);

      const list = await ws.agent.get('/api/v1/auth/sessions');
      expect(list.status).toBe(200);
      const text = JSON.stringify(list.body);
      expect(text).not.toMatch(/tokenHash|token_hash|passwordHash/);
      const items = (list.body.items ?? list.body.sessions ?? []) as Array<{
        id: string;
        current?: boolean;
        isCurrent?: boolean;
      }>;
      const target = items.find((item) => !(item.current ?? item.isCurrent));
      expect(target).toBeDefined();

      const revoked = await ws.agent.delete(`/api/v1/auth/sessions/${target!.id}`);
      expect(revoked.status).toBeLessThan(300);
      const reasons = await withPlatformAccess(t.owner, (tx) =>
        tx.session.findMany({ where: { id: target!.id }, select: { revokedAt: true } }),
      );
      expect(reasons[0]?.revokedAt).not.toBeNull();
    });

    it('an idle session expires and is revoked', async () => {
      const idle = t.agent();
      await idle.post('/api/v1/auth/login').send({ email: ws.email, password: TEST_PASSWORD });
      const me = await idle.get('/api/v1/auth/me');
      expect(me.status).toBe(200);
      const sessions = await withPlatformAccess(t.owner, (tx) =>
        tx.session.findMany({
          where: { userId: ws.userId, revokedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 1,
        }),
      );
      await withPlatformAccess(t.owner, (tx) =>
        tx.session.update({
          where: { id: sessions[0]!.id },
          data: { lastUsedAt: new Date(Date.now() - 13 * 3_600_000) },
        }),
      );
      expect((await idle.get('/api/v1/auth/me')).status).toBe(401);
      const row = await withPlatformAccess(t.owner, (tx) =>
        tx.session.findUniqueOrThrow({ where: { id: sessions[0]!.id } }),
      );
      expect(row.revokeReason).toBe('idle_timeout');
    });
  });

  describe('responses and headers', () => {
    it('never returns password or token hashes', async () => {
      const me = await ws.agent.get('/api/v1/auth/me');
      expect(JSON.stringify(me.body)).not.toMatch(
        /passwordHash|tokenHash|password_hash|token_hash/,
      );
    });

    it('sends security headers', async () => {
      const response = await ws.agent.get('/api/v1/auth/me');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['strict-transport-security']).toMatch(/max-age=/);
      expect(response.headers['content-security-policy']).toMatch(/default-src 'self'/);
      expect(response.headers['x-powered-by']).toBeUndefined();
    });
  });

  describe('rate limits', () => {
    it('repeated logins are throttled', async () => {
      const server = t.app.getHttpServer();
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const response = await request(server)
          .post('/api/v1/auth/login')
          .send({ email: `nobody-${attempt}@scaleon.test`, password: 'Wrong-Passw0rd' });
        statuses.push(response.status);
      }
      expect(statuses).toContain(429);
    });
  });
});
