import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient, TenantTransaction } from '@scaleos/database';
import { AppError, UnauthenticatedError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import {
  DB_CLIENT,
  PLATFORM_DB_CLIENT,
  type PlatformDatabaseClient,
} from '../database/database.service';
import type { RequestMeta } from './auth.types';
import { verifyPassword } from './crypto';
import { getMfaConfig } from './mfa-config';

export type LockoutScope = 'mfa' | 'reauth';

export type UserAuthLockout = Awaited<
  ReturnType<TenantTransaction['userAuthLockout']['findUniqueOrThrow']>
>;

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LOCKOUT_MS = DAY_MS;
const REAUTH_MAX_ATTEMPTS = 5;

export function lockedError(lockedUntil: Date): AppError {
  const seconds = Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 1000));
  const minutes = Math.ceil(seconds / 60);
  return new AppError(
    'RATE_LIMITED',
    429,
    `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    { headers: { 'Retry-After': String(seconds) } },
  );
}

export function invalidField(path: string, message: string): ValidationError {
  return new ValidationError(message, [{ path, message }]);
}

export interface SecurityEvent {
  action: string;
  userId: string;
  meta: RequestMeta;
  resourceType?: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
}

/** Shared by MFA and passkeys: audit, per-user lockouts and password re-authentication. */
@Injectable()
export class MfaSecurityService {
  constructor(
    @Inject(DB_CLIENT) private readonly database: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
    private readonly audit: AuditService,
  ) {}

  /** Account security events belong to the user, so they are recorded without a workspace. */
  async record(event: SecurityEvent): Promise<void> {
    await this.audit.recordInPlatformScope(this.platform, {
      organizationId: null,
      actorType: 'user',
      actorUserId: event.userId,
      actorIp: event.meta.ip,
      actorUserAgent: event.meta.userAgent,
      requestId: event.meta.requestId,
      action: event.action,
      resourceType: event.resourceType ?? 'user',
      resourceId: event.resourceId ?? event.userId,
      metadata: event.metadata,
    });
  }

  /**
   * Locks this user's counter row until the transaction ends. Every check for one user runs one at
   * a time, so parallel guesses cannot exceed the limits.
   */
  async lock(tx: TenantTransaction, userId: string, scope: LockoutScope): Promise<UserAuthLockout> {
    await tx.$executeRaw`
      INSERT INTO user_auth_lockouts (user_id, scope) VALUES (${userId}::uuid, ${scope})
      ON CONFLICT (user_id, scope) DO NOTHING`;
    await tx.$queryRaw`
      SELECT 1 FROM user_auth_lockouts
      WHERE user_id = ${userId}::uuid AND scope = ${scope} FOR UPDATE`;
    return tx.userAuthLockout.findUniqueOrThrow({ where: { userId_scope: { userId, scope } } });
  }

  activeLock(row: UserAuthLockout | null, now: Date = new Date()): Date | null {
    return row?.lockedUntil && row.lockedUntil > now ? row.lockedUntil : null;
  }

  async assertUnlocked(userId: string, scope: LockoutScope): Promise<void> {
    const row = await this.database.userAuthLockout.findUnique({
      where: { userId_scope: { userId, scope } },
    });
    const until = this.activeLock(row);
    if (until) throw lockedError(until);
  }

  /** Counts a failure. Returns the lock expiry when this failure starts a lockout. */
  async fail(tx: TenantTransaction, row: UserAuthLockout, now: Date): Promise<Date | null> {
    const config = getMfaConfig();
    const max = row.scope === 'reauth' ? REAUTH_MAX_ATTEMPTS : config.userMaxAttempts;
    const stale = !row.lastFailedAt || now.getTime() - row.lastFailedAt.getTime() > DAY_MS;
    const failures = (stale ? 0 : row.failedAttempts) + 1;
    let lockouts = stale ? 0 : row.lockoutCount;
    let lockedUntil: Date | null = null;
    if (failures >= max) {
      lockedUntil = new Date(
        now.getTime() + Math.min(config.lockoutMs * 2 ** Math.min(lockouts, 10), MAX_LOCKOUT_MS),
      );
      lockouts += 1;
    }
    await tx.userAuthLockout.update({
      where: { userId_scope: { userId: row.userId, scope: row.scope } },
      data: {
        failedAttempts: lockedUntil ? 0 : failures,
        lockoutCount: lockouts,
        lastFailedAt: now,
        lockedUntil,
      },
    });
    return lockedUntil;
  }

  async clear(tx: TenantTransaction, userId: string, scope: LockoutScope): Promise<void> {
    await tx.userAuthLockout.updateMany({
      where: { userId, scope },
      data: { failedAttempts: 0, lockoutCount: 0, lastFailedAt: null, lockedUntil: null },
    });
  }

  /** Confirms the signed-in user's current password before a sensitive security change. */
  async reauthenticate(userId: string, password: string, meta: RequestMeta): Promise<void> {
    const user = await this.database.user.findFirst({
      where: { id: userId, deletedAt: null, status: 'active' },
      select: { passwordHash: true },
    });
    if (!user) throw new UnauthenticatedError();
    if (!user.passwordHash) {
      throw invalidField('password', 'Set a password on your account before changing this.');
    }
    const outcome = await this.database.$transaction(
      async (tx) => {
        const row = await this.lock(tx, userId, 'reauth');
        const now = new Date();
        const locked = this.activeLock(row, now);
        if (locked) return { ok: false, locked, started: false };
        if (await verifyPassword(password, user.passwordHash)) {
          await this.clear(tx, userId, 'reauth');
          return { ok: true, locked: null, started: false };
        }
        const started = await this.fail(tx, row, now);
        return { ok: false, locked: started, started: started !== null };
      },
      { maxWait: 5000, timeout: 10_000 },
    );
    if (outcome.ok) return;
    if (outcome.started) {
      await this.record({ action: 'auth.reauth.locked', userId, meta });
    }
    if (outcome.locked) throw lockedError(outcome.locked);
    throw invalidField('password', 'Your password is incorrect.');
  }
}
