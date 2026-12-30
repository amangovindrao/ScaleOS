import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
  type VerifiedAuthenticationResponse,
  type VerifiedRegistrationResponse,
} from '@simplewebauthn/server';
import type { TenantTransaction } from '@scaleos/database';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PreconditionFailedError,
  UnauthenticatedError,
} from '@scaleos/shared';
import { csrfTokenFor, generateToken, hashPassword, hashToken, verifyPassword } from '../auth/crypto';
import { EmailService } from '../auth/email.service';
import { getConsoleConfig, REQUIRED_OWNER_KEYS } from './console-config';
import { ConsoleDatabase, lockFor } from './console-db';
import type { OwnerContext, OwnerRequestMeta } from './console.types';
import { OwnerAuditService } from './owner-audit.service';

/** EdDSA, ES256, RS256: what FIDO2 hardware keys support. */
const SUPPORTED_ALGORITHMS = [-8, -7, -257];
const KNOWN_TRANSPORTS = new Set(['usb', 'nfc', 'ble', 'hybrid', 'internal', 'smart-card']);
export const MAX_ACTIVE_KEYS = 5;
const RECOVERY_CODE_COUNT = 10;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const KEY_CHECK_FAILED = 'The security key check failed. Try again with a registered key.';
const AUTH_LOCK = 'owner_auth';
const ALERT_WAIT_MS = 3000;
const DECOY_SECRET = randomBytes(32);

type ChallengePurpose = 'register' | 'login' | 'reverify';

export interface CreatedOwner {
  ownerId: string;
  enrollmentToken: string;
  enrollmentExpiresAt: Date;
  recoveryCodes: string[];
}

interface RegistrationInput {
  challengeId: string;
  label: string;
  response: RegistrationResponseJSON;
}

interface AssertionInput {
  challengeId: string;
  response: AuthenticationResponseJSON;
}

function ownerUserHandle(ownerId: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(ownerId.replace(/-/g, ''), 'hex'));
}

/** 16 characters from a 32-letter alphabet = 80 random bits, shown as XXXX-XXXX-XXXX-XXXX. */
export function generateRecoveryCode(): string {
  const bytes = randomBytes(16);
  let code = '';
  for (const byte of bytes) code += RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length];
  return code.match(/.{4}/g)!.join('-');
}

export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function failed(): AppError {
  return new UnauthenticatedError(KEY_CHECK_FAILED);
}

/** Inside a live session a failed key check is 403, so the client keeps the session. */
function failedInSession(): AppError {
  return new ForbiddenError(KEY_CHECK_FAILED);
}

function auditMeta(meta: OwnerRequestMeta) {
  return { ip: meta.ip, userAgent: meta.userAgent };
}

/**
 * Owner sign-in: security keys only (WebAuthn, user verification required, device-bound keys
 * only), single-use challenges, short sessions, re-verify for risky actions, recovery codes.
 * There is no signup: the one owner account is created by `pnpm owner:create` on the server.
 */
@Injectable()
export class OwnerAuthService {
  private readonly logger = new Logger('OwnerAuth');

  constructor(
    @Inject(ConsoleDatabase) private readonly db: ConsoleDatabase,
    @Inject(OwnerAuditService) private readonly audit: OwnerAuditService,
    @Inject(EmailService) private readonly email: EmailService,
  ) {}

  /**
   * Every change to keys, enrollment, sessions or recovery codes runs one at a time, so two
   * concurrent requests cannot both pass a count check (for example revoking two keys at once).
   * The lock is always taken before the audit lock.
   */
  private serial<T>(fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return this.db.run(async (tx) => {
      await lockFor(tx, AUTH_LOCK);
      return fn(tx);
    });
  }

  /** Like `serial`, and refuses if the caller's session was revoked while it waited. */
  private serialFor<T>(owner: OwnerContext, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return this.serial(async (tx) => {
      const live = await tx.ownerSession.count({
        where: { id: owner.sessionId, revokedAt: null, expiresAt: { gt: new Date() } },
      });
      if (live !== 1) throw new UnauthenticatedError();
      return fn(tx);
    });
  }

  // ---------------------------------------------------------------- server command (CLI) only

  async createOwner(input: { email: string; displayName: string }): Promise<CreatedOwner> {
    return this.serial(async (tx) => {
      const existing = await tx.ownerAccount.findFirst({ select: { id: true } });
      if (existing) {
        throw new ConflictError('An owner account already exists. There can only be one.');
      }
      const ownerId = randomUUID();
      await tx.ownerAccount.create({
        data: {
          id: ownerId,
          email: input.email.trim().toLowerCase(),
          displayName: input.displayName.trim(),
        },
        select: { id: true },
      });
      const enrollment = await this.issueEnrollment(tx, ownerId, 'initial');
      const recoveryCodes = await this.replaceRecoveryCodes(tx, ownerId);
      await this.audit.record(
        { ownerId, action: 'owner.created', targetType: 'owner', targetId: ownerId },
        tx,
      );
      return {
        ownerId,
        enrollmentToken: enrollment.token,
        enrollmentExpiresAt: enrollment.expiresAt,
        recoveryCodes,
      };
    });
  }

  /** Server command for lost keys: revokes every key and session, issues a new enrollment token. */
  async resetKeysFromServer(): Promise<{ enrollmentToken: string; enrollmentExpiresAt: Date }> {
    return this.serial(async (tx) => {
      const owner = await tx.ownerAccount.findFirst({ select: { id: true } });
      if (!owner) throw new NotFoundError('No owner account exists yet. Run owner:create first.');
      await this.revokeAllAccess(tx, owner.id);
      const enrollment = await this.issueEnrollment(tx, owner.id, 'recovery');
      await this.audit.record(
        {
          ownerId: owner.id,
          action: 'owner.keys_reset_from_server',
          targetType: 'owner',
          targetId: owner.id,
        },
        tx,
      );
      return { enrollmentToken: enrollment.token, enrollmentExpiresAt: enrollment.expiresAt };
    });
  }

  // ---------------------------------------------------------------- enrollment (one-time token)

  async enrollmentOptions(token: string) {
    const config = getConsoleConfig();
    return this.db.run(async (tx) => {
      const enrollment = await this.findEnrollment(tx, token);
      const owner = await tx.ownerAccount.findUniqueOrThrow({
        where: { id: enrollment.ownerId },
        select: { id: true, email: true, displayName: true },
      });
      const options = await this.registrationOptions(tx, owner, enrollment.id);
      return {
        ...options,
        keysAdded: enrollment.keysAdded,
        keysRequired: enrollment.keysAllowed,
        challengeTtlMs: config.challengeTtlMs,
      };
    });
  }

  async enrollmentVerify(token: string, input: RegistrationInput, meta: OwnerRequestMeta) {
    const result = await this.serial(async (tx) => {
      const enrollment = await this.findEnrollment(tx, token);
      const stored = await this.storeCredential(tx, enrollment.ownerId, enrollment.id, input, meta);
      if (stored instanceof AppError) return stored;
      const keysAdded = enrollment.keysAdded + 1;
      const complete = keysAdded >= enrollment.keysAllowed;
      await tx.ownerEnrollmentToken.update({
        where: { id: enrollment.id },
        data: { keysAdded, ...(complete ? { usedAt: new Date() } : {}) },
        select: { id: true },
      });
      return { keysAdded, keysRequired: enrollment.keysAllowed, complete };
    });
    if (result instanceof AppError) throw result;
    return result;
  }

  // ---------------------------------------------------------------- login

  async loginOptions(email: string) {
    const normalized = email.trim().toLowerCase();
    return this.db.run(async (tx) => {
      const owner = await tx.ownerAccount.findFirst({
        select: { id: true, email: true, status: true },
      });
      const matches = owner !== null && owner.status === 'active' && owner.email === normalized;
      const keys = matches ? await this.activeKeys(tx, owner.id) : [];
      const usable = keys.length >= REQUIRED_OWNER_KEYS ? keys : [];
      // Unknown emails get stable decoy credential ids, so the response does not reveal the owner.
      const allowCredentials =
        usable.length > 0
          ? usable.map((key) => ({ id: key.credentialId, transports: key.transports }))
          : Array.from({ length: REQUIRED_OWNER_KEYS }, (_, index) => ({
              id: createHmac('sha256', DECOY_SECRET)
                .update(`${index}:${normalized}`)
                .digest('base64url'),
              transports: ['usb'],
            }));
      const options = await generateAuthenticationOptions({
        rpID: getConsoleConfig().rpId,
        userVerification: 'required',
        allowCredentials,
      });
      const challengeId = await this.saveChallenge(
        tx,
        usable.length > 0 && owner ? owner.id : null,
        'login',
        options.challenge,
        null,
      );
      return { challengeId, options };
    });
  }

  async loginVerify(
    input: AssertionInput,
    meta: OwnerRequestMeta,
  ): Promise<{
    token: string;
    csrfToken: string;
    expiresAt: Date;
    owner: { email: string; displayName: string };
  }> {
    const config = getConsoleConfig();
    const result = await this.serial(async (tx) => {
      const challenge = await this.consumeChallenge(tx, input.challengeId, 'login', null);
      const ownerId = challenge?.ownerId ?? null;
      const owner = ownerId
        ? await tx.ownerAccount.findUnique({
            where: { id: ownerId },
            select: { id: true, email: true, displayName: true, status: true },
          })
        : null;
      const verified =
        challenge && owner && owner.status === 'active'
          ? await this.checkAssertion(tx, owner.id, challenge.challenge, input.response)
          : false;
      if (!verified || !owner) {
        await this.audit.record(
          {
            ownerId,
            action: 'owner.login_failed',
            details: { reason: challenge ? 'key_check_failed' : 'challenge_invalid' },
            ...auditMeta(meta),
          },
          tx,
        );
        return null;
      }
      const token = generateToken(32);
      const tokenHash = hashToken(token);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + config.sessionTtlMs);
      const sessionId = randomUUID();
      await tx.ownerSession.create({
        data: {
          id: sessionId,
          ownerId: owner.id,
          tokenHash,
          ipAddress: meta.ip?.slice(0, 64) ?? null,
          userAgent: meta.userAgent?.slice(0, 400) ?? null,
          createdAt: now,
          lastUsedAt: now,
          // Signing in does not count as re-verification: risky actions need a fresh key touch.
          reverifiedAt: null,
          expiresAt,
        },
        select: { id: true },
      });
      await tx.ownerAccount.update({
        where: { id: owner.id },
        data: { lastLoginAt: now },
        select: { id: true },
      });
      await this.audit.record(
        {
          ownerId: owner.id,
          action: 'owner.login',
          targetType: 'owner_session',
          targetId: sessionId,
          ...auditMeta(meta),
        },
        tx,
      );
      return { token, tokenHash, expiresAt, owner, at: now };
    });
    if (!result) throw failed();
    await this.sendLoginAlert(result.owner.email, result.at, meta);
    return {
      token: result.token,
      csrfToken: csrfTokenFor(result.tokenHash),
      expiresAt: result.expiresAt,
      owner: { email: result.owner.email, displayName: result.owner.displayName },
    };
  }

  async loginWithKeyCode(
    input: { email: string; keyCode: string },
    meta: OwnerRequestMeta,
  ): Promise<{
    token: string;
    csrfToken: string;
    expiresAt: Date;
    owner: { email: string; displayName: string };
  }> {
    const config = getConsoleConfig();
    const result = await this.serial(async (tx) => {
      const owner = await tx.ownerAccount.findFirst({
        select: { id: true, email: true, displayName: true, status: true },
      });
      const matches =
        owner !== null &&
        owner.status === 'active' &&
        owner.email === input.email.trim().toLowerCase();
      const keys = matches
        ? await tx.ownerAccessKey.findMany({
            where: { ownerId: owner.id, revokedAt: null },
            select: { codeHash: true },
          })
        : [];
      let verified = false;
      if (keys.length >= REQUIRED_OWNER_KEYS) {
        for (const key of keys) {
          if (await verifyPassword(input.keyCode, key.codeHash)) verified = true;
        }
      } else {
        await verifyPassword(input.keyCode, null);
      }
      if (!verified || !owner) {
        await this.audit.record(
          {
            ownerId: matches ? owner.id : null,
            action: 'owner.login_failed',
            details: { reason: 'key_code_failed' },
            ...auditMeta(meta),
          },
          tx,
        );
        return null;
      }
      const token = generateToken(32);
      const tokenHash = hashToken(token);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + config.sessionTtlMs);
      const sessionId = randomUUID();
      await tx.ownerSession.create({
        data: {
          id: sessionId,
          ownerId: owner.id,
          tokenHash,
          ipAddress: meta.ip?.slice(0, 64) ?? null,
          userAgent: meta.userAgent?.slice(0, 400) ?? null,
          createdAt: now,
          lastUsedAt: now,
          reverifiedAt: now,
          expiresAt,
        },
        select: { id: true },
      });
      await tx.ownerAccount.update({
        where: { id: owner.id },
        data: { lastLoginAt: now },
        select: { id: true },
      });
      await this.audit.record(
        {
          ownerId: owner.id,
          action: 'owner.login',
          targetType: 'owner_session',
          targetId: sessionId,
          details: { method: 'key_code' },
          ...auditMeta(meta),
        },
        tx,
      );
      return { token, tokenHash, expiresAt, owner, at: now };
    });
    if (!result) throw failed();
    await this.sendLoginAlert(result.owner.email, result.at, meta);
    return {
      token: result.token,
      csrfToken: csrfTokenFor(result.tokenHash),
      expiresAt: result.expiresAt,
      owner: { email: result.owner.email, displayName: result.owner.displayName },
    };
  }

  async reverifyWithKeyCode(owner: OwnerContext, keyCode: string, meta: OwnerRequestMeta) {
    const ok = await this.serialFor(owner, async (tx) => {
      const keys = await tx.ownerAccessKey.findMany({
        where: { ownerId: owner.ownerId, revokedAt: null },
        select: { codeHash: true },
      });
      let verified = false;
      for (const key of keys) {
        if (await verifyPassword(keyCode, key.codeHash)) verified = true;
      }
      if (!verified) {
        await this.audit.record(
          { ownerId: owner.ownerId, action: 'owner.reverify_failed', ...auditMeta(meta) },
          tx,
        );
        return null;
      }
      const now = new Date();
      await tx.ownerSession.update({
        where: { id: owner.sessionId },
        data: { reverifiedAt: now },
        select: { id: true },
      });
      await this.audit.record(
        {
          ownerId: owner.ownerId,
          action: 'owner.reverified',
          targetType: 'owner_session',
          targetId: owner.sessionId,
          details: { method: 'key_code' },
          ...auditMeta(meta),
        },
        tx,
      );
      return now;
    });
    if (!ok) throw failedInSession();
    return { reverifiedUntil: new Date(ok.getTime() + getConsoleConfig().reverifyWindowMs) };
  }

  async replaceAccessKeys(keys: Array<{ label: string; code: string }>) {
    if (keys.length < REQUIRED_OWNER_KEYS) {
      throw new PreconditionFailedError(`Register at least ${REQUIRED_OWNER_KEYS} key codes.`);
    }
    return this.serial(async (tx) => {
      const owner = await tx.ownerAccount.findFirst({ select: { id: true } });
      if (!owner) throw new NotFoundError('No owner account exists yet. Run owner:create first.');
      await tx.ownerAccessKey.updateMany({
        where: { ownerId: owner.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      for (const key of keys) {
        await tx.ownerAccessKey.create({
          data: {
            id: randomUUID(),
            ownerId: owner.id,
            label: key.label,
            codeHash: await hashPassword(key.code),
          },
        });
      }
      return { keys: keys.length };
    });
  }

  /** Lost both keys: a recovery code revokes every key and session and returns a fresh enrollment token. */
  async recover(input: { email: string; code: string }, meta: OwnerRequestMeta) {
    const result = await this.serial(async (tx) => {
      const owner = await tx.ownerAccount.findFirst({
        select: { id: true, email: true, status: true },
      });
      const codeHash = hashToken(normalizeRecoveryCode(input.code));
      const match =
        owner && owner.status === 'active' && owner.email === input.email.trim().toLowerCase()
          ? await tx.ownerRecoveryCode.updateMany({
              where: { ownerId: owner.id, codeHash, usedAt: null },
              data: { usedAt: new Date() },
            })
          : { count: 0 };
      if (!owner || match.count !== 1) {
        await this.audit.record(
          { ownerId: null, action: 'owner.recovery_failed', ...auditMeta(meta) },
          tx,
        );
        return null;
      }
      await this.revokeAllAccess(tx, owner.id);
      const enrollment = await this.issueEnrollment(tx, owner.id, 'recovery');
      const remaining = await tx.ownerRecoveryCode.count({
        where: { ownerId: owner.id, usedAt: null },
      });
      await this.audit.record(
        {
          ownerId: owner.id,
          action: 'owner.recovery_code_used',
          details: { remainingCodes: remaining },
          ...auditMeta(meta),
        },
        tx,
      );
      return {
        enrollmentToken: enrollment.token,
        expiresAt: enrollment.expiresAt,
        remainingCodes: remaining,
        email: owner.email,
      };
    });
    if (!result) throw new UnauthenticatedError('That recovery code is not valid.');
    await this.sendAlert(result.email, 'A recovery code was used on the ScaleOs Owner Console', [
      'A recovery code was used. Every security key and session was revoked.',
      `Recovery codes left: ${result.remainingCodes}.`,
      `Time: ${new Date().toISOString()}`,
      `IP address: ${meta.ip ?? 'unknown'}`,
      'If this was not you, take the console offline and rotate server credentials now.',
    ]);
    return {
      enrollmentToken: result.enrollmentToken,
      expiresAt: result.expiresAt,
      remainingCodes: result.remainingCodes,
    };
  }

  // ---------------------------------------------------------------- session

  async resolveSession(token: string): Promise<OwnerContext | null> {
    const config = getConsoleConfig();
    const tokenHash = hashToken(token);
    return this.db.run(async (tx) => {
      const session = await tx.ownerSession.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          tokenHash: true,
          lastUsedAt: true,
          reverifiedAt: true,
          expiresAt: true,
          revokedAt: true,
          owner: { select: { id: true, email: true, displayName: true, status: true } },
        },
      });
      if (!session || session.revokedAt) return null;
      const now = Date.now();
      if (session.expiresAt.getTime() <= now || session.owner.status !== 'active') return null;
      if (now - session.lastUsedAt.getTime() > config.sessionIdleMs) {
        await tx.ownerSession.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return null;
      }
      const touched = await tx.ownerSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { lastUsedAt: new Date() },
      });
      if (touched.count !== 1) return null;
      return {
        ownerId: session.owner.id,
        email: session.owner.email,
        displayName: session.owner.displayName,
        sessionId: session.id,
        csrfToken: csrfTokenFor(session.tokenHash),
        reverifiedAt: session.reverifiedAt,
        expiresAt: session.expiresAt,
      };
    });
  }

  reverifiedUntil(owner: OwnerContext): Date | null {
    if (!owner.reverifiedAt) return null;
    const until = owner.reverifiedAt.getTime() + getConsoleConfig().reverifyWindowMs;
    return until > Date.now() ? new Date(until) : null;
  }

  isReverified(owner: OwnerContext): boolean {
    return this.reverifiedUntil(owner) !== null;
  }

  async logout(owner: OwnerContext, meta: OwnerRequestMeta): Promise<void> {
    await this.serial(async (tx) => {
      await tx.ownerSession.updateMany({
        where: { id: owner.sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          ownerId: owner.ownerId,
          action: 'owner.logout',
          targetType: 'owner_session',
          targetId: owner.sessionId,
          ...auditMeta(meta),
        },
        tx,
      );
    });
  }

  async listSessions(owner: OwnerContext) {
    const now = Date.now();
    const rows = await this.db.run((tx) =>
      tx.ownerSession.findMany({
        where: {
          ownerId: owner.ownerId,
          revokedAt: null,
          expiresAt: { gt: new Date(now) },
          lastUsedAt: { gt: new Date(now - getConsoleConfig().sessionIdleMs) },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          ipAddress: true,
          userAgent: true,
          createdAt: true,
          lastUsedAt: true,
          expiresAt: true,
        },
      }),
    );
    return { items: rows.map((row) => ({ ...row, current: row.id === owner.sessionId })) };
  }

  async revokeOtherSessions(owner: OwnerContext, meta: OwnerRequestMeta) {
    return this.serialFor(owner, async (tx) => {
      const revoked = await this.endOtherSessions(tx, owner);
      await this.audit.record(
        {
          ownerId: owner.ownerId,
          action: 'owner.sessions_revoked',
          details: { revoked },
          ...auditMeta(meta),
        },
        tx,
      );
      return { revoked };
    });
  }

  async reverifyOptions(owner: OwnerContext) {
    return this.db.run(async (tx) => {
      const keys = await this.activeKeys(tx, owner.ownerId);
      const options = await generateAuthenticationOptions({
        rpID: getConsoleConfig().rpId,
        userVerification: 'required',
        allowCredentials: keys.map((key) => ({ id: key.credentialId, transports: key.transports })),
      });
      const challengeId = await this.saveChallenge(
        tx,
        owner.ownerId,
        'reverify',
        options.challenge,
        owner.sessionId,
      );
      return { challengeId, options };
    });
  }

  async reverifyVerify(owner: OwnerContext, input: AssertionInput, meta: OwnerRequestMeta) {
    const ok = await this.serialFor(owner, async (tx) => {
      const challenge = await this.consumeChallenge(
        tx,
        input.challengeId,
        'reverify',
        owner.sessionId,
      );
      const verified =
        challenge && challenge.ownerId === owner.ownerId
          ? await this.checkAssertion(tx, owner.ownerId, challenge.challenge, input.response)
          : false;
      if (!verified) {
        await this.audit.record(
          { ownerId: owner.ownerId, action: 'owner.reverify_failed', ...auditMeta(meta) },
          tx,
        );
        return null;
      }
      const now = new Date();
      await tx.ownerSession.update({
        where: { id: owner.sessionId },
        data: { reverifiedAt: now },
        select: { id: true },
      });
      await this.audit.record(
        {
          ownerId: owner.ownerId,
          action: 'owner.reverified',
          targetType: 'owner_session',
          targetId: owner.sessionId,
          ...auditMeta(meta),
        },
        tx,
      );
      return now;
    });
    if (!ok) throw failedInSession();
    return { reverifiedUntil: new Date(ok.getTime() + getConsoleConfig().reverifyWindowMs) };
  }

  // ---------------------------------------------------------------- keys and recovery codes

  async listKeys(owner: OwnerContext) {
    const select = {
      id: true,
      label: true,
      deviceType: true,
      createdAt: true,
      lastUsedAt: true,
      revokedAt: true,
    } as const;
    return this.db.run(async (tx) => {
      const active = await tx.ownerCredential.findMany({
        where: { ownerId: owner.ownerId, revokedAt: null },
        orderBy: { createdAt: 'asc' },
        select,
      });
      const revoked = await tx.ownerCredential.findMany({
        where: { ownerId: owner.ownerId, revokedAt: { not: null } },
        orderBy: { revokedAt: 'desc' },
        take: 10,
        select,
      });
      return {
        items: [...active, ...revoked],
        required: REQUIRED_OWNER_KEYS,
        max: MAX_ACTIVE_KEYS,
      };
    });
  }

  async addKeyOptions(owner: OwnerContext) {
    return this.db.run(async (tx) => {
      await this.assertRoomForKey(tx, owner.ownerId);
      const account = await tx.ownerAccount.findUniqueOrThrow({
        where: { id: owner.ownerId },
        select: { id: true, email: true, displayName: true },
      });
      return this.registrationOptions(tx, account, owner.sessionId);
    });
  }

  async addKeyVerify(owner: OwnerContext, input: RegistrationInput, meta: OwnerRequestMeta) {
    const stored = await this.serialFor(owner, async (tx) => {
      await this.assertRoomForKey(tx, owner.ownerId);
      return this.storeCredential(tx, owner.ownerId, owner.sessionId, input, meta);
    });
    if (stored instanceof UnauthenticatedError) throw failedInSession();
    if (stored instanceof AppError) throw stored;
    await this.sendAlert(owner.email, 'A security key was added to the ScaleOs Owner Console', [
      'A new security key was registered for the Owner Console.',
      `Time: ${new Date().toISOString()}`,
      `IP address: ${meta.ip ?? 'unknown'}`,
      'If this was not you, run the owner reset command on the server now.',
    ]);
    return { id: stored };
  }

  async revokeKey(owner: OwnerContext, keyId: string, meta: OwnerRequestMeta) {
    return this.serialFor(owner, async (tx) => {
      const key = await tx.ownerCredential.findFirst({
        where: { id: keyId, ownerId: owner.ownerId, revokedAt: null },
        select: { id: true, label: true },
      });
      if (!key) throw new NotFoundError('Security key not found');
      const active = await this.activeKeys(tx, owner.ownerId);
      if (active.length - 1 < REQUIRED_OWNER_KEYS) {
        throw new PreconditionFailedError(
          `Register a replacement first. The console needs at least ${REQUIRED_OWNER_KEYS} active security keys.`,
        );
      }
      await tx.ownerCredential.update({
        where: { id: key.id },
        data: { revokedAt: new Date() },
        select: { id: true },
      });
      // Sessions are not tied to a key, so any other session may have been opened with this one.
      const sessionsRevoked = await this.endOtherSessions(tx, owner);
      await this.audit.record(
        {
          ownerId: owner.ownerId,
          action: 'owner.key_revoked',
          targetType: 'owner_credential',
          targetId: key.id,
          details: { label: key.label, sessionsRevoked },
          ...auditMeta(meta),
        },
        tx,
      );
      return { id: key.id, revoked: true, sessionsRevoked };
    });
  }

  async regenerateRecoveryCodes(owner: OwnerContext, meta: OwnerRequestMeta) {
    return this.serialFor(owner, async (tx) => {
      const codes = await this.replaceRecoveryCodes(tx, owner.ownerId);
      await this.audit.record(
        { ownerId: owner.ownerId, action: 'owner.recovery_codes_regenerated', ...auditMeta(meta) },
        tx,
      );
      return { recoveryCodes: codes };
    });
  }

  async recoveryCodeStatus(owner: OwnerContext) {
    return this.db.run(async (tx) => ({
      remaining: await tx.ownerRecoveryCode.count({
        where: { ownerId: owner.ownerId, usedAt: null },
      }),
      total: RECOVERY_CODE_COUNT,
    }));
  }

  // ---------------------------------------------------------------- internals

  private async assertRoomForKey(tx: TenantTransaction, ownerId: string): Promise<void> {
    const keys = await this.activeKeys(tx, ownerId);
    if (keys.length >= MAX_ACTIVE_KEYS) {
      throw new PreconditionFailedError(
        `You can register up to ${MAX_ACTIVE_KEYS} keys. Revoke one first.`,
      );
    }
  }

  private async endOtherSessions(tx: TenantTransaction, owner: OwnerContext): Promise<number> {
    const result = await tx.ownerSession.updateMany({
      where: { ownerId: owner.ownerId, revokedAt: null, id: { not: owner.sessionId } },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }

  private async issueEnrollment(
    tx: TenantTransaction,
    ownerId: string,
    purpose: 'initial' | 'recovery',
  ) {
    const now = new Date();
    await tx.ownerEnrollmentToken.updateMany({
      where: { ownerId, usedAt: null },
      data: { usedAt: now },
    });
    const token = generateToken(32);
    const expiresAt = new Date(now.getTime() + getConsoleConfig().enrollmentTtlMs);
    await tx.ownerEnrollmentToken.create({
      data: {
        id: randomUUID(),
        ownerId,
        tokenHash: hashToken(token),
        purpose,
        keysAllowed: REQUIRED_OWNER_KEYS,
        expiresAt,
      },
      select: { id: true },
    });
    return { token, expiresAt };
  }

  private async replaceRecoveryCodes(tx: TenantTransaction, ownerId: string): Promise<string[]> {
    await tx.ownerRecoveryCode.updateMany({
      where: { ownerId, usedAt: null },
      data: { usedAt: new Date() },
    });
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    await tx.ownerRecoveryCode.createMany({
      data: codes.map((code) => ({
        id: randomUUID(),
        ownerId,
        codeHash: hashToken(normalizeRecoveryCode(code)),
      })),
    });
    return codes;
  }

  private async revokeAllAccess(tx: TenantTransaction, ownerId: string): Promise<void> {
    const now = new Date();
    await tx.ownerCredential.updateMany({
      where: { ownerId, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.ownerSession.updateMany({
      where: { ownerId, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.ownerChallenge.updateMany({
      where: { ownerId, usedAt: null },
      data: { usedAt: now },
    });
  }

  private async findEnrollment(tx: TenantTransaction, token: string) {
    const enrollment = await tx.ownerEnrollmentToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        id: true,
        ownerId: true,
        keysAdded: true,
        keysAllowed: true,
        expiresAt: true,
        usedAt: true,
        owner: { select: { status: true } },
      },
    });
    if (
      !enrollment ||
      enrollment.usedAt ||
      enrollment.keysAdded >= enrollment.keysAllowed ||
      enrollment.expiresAt.getTime() <= Date.now() ||
      enrollment.owner.status !== 'active'
    ) {
      throw new UnauthenticatedError(
        'This enrollment link is not valid or has expired. Run the owner command again for a new one.',
      );
    }
    return enrollment;
  }

  private activeKeys(tx: TenantTransaction, ownerId: string) {
    return tx.ownerCredential.findMany({
      where: { ownerId, revokedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true, credentialId: true, transports: true },
    });
  }

  private async registrationOptions(
    tx: TenantTransaction,
    owner: { id: string; email: string; displayName: string },
    binding: string,
  ) {
    const config = getConsoleConfig();
    const existing = await this.activeKeys(tx, owner.id);
    const options = await generateRegistrationOptions({
      rpName: config.rpName,
      rpID: config.rpId,
      userName: owner.email,
      userID: ownerUserHandle(owner.id),
      userDisplayName: owner.displayName,
      attestationType: 'none',
      excludeCredentials: existing.map((key) => ({
        id: key.credentialId,
        transports: key.transports,
      })),
      authenticatorSelection: {
        authenticatorAttachment: 'cross-platform',
        residentKey: 'discouraged',
        requireResidentKey: false,
        userVerification: 'required',
      },
      preferredAuthenticatorType: 'securityKey',
      supportedAlgorithmIDs: SUPPORTED_ALGORITHMS,
    });
    const challengeId = await this.saveChallenge(
      tx,
      owner.id,
      'register',
      options.challenge,
      binding,
    );
    return { challengeId, options };
  }

  /**
   * Failures are returned, not thrown, so the transaction commits and the challenge stays used.
   */
  private async storeCredential(
    tx: TenantTransaction,
    ownerId: string,
    binding: string,
    input: RegistrationInput,
    meta: OwnerRequestMeta,
  ): Promise<string | AppError> {
    const config = getConsoleConfig();
    const challenge = await this.consumeChallenge(tx, input.challengeId, 'register', binding);
    if (!challenge || challenge.ownerId !== ownerId) return failed();
    let verification: VerifiedRegistrationResponse;
    try {
      verification = await verifyRegistrationResponse({
        response: input.response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: config.webOrigin,
        expectedRPID: config.rpId,
        requireUserVerification: true,
        supportedAlgorithmIDs: SUPPORTED_ALGORITHMS,
      });
    } catch {
      return failed();
    }
    if (!verification.verified) return failed();
    const info = verification.registrationInfo;
    // Synced passkeys (phone or cloud password managers) can be copied off the device; the console
    // accepts device-bound security keys only (dual_panel_plan_v2.md section 12).
    if (info.credentialDeviceType !== 'singleDevice' || info.credentialBackedUp) {
      return new PreconditionFailedError(
        'Use a hardware security key. Synced passkeys are not accepted for the Owner Console.',
      );
    }
    const duplicate = await tx.ownerCredential.findUnique({
      where: { credentialId: info.credential.id },
      select: { id: true },
    });
    if (duplicate) return new ConflictError('This security key is already registered.');
    const id = randomUUID();
    const label = input.label.trim().slice(0, 80);
    await tx.ownerCredential.create({
      data: {
        id,
        ownerId,
        credentialId: info.credential.id,
        publicKey: new Uint8Array(info.credential.publicKey),
        counter: BigInt(info.credential.counter),
        transports: [...new Set(info.credential.transports ?? [])].filter((transport) =>
          KNOWN_TRANSPORTS.has(transport),
        ),
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
        label,
      },
      select: { id: true },
    });
    await this.audit.record(
      {
        ownerId,
        action: 'owner.key_added',
        targetType: 'owner_credential',
        targetId: id,
        details: { label },
        ...auditMeta(meta),
      },
      tx,
    );
    return id;
  }

  /** `binding` ties a challenge to the session or enrollment that asked for it. */
  private async saveChallenge(
    tx: TenantTransaction,
    ownerId: string | null,
    purpose: ChallengePurpose,
    challenge: string,
    binding: string | null,
  ): Promise<string> {
    const id = randomUUID();
    await tx.ownerChallenge.create({
      data: {
        id,
        ownerId,
        purpose,
        challenge: binding ? `${binding}|${challenge}` : challenge,
        expiresAt: new Date(Date.now() + getConsoleConfig().challengeTtlMs),
      },
      select: { id: true },
    });
    return id;
  }

  /** Single use: the row is marked used before the response is checked, so a replay always fails. */
  private async consumeChallenge(
    tx: TenantTransaction,
    id: string,
    purpose: ChallengePurpose,
    binding: string | null,
  ): Promise<{ ownerId: string | null; challenge: string } | null> {
    const now = new Date();
    const prefix = binding ? `${binding}|` : '';
    const claimed = await tx.ownerChallenge.updateMany({
      where: {
        id,
        purpose,
        usedAt: null,
        expiresAt: { gt: now },
        ...(prefix ? { challenge: { startsWith: prefix } } : {}),
      },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) return null;
    const row = await tx.ownerChallenge.findUniqueOrThrow({
      where: { id },
      select: { ownerId: true, challenge: true },
    });
    return { ownerId: row.ownerId, challenge: row.challenge.slice(prefix.length) };
  }

  private async checkAssertion(
    tx: TenantTransaction,
    ownerId: string,
    expectedChallenge: string,
    response: AuthenticationResponseJSON,
  ): Promise<boolean> {
    const config = getConsoleConfig();
    const handle = response.response.userHandle;
    if (handle && handle !== Buffer.from(ownerUserHandle(ownerId)).toString('base64url')) {
      return false;
    }
    const key = await tx.ownerCredential.findFirst({
      where: { ownerId, credentialId: response.id, revokedAt: null },
      select: { id: true, credentialId: true, publicKey: true, counter: true, transports: true },
    });
    if (!key) return false;
    // Refuse a login while fewer than the required keys are registered (enrollment not finished).
    const active = await tx.ownerCredential.count({ where: { ownerId, revokedAt: null } });
    if (active < REQUIRED_OWNER_KEYS) return false;
    let result: VerifiedAuthenticationResponse;
    try {
      result = await verifyAuthenticationResponse({
        response,
        expectedChallenge,
        expectedOrigin: config.webOrigin,
        expectedRPID: config.rpId,
        requireUserVerification: true,
        credential: {
          id: key.credentialId,
          publicKey: new Uint8Array(key.publicKey),
          counter: Number(key.counter),
          transports: key.transports,
        },
      });
    } catch {
      return false;
    }
    if (!result.verified) return false;
    if (
      result.authenticationInfo.credentialDeviceType !== 'singleDevice' ||
      result.authenticationInfo.credentialBackedUp
    ) {
      return false;
    }
    await tx.ownerCredential.update({
      where: { id: key.id },
      data: { counter: BigInt(result.authenticationInfo.newCounter), lastUsedAt: new Date() },
      select: { id: true },
    });
    return true;
  }

  private async sendLoginAlert(to: string, at: Date, meta: OwnerRequestMeta): Promise<void> {
    await this.sendAlert(to, 'New sign-in to the ScaleOs Owner Console', [
      'Someone signed in to the Owner Console with one of your security keys.',
      `Time: ${at.toISOString()}`,
      `IP address: ${meta.ip ?? 'unknown'}`,
      `Browser: ${(meta.userAgent ?? 'unknown').slice(0, 200)}`,
      'If this was not you, revoke the key and every session from the console, or run the owner reset command on the server.',
    ]);
  }

  /** Waits briefly for delivery; a slow or failing mail provider never blocks sign-in. */
  private async sendAlert(to: string, subject: string, lines: string[]): Promise<void> {
    const text = lines.join('\n');
    const html = lines
      .map((line) => `<p>${line.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>`)
      .join('');
    const delivery = this.email
      .send({ to, subject, text, html })
      .then((result) => {
        // No address, IP or token in the log line.
        if (!result.delivered)
          this.logger.warn(`owner_alert_not_delivered status=${result.status}`);
      })
      .catch(() => this.logger.warn('owner_alert_not_delivered status=failed'));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      delivery,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ALERT_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
  }
}
