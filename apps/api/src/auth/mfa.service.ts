import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient, TenantTransaction } from '@scaleos/database';
import {
  AppError,
  ConflictError,
  InternalError,
  ServiceUnavailableError,
  UnauthenticatedError,
} from '@scaleos/shared';
import { DB_CLIENT } from '../database/database.service';
import { CredentialCryptoService } from '../integrations/credential-crypto';
import {
  AuthService,
  type LoginInput,
  type SessionResult,
  type VerifiedCredentials,
} from './auth.service';
import type { AuthContext, RequestMeta } from './auth.types';
import { generateToken, hashToken, safeEqualText } from './crypto';
import { getMfaConfig } from './mfa-config';
import { MfaSecurityService, invalidField, lockedError } from './mfa-security.service';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  looksLikeTotp,
  matchTotpStep,
  normalizeRecoveryCode,
  otpauthUrl,
} from './totp';

export type MfaMethod = 'totp' | 'recovery_code';

export interface MfaChallengeResult {
  mfaRequired: true;
  mfaToken: string;
  methods: MfaMethod[];
}

export interface MfaStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
  /** False when the server has no encryption key, so enrolment cannot start. */
  available: boolean;
}

type MfaRow = NonNullable<Awaited<ReturnType<TenantTransaction['userMfa']['findUnique']>>>;

type Failure =
  { kind: 'invalid' } | { kind: 'expired' } | { kind: 'locked'; until: Date; started: boolean };

type Outcome<T> = { ok: true; value: T } | { ok: false; failure: Failure };

const TX = { maxWait: 5000, timeout: 10_000 };
const MAX_OPEN_CHALLENGES = 5;

export function credentialBinding(passwordHash: string | null): string {
  return hashToken(`scaleos-mfa-binding:${passwordHash ?? ''}`);
}

function recoveryHash(userId: string, code: string): string {
  return hashToken(`scaleos-recovery:${userId}:${normalizeRecoveryCode(code)}`);
}

const expiredChallenge = () =>
  new AppError('UNAUTHENTICATED', 401, 'This sign-in attempt has expired. Sign in again.', {
    details: [{ path: 'mfaToken', message: 'This sign-in attempt has expired. Sign in again.' }],
  });

@Injectable()
export class MfaService {
  private readonly crypto = new CredentialCryptoService();

  constructor(
    @Inject(DB_CLIENT) private readonly database: DatabaseClient,
    private readonly auth: AuthService,
    private readonly security: MfaSecurityService,
  ) {}

  // -------------------------------------------------------------------------
  // Sign-in
  // -------------------------------------------------------------------------

  async login(input: LoginInput, meta: RequestMeta): Promise<SessionResult | MfaChallengeResult> {
    const credentials = await this.auth.verifyLoginCredentials(input, meta);
    const challenge = await this.startChallenge(credentials);
    return challenge ?? this.auth.completeLogin(credentials.userId, meta, 'password');
  }

  private async startChallenge({
    userId,
    passwordHash,
  }: VerifiedCredentials): Promise<MfaChallengeResult | null> {
    const mfa = await this.database.userMfa.findUnique({
      where: { userId },
      select: { enabledAt: true },
    });
    if (!mfa?.enabledAt) return null;
    await this.security.assertUnlocked(userId, 'mfa');

    const now = new Date();
    const mfaToken = generateToken();
    await this.database.mfaLoginChallenge.deleteMany({
      where: { OR: [{ expiresAt: { lt: now } }, { userId, consumedAt: { not: null } }] },
    });
    const surplus = await this.database.mfaLoginChallenge.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip: MAX_OPEN_CHALLENGES - 1,
      select: { id: true },
    });
    if (surplus.length > 0) {
      await this.database.mfaLoginChallenge.deleteMany({
        where: { id: { in: surplus.map((row) => row.id) } },
      });
    }
    await this.database.mfaLoginChallenge.create({
      data: {
        userId,
        tokenHash: hashToken(mfaToken),
        credentialBinding: credentialBinding(passwordHash),
        expiresAt: new Date(now.getTime() + getMfaConfig().challengeTtlMs),
      },
    });
    const remaining = await this.database.userMfaRecoveryCode.count({
      where: { userId, usedAt: null },
    });
    return {
      mfaRequired: true,
      mfaToken,
      methods: remaining > 0 ? ['totp', 'recovery_code'] : ['totp'],
    };
  }

  async verifyLogin(mfaToken: string, code: string, meta: RequestMeta): Promise<SessionResult> {
    const found = await this.database.mfaLoginChallenge.findUnique({
      where: { tokenHash: hashToken(mfaToken) },
      select: { id: true, userId: true },
    });
    if (!found) throw expiredChallenge();
    const { userId } = found;
    const maxAttempts = getMfaConfig().challengeMaxAttempts;

    const outcome = await this.database.$transaction(async (tx): Promise<Outcome<MfaMethod>> => {
      const lock = await this.security.lock(tx, userId, 'mfa');
      const now = new Date();
      const challenge = await tx.mfaLoginChallenge.findUnique({ where: { id: found.id } });
      if (
        !challenge ||
        challenge.consumedAt ||
        challenge.expiresAt <= now ||
        challenge.attempts >= maxAttempts
      ) {
        return { ok: false, failure: { kind: 'expired' } };
      }
      const locked = this.security.activeLock(lock, now);
      if (locked) return { ok: false, failure: { kind: 'locked', until: locked, started: false } };

      const user = await tx.user.findFirst({
        where: { id: userId, deletedAt: null, status: 'active' },
        select: { passwordHash: true },
      });
      const mfa = await tx.userMfa.findUnique({ where: { userId } });
      if (
        !user ||
        !mfa?.enabledAt ||
        !safeEqualText(challenge.credentialBinding, credentialBinding(user.passwordHash))
      ) {
        await tx.mfaLoginChallenge.update({
          where: { id: challenge.id },
          data: { consumedAt: now },
        });
        return { ok: false, failure: { kind: 'expired' } };
      }

      const method = await this.consumeFactor(tx, mfa, code, now);
      if (method) {
        await tx.mfaLoginChallenge.update({
          where: { id: challenge.id },
          data: { consumedAt: now },
        });
        await this.security.clear(tx, userId, 'mfa');
        return { ok: true, value: method };
      }
      const attempts = challenge.attempts + 1;
      const exhausted = attempts >= maxAttempts;
      await tx.mfaLoginChallenge.update({
        where: { id: challenge.id },
        data: { attempts, consumedAt: exhausted ? now : null },
      });
      const until = await this.security.fail(tx, lock, now);
      if (until) {
        await tx.mfaLoginChallenge.deleteMany({ where: { userId } });
        return { ok: false, failure: { kind: 'locked', until, started: true } };
      }
      return { ok: false, failure: { kind: exhausted ? 'expired' : 'invalid' } };
    }, TX);

    if (!outcome.ok) {
      const { failure } = outcome;
      if (failure.kind !== 'locked' || failure.started) {
        await this.security.record({
          action: failure.kind === 'locked' ? 'auth.mfa.locked' : 'auth.mfa.failed',
          userId,
          meta,
          metadata: { context: 'login', reason: failure.kind },
        });
      }
      if (failure.kind === 'locked') throw lockedError(failure.until);
      if (failure.kind === 'expired') throw expiredChallenge();
      throw new UnauthenticatedError('That code is incorrect or has already been used.');
    }
    if (outcome.value === 'recovery_code') {
      await this.security.record({
        action: 'auth.mfa.recovery_code_used',
        userId,
        meta,
        metadata: { context: 'login' },
      });
    }
    return this.auth.completeLogin(userId, meta, `password+${outcome.value}`);
  }

  // -------------------------------------------------------------------------
  // Management
  // -------------------------------------------------------------------------

  async isEnabled(userId: string): Promise<boolean> {
    const mfa = await this.database.userMfa.findUnique({
      where: { userId },
      select: { enabledAt: true },
    });
    return Boolean(mfa?.enabledAt);
  }

  async status(auth: AuthContext): Promise<MfaStatus> {
    const userId = auth.user.id;
    const mfa = await this.database.userMfa.findUnique({
      where: { userId },
      select: { enabledAt: true },
    });
    const enabledAt = mfa?.enabledAt ?? null;
    return {
      enabled: enabledAt !== null,
      enabledAt: enabledAt ? enabledAt.toISOString() : null,
      recoveryCodesRemaining: enabledAt
        ? await this.database.userMfaRecoveryCode.count({ where: { userId, usedAt: null } })
        : 0,
      available: this.crypto.isConfigured(),
    };
  }

  async startEnrollment(
    auth: AuthContext,
    password: string,
    meta: RequestMeta,
  ): Promise<{ secret: string; otpauthUrl: string; expiresAt: string }> {
    const userId = auth.user.id;
    if (!this.crypto.isConfigured()) {
      throw new ServiceUnavailableError(
        'Two-step verification is not available on this server yet.',
      );
    }
    if (await this.isEnabled(userId)) {
      throw new ConflictError('Two-step verification is already on.');
    }
    await this.security.reauthenticate(userId, password, meta);
    const config = getMfaConfig();
    const secret = generateTotpSecret();
    const expiresAt = new Date(Date.now() + config.enrollmentTtlMs);
    const pending = {
      secretEncrypted: this.crypto.encryptJson({ purpose: 'totp', userId, secret }),
      enrollmentSessionId: auth.sessionId,
      enrollmentExpiresAt: expiresAt,
      lastUsedStep: null,
    };
    await this.database.$transaction(async (tx) => {
      await this.security.lock(tx, userId, 'mfa');
      const existing = await tx.userMfa.findUnique({ where: { userId } });
      if (existing?.enabledAt) throw new ConflictError('Two-step verification is already on.');
      await tx.userMfa.upsert({
        where: { userId },
        create: { userId, ...pending },
        update: pending,
      });
    }, TX);
    await this.security.record({ action: 'auth.mfa.enrollment_started', userId, meta });
    return {
      secret,
      otpauthUrl: otpauthUrl(secret, auth.user.email, config.issuer),
      expiresAt: expiresAt.toISOString(),
    };
  }

  async enable(
    auth: AuthContext,
    code: string,
    meta: RequestMeta,
  ): Promise<{ enabled: true; recoveryCodes: string[]; revokedSessions: number }> {
    const userId = auth.user.id;
    const outcome = await this.database.$transaction(
      async (tx): Promise<Outcome<{ recoveryCodes: string[]; revokedSessions: number }>> => {
        const lock = await this.security.lock(tx, userId, 'mfa');
        const now = new Date();
        const mfa = await tx.userMfa.findUnique({ where: { userId } });
        if (mfa?.enabledAt) throw new ConflictError('Two-step verification is already on.');
        if (
          !mfa ||
          mfa.enrollmentSessionId !== auth.sessionId ||
          !mfa.enrollmentExpiresAt ||
          mfa.enrollmentExpiresAt <= now
        ) {
          throw invalidField('code', 'Setup has expired. Start again.');
        }
        const locked = this.security.activeLock(lock, now);
        if (locked) {
          return { ok: false, failure: { kind: 'locked', until: locked, started: false } };
        }
        const step = matchTotpStep(this.readSecret(mfa), code, { nowMs: now.getTime() });
        if (step === null) {
          const until = await this.security.fail(tx, lock, now);
          return {
            ok: false,
            failure: until ? { kind: 'locked', until, started: true } : { kind: 'invalid' },
          };
        }
        await tx.userMfa.update({
          where: { userId },
          data: {
            enabledAt: now,
            lastUsedStep: BigInt(step),
            enrollmentSessionId: null,
            enrollmentExpiresAt: null,
          },
        });
        const recoveryCodes = await this.replaceRecoveryCodes(tx, userId);
        await this.security.clear(tx, userId, 'mfa');
        // A passkey registration begun before MFA was on must not skip the new second factor.
        await tx.webauthnChallenge.deleteMany({ where: { userId } });
        const revoked = await tx.session.updateMany({
          where: { userId, revokedAt: null, id: { not: auth.sessionId } },
          data: { revokedAt: now, revokeReason: 'mfa_enabled' },
        });
        return { ok: true, value: { recoveryCodes, revokedSessions: revoked.count } };
      },
      TX,
    );
    const result = await this.unwrap(outcome, userId, meta, 'enable');
    await this.security.record({
      action: 'auth.mfa.enabled',
      userId,
      meta,
      metadata: { method: 'totp', revokedSessions: result.revokedSessions },
    });
    return { enabled: true, ...result };
  }

  async disable(
    auth: AuthContext,
    input: { password: string; code: string },
    meta: RequestMeta,
  ): Promise<{ enabled: false }> {
    const userId = auth.user.id;
    await this.confirmPassword(userId, input.password, meta);
    await this.withSecondFactor(userId, input.code, meta, 'disable', async (tx) => {
      await tx.userMfaRecoveryCode.deleteMany({ where: { userId } });
      await tx.mfaLoginChallenge.deleteMany({ where: { userId } });
      await tx.userMfa.delete({ where: { userId } });
    });
    await this.security.record({ action: 'auth.mfa.disabled', userId, meta });
    return { enabled: false };
  }

  async regenerateRecoveryCodes(
    auth: AuthContext,
    input: { password: string; code: string },
    meta: RequestMeta,
  ): Promise<{ recoveryCodes: string[] }> {
    const userId = auth.user.id;
    await this.confirmPassword(userId, input.password, meta);
    const recoveryCodes = await this.withSecondFactor(
      userId,
      input.code,
      meta,
      'regenerate',
      (tx) => this.replaceRecoveryCodes(tx, userId),
    );
    await this.security.record({ action: 'auth.mfa.recovery_codes_regenerated', userId, meta });
    return { recoveryCodes };
  }

  /** Step-up for other sensitive changes (adding a passkey). No-op when MFA is off. */
  async requireSecondFactorIfEnabled(
    userId: string,
    code: string | undefined,
    meta: RequestMeta,
    context: string,
  ): Promise<void> {
    if (!(await this.isEnabled(userId))) return;
    if (!code) {
      throw invalidField('code', 'Enter a code from your authenticator app or a recovery code.');
    }
    await this.withSecondFactor(userId, code, meta, context, () => Promise.resolve());
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private async confirmPassword(userId: string, password: string, meta: RequestMeta) {
    if (!(await this.isEnabled(userId))) {
      throw new ConflictError('Two-step verification is not on.');
    }
    await this.security.reauthenticate(userId, password, meta);
  }

  private async withSecondFactor<T>(
    userId: string,
    code: string,
    meta: RequestMeta,
    context: string,
    apply: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const outcome = await this.database.$transaction(
      async (tx): Promise<Outcome<{ method: MfaMethod; value: T }>> => {
        const lock = await this.security.lock(tx, userId, 'mfa');
        const now = new Date();
        const locked = this.security.activeLock(lock, now);
        if (locked) {
          return { ok: false, failure: { kind: 'locked', until: locked, started: false } };
        }
        const mfa = await tx.userMfa.findUnique({ where: { userId } });
        if (!mfa?.enabledAt) throw new ConflictError('Two-step verification is not on.');
        const method = await this.consumeFactor(tx, mfa, code, now);
        if (!method) {
          const until = await this.security.fail(tx, lock, now);
          return {
            ok: false,
            failure: until ? { kind: 'locked', until, started: true } : { kind: 'invalid' },
          };
        }
        await this.security.clear(tx, userId, 'mfa');
        return { ok: true, value: { method, value: await apply(tx) } };
      },
      TX,
    );
    const { method, value } = await this.unwrap(outcome, userId, meta, context);
    if (method === 'recovery_code') {
      await this.security.record({
        action: 'auth.mfa.recovery_code_used',
        userId,
        meta,
        metadata: { context },
      });
    }
    return value;
  }

  private async unwrap<T>(
    outcome: Outcome<T>,
    userId: string,
    meta: RequestMeta,
    context: string,
  ): Promise<T> {
    if (outcome.ok) return outcome.value;
    const { failure } = outcome;
    if (failure.kind === 'locked') {
      if (failure.started) {
        await this.security.record({
          action: 'auth.mfa.locked',
          userId,
          meta,
          metadata: { context },
        });
      }
      throw lockedError(failure.until);
    }
    throw invalidField('code', 'That code is incorrect or has already been used.');
  }

  private readSecret(mfa: MfaRow): string {
    const stored = this.crypto.decryptJson(mfa.secretEncrypted);
    if (
      stored.purpose !== 'totp' ||
      stored.userId !== mfa.userId ||
      typeof stored.secret !== 'string'
    ) {
      throw new InternalError('Stored credentials are corrupted');
    }
    return stored.secret;
  }

  private async consumeFactor(
    tx: TenantTransaction,
    mfa: MfaRow,
    code: string,
    now: Date,
  ): Promise<MfaMethod | null> {
    if (looksLikeTotp(code)) {
      const step = matchTotpStep(this.readSecret(mfa), code, {
        nowMs: now.getTime(),
        lastUsedStep: mfa.lastUsedStep === null ? null : Number(mfa.lastUsedStep),
      });
      if (step === null) return null;
      const updated = await tx.userMfa.updateMany({
        where: {
          userId: mfa.userId,
          OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: BigInt(step) } }],
        },
        data: { lastUsedStep: BigInt(step) },
      });
      return updated.count === 1 ? 'totp' : null;
    }
    const used = await tx.userMfaRecoveryCode.updateMany({
      where: { userId: mfa.userId, codeHash: recoveryHash(mfa.userId, code), usedAt: null },
      data: { usedAt: now },
    });
    return used.count === 1 ? 'recovery_code' : null;
  }

  private async replaceRecoveryCodes(tx: TenantTransaction, userId: string): Promise<string[]> {
    const codes = generateRecoveryCodes();
    await tx.userMfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.userMfaRecoveryCode.createMany({
      data: codes.map((code) => ({ userId, codeHash: recoveryHash(userId, code) })),
    });
    return codes;
  }
}
