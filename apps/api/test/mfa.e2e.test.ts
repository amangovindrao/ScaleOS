import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getStorageToken } from '@nestjs/throttler';
import { withPlatformAccess } from '@scaleos/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { hashToken } from '../src/auth/crypto';
import { base32Decode, hotp, totpStep } from '../src/auth/totp';
import {
  TEST_PASSWORD,
  bootTestApp,
  securityDbReady,
  syncCsrf,
  uniqueSuffix,
  type Agent,
  type TestApp,
} from './helpers';
import { SoftAuthenticator } from './soft-authenticator';

const suite = securityDbReady ? describe : describe.skip;
const ORIGIN = 'http://localhost:3000';
const WRONG_PASSWORD = 'Wr0ng-Passw0rd!';

interface Account {
  agent: Agent;
  email: string;
  userId: string;
}
interface MfaAccount extends Account {
  secret: string;
  recoveryCodes: string[];
}

const codeAt = (secret: string, offset = 0) => hotp(base32Decode(secret), totpStep() + offset);

function wrongCode(secret: string): string {
  const valid = new Set([-2, -1, 0, 1, 2].map((offset) => codeAt(secret, offset)));
  for (let n = 0; ; n += 1) {
    const candidate = String(n).padStart(6, '0');
    if (!valid.has(candidate)) return candidate;
  }
}

suite('MFA and passkeys', () => {
  let t: TestApp;
  let uploadDir: string;

  /** The per-IP throttle is tested on its own; other tests exercise the DB-backed limits. */
  function resetThrottle() {
    const storage = t.app.get<{
      storage: Map<string, unknown>;
      hitExpirations?: Map<string, unknown>;
    }>(getStorageToken());
    storage.storage.clear();
    storage.hitExpirations?.clear();
  }

  async function register(label: string): Promise<Account> {
    const agent = t.agent();
    const email = `${label}-${uniqueSuffix()}@scaleos.test`;
    const res = await agent
      .post('/api/v1/auth/register')
      .send({ firstName: 'Mfa', lastName: 'Tester', email, password: TEST_PASSWORD });
    expect(res.status).toBe(201);
    await syncCsrf(agent);
    return { agent, email, userId: res.body.user.id as string };
  }

  const login = (email: string, password = TEST_PASSWORD, agent = t.agent()) =>
    agent.post('/api/v1/auth/login').send({ email, password });

  async function enableMfa(account: Account): Promise<MfaAccount> {
    const enroll = await account.agent
      .post('/api/v1/auth/mfa/enroll')
      .send({ password: TEST_PASSWORD });
    expect(enroll.status).toBe(200);
    const secret = enroll.body.secret as string;
    const enabled = await account.agent
      .post('/api/v1/auth/mfa/enable')
      .send({ code: codeAt(secret) });
    expect(enabled.status).toBe(200);
    return { ...account, secret, recoveryCodes: enabled.body.recoveryCodes as string[] };
  }

  /** Lets a test use another valid code without waiting 30 seconds. */
  async function freshCode(account: MfaAccount): Promise<string> {
    await t.owner.userMfa.update({
      where: { userId: account.userId },
      data: { lastUsedStep: BigInt(totpStep() - 5) },
    });
    return codeAt(account.secret);
  }

  async function challenge(account: Account, password = TEST_PASSWORD): Promise<string> {
    const res = await login(account.email, password);
    expect(res.status).toBe(200);
    expect(res.body.mfaRequired).toBe(true);
    return res.body.mfaToken as string;
  }

  const verify = (mfaToken: string, code: string, agent = t.agent()) =>
    agent.post('/api/v1/auth/mfa/verify').send({ mfaToken, code });

  async function auditActions(userId: string): Promise<string[]> {
    const rows = await withPlatformAccess(t.owner, (tx) =>
      tx.auditEvent.findMany({ where: { actorUserId: userId }, select: { action: true } }),
    );
    return rows.map((row) => row.action);
  }

  async function addPasskey(account: Account, code?: string) {
    const key = new SoftAuthenticator('localhost', ORIGIN);
    const start = await account.agent
      .post('/api/v1/auth/passkeys/register/options')
      .send({ password: TEST_PASSWORD, ...(code ? { code } : {}) });
    expect(start.status).toBe(200);
    expect(start.body.options.authenticatorSelection).toMatchObject({
      residentKey: 'required',
      userVerification: 'required',
    });
    const body = {
      challengeId: start.body.challengeId as string,
      name: 'Test key',
      response: key.register(start.body.options),
    };
    const done = await account.agent.post('/api/v1/auth/passkeys/register/verify').send(body);
    expect(done.status).toBe(201);
    return { key, id: done.body.passkey.id as string, body };
  }

  async function passkeyOptions() {
    const res = await t.agent().post('/api/v1/auth/passkeys/login/options').send({});
    expect(res.status).toBe(200);
    return res.body as {
      challengeId: string;
      options: { challenge: string; userVerification: string; allowCredentials?: unknown[] };
    };
  }

  beforeAll(async () => {
    if (!process.env.APP_ENCRYPTION_KEY) {
      process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    }
    uploadDir = mkdtempSync(join(tmpdir(), 'scaleos-mfa-'));
    process.env.UPLOAD_DIR = uploadDir;
    process.env.APP_WEB_URL = ORIGIN;
    process.env.WEBAUTHN_RP_ID = '';
    process.env.MFA_CHALLENGE_MAX_ATTEMPTS = '5';
    process.env.MFA_USER_MAX_ATTEMPTS = '10';
    t = await bootTestApp();
  }, 120_000);

  beforeEach(() => resetThrottle());

  afterAll(async () => {
    await t?.close();
    if (uploadDir) rmSync(uploadDir, { recursive: true, force: true });
  });

  describe('TOTP', () => {
    it('leaves password login unchanged for users without MFA', async () => {
      const account = await register('plain');
      // A started but unconfirmed enrolment changes nothing.
      await account.agent
        .post('/api/v1/auth/mfa/enroll')
        .send({ password: TEST_PASSWORD })
        .expect(200);
      const res = await login(account.email);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(['activeOrganizationId', 'csrfToken', 'user']);
      expect(res.headers['set-cookie']).toBeDefined();
    });

    it('requires the current password to enrol and stores secrets protected', async () => {
      const account = await register('enrol');
      const wrong = await account.agent
        .post('/api/v1/auth/mfa/enroll')
        .send({ password: WRONG_PASSWORD });
      expect(wrong.status).toBe(400);
      expect(wrong.body.error.details[0].path).toBe('password');
      expect(await t.owner.userMfa.findUnique({ where: { userId: account.userId } })).toBeNull();

      const other = t.agent();
      await login(account.email, TEST_PASSWORD, other).expect(200);
      await syncCsrf(other);

      const enroll = await account.agent
        .post('/api/v1/auth/mfa/enroll')
        .send({ password: TEST_PASSWORD });
      const secret = enroll.body.secret as string;
      expect(enroll.body.otpauthUrl).toContain(`secret=${secret}`);
      // Another session cannot confirm this enrolment.
      expect(
        (await other.post('/api/v1/auth/mfa/enable').send({ code: codeAt(secret) })).status,
      ).toBe(400);
      expect(
        (await account.agent.post('/api/v1/auth/mfa/enable').send({ code: wrongCode(secret) }))
          .status,
      ).toBe(400);

      const enabled = await account.agent
        .post('/api/v1/auth/mfa/enable')
        .send({ code: codeAt(secret) });
      expect(enabled.status).toBe(200);
      expect(enabled.body.revokedSessions).toBe(1);
      expect(enabled.body.recoveryCodes).toHaveLength(10);
      expect((await other.get('/api/v1/auth/me')).status).toBe(401);

      const row = await t.owner.userMfa.findUniqueOrThrow({ where: { userId: account.userId } });
      expect(row.secretEncrypted).toMatch(/^v1\./);
      expect(row.secretEncrypted).not.toContain(secret);
      const codes = await t.owner.userMfaRecoveryCode.findMany({
        where: { userId: account.userId },
      });
      expect(JSON.stringify(codes)).not.toContain(enabled.body.recoveryCodes[0]);

      const status = await account.agent.get('/api/v1/auth/mfa');
      expect(status.body).toMatchObject({ enabled: true, recoveryCodesRemaining: 10 });
      expect(JSON.stringify(status.body)).not.toContain(secret);
      expect(await auditActions(account.userId)).toEqual(
        expect.arrayContaining(['auth.mfa.enrollment_started', 'auth.mfa.enabled']),
      );
      expect(
        (await account.agent.post('/api/v1/auth/mfa/enroll').send({ password: TEST_PASSWORD }))
          .status,
      ).toBe(409);
    });

    it('exchanges a single-use token and code for a session, and refuses replays', async () => {
      const account = await enableMfa(await register('login'));
      expect((await login(account.email, WRONG_PASSWORD)).status).toBe(401);

      const first = await login(account.email);
      expect(first.status).toBe(200);
      expect(first.headers['set-cookie']).toBeUndefined();
      expect(Object.keys(first.body).sort()).toEqual(['methods', 'mfaRequired', 'mfaToken']);
      expect(first.body.methods).toEqual(['totp', 'recovery_code']);
      const token = first.body.mfaToken as string;
      const stored = await t.owner.mfaLoginChallenge.findMany({
        where: { userId: account.userId },
      });
      expect(stored[0]?.tokenHash).toBe(hashToken(token));

      // The internal password-only path refuses too.
      await expect(
        t.app
          .get(AuthService)
          .login(
            { email: account.email, password: TEST_PASSWORD },
            { ip: null, userAgent: null, requestId: null },
          ),
      ).rejects.toThrow();

      const code = await freshCode(account);
      const agent = t.agent();
      const ok = await verify(token, code, agent);
      expect(ok.status).toBe(200);
      expect(ok.body.user.id).toBe(account.userId);
      expect(typeof ok.body.csrfToken).toBe('string');
      expect((await agent.get('/api/v1/auth/me')).status).toBe(200);

      const second = await challenge(account);
      expect((await verify(second, code)).status).toBe(401); // same TOTP code
      expect((await verify(token, await freshCode(account))).status).toBe(401); // same token
    });

    it('accepts each recovery code once', async () => {
      const account = await enableMfa(await register('recovery'));
      const code = account.recoveryCodes[0]!;
      expect((await verify(await challenge(account), code.toUpperCase())).status).toBe(200);
      expect((await verify(await challenge(account), code)).status).toBe(401);
      expect((await account.agent.get('/api/v1/auth/mfa')).body.recoveryCodesRemaining).toBe(9);
      expect(await auditActions(account.userId)).toContain('auth.mfa.recovery_code_used');

      const renewed = await account.agent
        .post('/api/v1/auth/mfa/recovery-codes')
        .send({ password: TEST_PASSWORD, code: await freshCode(account) });
      expect(renewed.status).toBe(200);
      expect((await verify(await challenge(account), account.recoveryCodes[1]!)).status).toBe(401);
      expect(await auditActions(account.userId)).toContain('auth.mfa.recovery_codes_regenerated');
    });

    it('lets only one of two parallel uses of a token succeed', async () => {
      const account = await enableMfa(await register('race'));
      const token = await challenge(account);
      const results = await Promise.all([
        verify(token, account.recoveryCodes[0]!),
        verify(token, account.recoveryCodes[1]!),
      ]);
      expect(results.map((res) => res.status).sort()).toEqual([200, 401]);
    });

    it('caps attempts per challenge and across challenges', async () => {
      const account = await enableMfa(await register('lockout'));
      const bad = wrongCode(account.secret);

      const first = await challenge(account);
      for (let i = 0; i < 4; i += 1) expect((await verify(first, bad)).status).toBe(401);
      const fifth = await verify(first, bad);
      expect(fifth.status).toBe(401);
      expect(fifth.body.error.details[0].path).toBe('mfaToken');
      expect((await verify(first, await freshCode(account))).status).toBe(401);

      const second = await challenge(account);
      for (let i = 0; i < 4; i += 1) expect((await verify(second, bad)).status).toBe(401);
      const tenth = await verify(second, bad);
      expect(tenth.status).toBe(429);
      expect(tenth.body.error.message).toMatch(/Too many failed attempts/);

      const lock = await t.owner.userAuthLockout.findUniqueOrThrow({
        where: { userId_scope: { userId: account.userId, scope: 'mfa' } },
      });
      expect(lock.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
      expect((await login(account.email)).status).toBe(429);
      expect(await auditActions(account.userId)).toContain('auth.mfa.locked');

      await t.owner.userAuthLockout.update({
        where: { userId_scope: { userId: account.userId, scope: 'mfa' } },
        data: { lockedUntil: new Date(Date.now() - 1000) },
      });
      expect((await verify(await challenge(account), await freshCode(account))).status).toBe(200);
    });

    it('refuses an expired challenge', async () => {
      const account = await enableMfa(await register('expired'));
      const token = await challenge(account);
      await t.owner.mfaLoginChallenge.updateMany({
        where: { userId: account.userId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect((await verify(token, await freshCode(account))).status).toBe(401);
    });

    it('keeps MFA after a password reset and voids pending challenges', async () => {
      const account = await enableMfa(await register('reset'));
      const pending = await challenge(account);
      const forgot = await t
        .agent()
        .post('/api/v1/auth/forgot-password')
        .send({ email: account.email });
      const next = 'N3w-Str0ng-Passw0rd!';
      const reset = await t
        .agent()
        .post('/api/v1/auth/reset-password')
        .send({ token: forgot.body.devResetToken, password: next });
      expect(reset.status).toBe(200);
      expect(reset.headers['set-cookie']).toBeUndefined();
      expect((await verify(pending, await freshCode(account))).status).toBe(401);
      expect((await verify(await challenge(account, next), await freshCode(account))).status).toBe(
        200,
      );
    });

    it('requires password and a second factor to disable', async () => {
      const account = await enableMfa(await register('disable'));
      const disable = (password: string, code: string) =>
        account.agent.post('/api/v1/auth/mfa/disable').send({ password, code });
      expect((await disable(WRONG_PASSWORD, await freshCode(account))).status).toBe(400);
      expect((await disable(TEST_PASSWORD, wrongCode(account.secret))).status).toBe(400);
      expect((await disable(TEST_PASSWORD, await freshCode(account))).status).toBe(200);
      expect(await auditActions(account.userId)).toContain('auth.mfa.disabled');
      expect((await login(account.email)).body.csrfToken).toBeDefined();
    });

    it('locks password confirmation after repeated failures', async () => {
      const account = await register('reauth');
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        statuses.push(
          (await account.agent.post('/api/v1/auth/mfa/enroll').send({ password: WRONG_PASSWORD }))
            .status,
        );
      }
      expect(statuses).toEqual([400, 400, 400, 400, 429]);
      expect(
        (await account.agent.post('/api/v1/auth/mfa/enroll').send({ password: TEST_PASSWORD }))
          .status,
      ).toBe(429);
    });
  });

  describe('passkeys', () => {
    it('registers, lists, signs in and removes', async () => {
      const account = await register('passkey');
      expect(
        (
          await account.agent
            .post('/api/v1/auth/passkeys/register/options')
            .send({ password: WRONG_PASSWORD })
        ).status,
      ).toBe(400);

      const { key, id, body } = await addPasskey(account);
      expect(
        (await account.agent.post('/api/v1/auth/passkeys/register/verify').send(body)).status,
      ).toBe(400);

      const list = await account.agent.get('/api/v1/auth/passkeys');
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0]).toMatchObject({ id, name: 'Test key' });
      expect(JSON.stringify(list.body)).not.toMatch(/publicKey|credentialId/);

      const start = await passkeyOptions();
      expect(start.options.userVerification).toBe('required');
      expect(start.options.allowCredentials ?? []).toEqual([]);
      const assertion = { challengeId: start.challengeId, response: key.assert(start.options) };
      const agent = t.agent();
      const ok = await agent.post('/api/v1/auth/passkeys/login/verify').send(assertion);
      expect(ok.status).toBe(200);
      expect(ok.body.user.id).toBe(account.userId);
      expect((await agent.get('/api/v1/auth/me')).status).toBe(200);
      expect(
        (await t.agent().post('/api/v1/auth/passkeys/login/verify').send(assertion)).status,
      ).toBe(401);

      const stranger = await register('stranger');
      const remove = (who: Agent, password: string) =>
        who.delete(`/api/v1/auth/passkeys/${id}`).send({ password });
      expect((await remove(stranger.agent, TEST_PASSWORD)).status).toBe(404);
      expect((await remove(account.agent, WRONG_PASSWORD)).status).toBe(400);
      expect((await remove(account.agent, TEST_PASSWORD)).status).toBe(200);
      expect((await account.agent.get('/api/v1/auth/passkeys')).body.items).toEqual([]);
      expect(await auditActions(account.userId)).toEqual(
        expect.arrayContaining(['auth.passkey.registered', 'auth.passkey.removed']),
      );
    });

    it('refuses a wrong origin, a wrong user handle and missing user verification', async () => {
      const account = await register('passkey-bad');
      const { key } = await addPasskey(account);
      const attempt = async (
        mutate: (start: Awaited<ReturnType<typeof passkeyOptions>>) => unknown,
      ) => {
        const start = await passkeyOptions();
        return t
          .agent()
          .post('/api/v1/auth/passkeys/login/verify')
          .send({ challengeId: start.challengeId, response: mutate(start) });
      };

      expect((await attempt((s) => key.assert(s.options, 'https://evil.example'))).status).toBe(
        401,
      );
      expect(
        (
          await attempt((s) => {
            const res = key.assert(s.options);
            res.response.userHandle = randomBytes(16).toString('base64url');
            return res;
          })
        ).status,
      ).toBe(401);
      expect(
        (
          await attempt((s) => {
            const res = key.assert(s.options);
            const data = Buffer.from(res.response.authenticatorData, 'base64url');
            data[32] = 0x01; // user present, not verified
            res.response.authenticatorData = data.toString('base64url');
            return res;
          })
        ).status,
      ).toBe(401);
      const unknown = new SoftAuthenticator('localhost', ORIGIN);
      expect((await attempt((s) => unknown.assert(s.options))).status).toBe(401);
      expect((await attempt((s) => key.assert(s.options))).status).toBe(200);
    });

    it('needs the second factor to add a passkey when MFA is on', async () => {
      const account = await enableMfa(await register('passkey-mfa'));
      const res = await account.agent
        .post('/api/v1/auth/passkeys/register/options')
        .send({ password: TEST_PASSWORD });
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].path).toBe('code');
      const { key } = await addPasskey(account, await freshCode(account));
      const start = await passkeyOptions();
      const ok = await t
        .agent()
        .post('/api/v1/auth/passkeys/login/verify')
        .send({ challengeId: start.challengeId, response: key.assert(start.options) });
      expect(ok.status).toBe(200);
    });
  });

  it('throttles the public routes', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) {
      statuses.push((await verify('x'.repeat(43), '123456')).status);
    }
    expect(statuses[0]).toBe(401);
    expect(statuses[20]).toBe(429);
  });
});
