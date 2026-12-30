import { Inject, Injectable } from '@nestjs/common';
import {
  withPlatformAccess,
  type DatabaseClient,
  type TenantTransaction,
} from '@scaleos/database';
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';
import { getAuthConfig, isEmailDeliveryConfigured } from './auth-config';
import type { AuthContext, AuthUserSummary, RequestMeta } from './auth.types';
import { generateToken, hashPassword, hashToken, verifyPassword } from './crypto';
import { EmailService, type EmailDeliveryResult } from './email.service';
import {
  DEFAULT_PASSWORD_POLICY,
  resolvePasswordPolicy,
  validatePasswordStrength,
  type PasswordPolicy,
} from './password-policy';
import { FeatureService } from '../features/feature.service';
import { LIMITS } from '@scaleos/types';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LOCKOUT_MS = 60 * 60 * 1000;

interface UserRecord {
  id: string;
  email: string;
  status: string;
  emailVerifiedAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  profile: {
    firstName: string;
    lastName: string;
    phone: string | null;
    jobTitle: string | null;
    locale: string;
    timezone: string;
    preferences: unknown;
  } | null;
}

export interface UserView {
  id: string;
  email: string;
  status: string;
  emailVerifiedAt: string | null;
  firstName: string;
  lastName: string;
  phone: string | null;
  jobTitle: string | null;
  locale: string;
  timezone: string;
  avatarUrl: string | null;
  preferences: Record<string, unknown>;
  createdAt: string;
}

export interface OrganizationSummaryView {
  organizationId: string;
  name: string;
  slug: string;
  status: string;
  membershipStatus: string;
}

export interface SessionResult {
  sessionToken: string;
  sessionExpiresAt: string;
  user: UserView;
  activeOrganizationId: string | null;
}

export interface RegisterInput {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface VerifiedCredentials {
  userId: string;
  passwordHash: string | null;
}

export interface SessionView {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
}

export interface ForgotPasswordResult {
  message: string;
  emailDelivery: EmailDeliveryResult;
  devResetToken?: string;
  devResetUrl?: string;
}

export interface InvitationAcceptInput {
  firstName?: string;
  lastName?: string;
  password?: string;
}

export interface InvitationPreview {
  organizationId: string;
  organizationName: string;
  email: string;
  roleName: string | null;
  memberType: string;
  status: string;
  expiresAt: string;
  accountExists: boolean;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Case-insensitive exact match. Prisma compiles this to ILIKE, so `%` and `_` must be escaped or
 * `a_b@x.test` would match `axb@x.test` and `%@x.test` would match anyone.
 */
export function exactEmail(email: string): { equals: string; mode: 'insensitive' } {
  return { equals: email.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' };
}

/** audit_events.resource_id holds 120 characters. */
function loginKey(email: string): string {
  const key = `email:${email}`;
  return key.length <= 120 ? key : `email#${hashToken(email)}`;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let dummyHash: Promise<string> | null = null;

function readPreferences(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

export function serializeUser(user: UserRecord): UserView {
  const preferences = readPreferences(user.profile?.preferences);
  const avatarUrl = typeof preferences.avatarUrl === 'string' ? preferences.avatarUrl : null;
  return {
    id: user.id,
    email: user.email,
    status: user.status,
    emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null,
    firstName: user.profile?.firstName ?? '',
    lastName: user.profile?.lastName ?? '',
    phone: user.profile?.phone ?? null,
    jobTitle: user.profile?.jobTitle ?? null,
    locale: user.profile?.locale ?? 'en-IN',
    timezone: user.profile?.timezone ?? 'Asia/Kolkata',
    avatarUrl,
    preferences,
    createdAt: user.createdAt.toISOString(),
  };
}

function passwordViolations(
  password: string,
  policy: PasswordPolicy,
): ValidationError | null {
  const violations = validatePasswordStrength(password, policy);
  if (violations.length === 0) {
    return null;
  }
  return new ValidationError(
    'Password does not meet the security requirements',
    violations.map((message) => ({ path: 'password', message })),
  );
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB_CLIENT) private readonly database: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
    private readonly audit: AuditService,
    private readonly email: EmailService,
    private readonly features: FeatureService,
  ) {}

  async register(input: RegisterInput, meta: RequestMeta): Promise<SessionResult> {
    const email = normalizeEmail(input.email);
    const policyError = passwordViolations(input.password, DEFAULT_PASSWORD_POLICY);
    if (policyError) {
      throw policyError;
    }
    const passwordHash = await hashPassword(input.password);

    return withPlatformAccess(this.platform, async (tx) => {
      const existing = await tx.user.findFirst({
        where: { email: exactEmail(email) },
        select: { id: true },
      });
      if (existing) {
        throw new AppError(
          'CONFLICT',
          409,
          'An account with this email already exists. Sign in instead.',
        );
      }
      const user = await tx.user.create({
        data: {
          email,
          passwordHash,
          status: 'active',
          profile: {
            create: {
              firstName: input.firstName.trim(),
              lastName: input.lastName.trim(),
              phone: input.phone?.trim() || null,
            },
          },
        },
        include: { profile: true },
      });
      const session = await this.createSessionRecord(tx, user.id, null, meta);
      await this.audit.record(tx, {
        organizationId: null,
        actorType: 'user',
        actorUserId: user.id,
        action: 'auth.register',
        resourceType: 'user',
        resourceId: user.id,
        metadata: { email },
        ...this.metaFields(meta),
      });
      return {
        sessionToken: session.token,
        sessionExpiresAt: session.expiresAt.toISOString(),
        user: serializeUser(user),
        activeOrganizationId: null,
      };
    });
  }

  /**
   * Password-only sign-in. POST /auth/login goes through MfaService.login; this refuses accounts
   * with MFA so no other caller can skip the second factor.
   */
  async login(input: LoginInput, meta: RequestMeta): Promise<SessionResult> {
    const { userId } = await this.verifyLoginCredentials(input, meta);
    const mfa = await this.database.userMfa.findUnique({
      where: { userId },
      select: { enabledAt: true },
    });
    if (mfa?.enabledAt) throw new UnauthenticatedError('A second factor is required.');
    return this.completeLogin(userId, meta, 'password');
  }

  /** Checks email, password, lockout and account status without creating a session. */
  async verifyLoginCredentials(input: LoginInput, meta: RequestMeta): Promise<VerifiedCredentials> {
    const email = normalizeEmail(input.email);
    const config = getAuthConfig();
    await this.assertNotLocked(email, config.loginMaxAttempts, config.lockoutBaseMs);

    const user = await this.database.user.findFirst({
      where: { email: exactEmail(email), deletedAt: null },
      include: { profile: true },
    });

    if (!user) {
      // Spend the same hashing time so response timing does not reveal which emails exist.
      dummyHash ??= hashPassword(generateToken());
      await verifyPassword(input.password, await dummyHash);
      await this.recordLoginFailure(email, null, meta);
      throw new UnauthenticatedError('Invalid email or password.');
    }
    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      await this.recordLoginFailure(email, user.id, meta);
      throw new UnauthenticatedError('Invalid email or password.');
    }
    // Account status is only revealed to someone who knows the password.
    if (user.status === 'suspended' || user.status === 'deactivated') {
      await this.recordAuthEvent('auth.login.blocked', user.id, email, 'account_inactive', meta);
      throw new ForbiddenError(
        'Your account is suspended. Contact your organization or platform administrator.',
      );
    }
    if (user.status !== 'active') {
      await this.recordAuthEvent('auth.login.blocked', user.id, email, 'account_pending', meta);
      throw new ForbiddenError('Your account is not active yet.');
    }
    return { userId: user.id, passwordHash: user.passwordHash };
  }

  /** Creates the session once every required factor has been checked. */
  async completeLogin(userId: string, meta: RequestMeta, method: string): Promise<SessionResult> {
    return withPlatformAccess(this.platform, async (tx) => {
      const user = await tx.user.findFirst({
        where: { id: userId, deletedAt: null, status: 'active' },
        include: { profile: true },
      });
      if (!user) throw new UnauthenticatedError('Invalid email or password.');
      const email = user.email;
      await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
      const activeOrganizationId = await this.findDefaultOrganization(tx, user.id);
      const session = await this.createSessionRecord(tx, user.id, activeOrganizationId, meta);
      await this.audit.record(tx, {
        organizationId: activeOrganizationId,
        actorType: 'user',
        actorUserId: user.id,
        action: 'auth.login.succeeded',
        resourceType: 'session',
        resourceId: null,
        metadata: { email, method },
        ...this.metaFields(meta),
      });
      return {
        sessionToken: session.token,
        sessionExpiresAt: session.expiresAt.toISOString(),
        user: serializeUser(user),
        activeOrganizationId,
      };
    });
  }

  async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
    const now = new Date();
    await withPlatformAccess(this.platform, async (tx) => {
      await tx.session.updateMany({
        where: { id: auth.sessionId, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'logout' },
      });
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorType: auth.isPlatformAdmin ? 'platform_admin' : 'user',
        actorUserId: auth.user.id,
        action: 'auth.logout',
        resourceType: 'session',
        resourceId: auth.sessionId,
        ...this.metaFields(meta),
      });
    });
  }

  async logoutAll(auth: AuthContext, meta: RequestMeta): Promise<{ revoked: number }> {
    const now = new Date();
    return withPlatformAccess(this.platform, async (tx) => {
      const result = await tx.session.updateMany({
        where: { userId: auth.user.id, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'logout_all' },
      });
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorType: auth.isPlatformAdmin ? 'platform_admin' : 'user',
        actorUserId: auth.user.id,
        action: 'auth.sessions.revoked_all',
        resourceType: 'user',
        resourceId: auth.user.id,
        metadata: { revoked: result.count },
        ...this.metaFields(meta),
      });
      return { revoked: result.count };
    });
  }

  async listSessions(auth: AuthContext): Promise<SessionView[]> {
    const sessions = await this.database.session.findMany({
      where: { userId: auth.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        lastUsedAt: true,
        expiresAt: true,
      },
    });
    return sessions.map((session) => ({
      id: session.id,
      ipAddress: session.ipAddress,
      userAgent: session.userAgent,
      createdAt: session.createdAt.toISOString(),
      lastUsedAt: session.lastUsedAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      current: session.id === auth.sessionId,
    }));
  }

  async revokeSession(auth: AuthContext, sessionId: string, meta: RequestMeta): Promise<void> {
    if (!UUID_PATTERN.test(sessionId)) throw new NotFoundError('Session not found.');
    await withPlatformAccess(this.platform, async (tx) => {
      const session = await tx.session.findFirst({
        where: { id: sessionId, userId: auth.user.id, revokedAt: null },
      });
      if (!session) {
        throw new NotFoundError('Session not found.');
      }
      await tx.session.update({
        where: { id: session.id },
        data: { revokedAt: new Date(), revokeReason: 'revoked_by_user' },
      });
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'auth.session.revoked',
        resourceType: 'session',
        resourceId: session.id,
        ...this.metaFields(meta),
      });
    });
  }

  async forgotPassword(rawEmail: string, meta: RequestMeta): Promise<ForgotPasswordResult> {
    const email = normalizeEmail(rawEmail);
    const config = getAuthConfig();
    const genericMessage =
      'If an account exists for this email, password reset instructions have been prepared.';
    const user = await this.database.user.findFirst({
      where: { email: exactEmail(email), deletedAt: null },
      select: { id: true, status: true, email: true },
    });

    let token: string | null = null;
    if (user && user.status === 'active') {
      token = generateToken();
      const tokenHash = hashToken(token);
      const expiresAt = new Date(Date.now() + config.passwordResetTtlMs);
      await withPlatformAccess(this.platform, async (tx) => {
        await tx.authToken.updateMany({
          where: { userId: user.id, purpose: 'password_reset', consumedAt: null },
          data: { consumedAt: new Date() },
        });
        await tx.authToken.create({
          data: { userId: user.id, purpose: 'password_reset', tokenHash, expiresAt },
        });
        await this.audit.record(tx, {
          organizationId: null,
          actorType: 'system',
          actorUserId: user.id,
          action: 'auth.password_reset.requested',
          resourceType: 'user',
          resourceId: user.id,
          metadata: { email },
          ...this.metaFields(meta),
        });
      });
    }

    const notConfigured: EmailDeliveryResult = {
      delivered: false,
      status: 'not_configured',
      message:
        'Email delivery is not configured on this server. Configure EMAIL_PROVIDER, the provider key and EMAIL_FROM to send password reset emails.',
    };

    // The public answer depends only on server configuration, never on whether the account exists.
    const publicDelivery: EmailDeliveryResult = this.email.isConfigured()
      ? { delivered: true, status: 'sent', message: 'Email sent.' }
      : notConfigured;
    if (!token || !user) {
      return { message: genericMessage, emailDelivery: publicDelivery };
    }

    const resetUrl = `${config.webUrl}/reset-password?token=${encodeURIComponent(token)}`;
    const delivery = await this.email.send({
      to: user.email,
      subject: 'Reset your ScaleOs password',
      text: `Reset your ScaleOs password using this single-use link: ${resetUrl}\nThe link expires in ${Math.round(config.passwordResetTtlMs / 60000)} minutes. If you did not request this, ignore this email.`,
      html: `<p>We received a request to reset your ScaleOs password.</p><p><a href="${resetUrl}">Reset your password</a></p><p>This single-use link expires in ${Math.round(config.passwordResetTtlMs / 60000)} minutes. If you did not request this, you can ignore this email.</p>`,
    });

    if (!delivery.delivered && config.devReturnTokens) {
      return {
        message: genericMessage,
        emailDelivery: delivery,
        devResetToken: token,
        devResetUrl: resetUrl,
      };
    }
    return { message: genericMessage, emailDelivery: publicDelivery };
  }

  async resetPassword(
    token: string,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const policyError = passwordViolations(newPassword, DEFAULT_PASSWORD_POLICY);
    if (policyError) {
      throw policyError;
    }
    const passwordHash = await hashPassword(newPassword);
    const tokenHash = hashToken(token);
    const now = new Date();

    await withPlatformAccess(this.platform, async (tx) => {
      const record = await tx.authToken.findUnique({
        where: { tokenHash },
        include: { user: { select: { id: true, status: true, deletedAt: true } } },
      });
      if (
        !record ||
        record.purpose !== 'password_reset' ||
        record.consumedAt ||
        record.expiresAt.getTime() <= now.getTime() ||
        !record.user ||
        record.user.deletedAt
      ) {
        throw new ValidationError(
          'This password reset link is invalid or has expired. Request a new one.',
          [{ path: 'token', message: 'Invalid or expired reset token' }],
        );
      }
      if (record.user.status !== 'active') {
        throw new ForbiddenError('This account is not active.');
      }
      const consumed = await tx.authToken.updateMany({
        where: { id: record.id, consumedAt: null },
        data: { consumedAt: now },
      });
      if (consumed.count === 0) {
        throw new ValidationError('This password reset link has already been used.', [
          { path: 'token', message: 'Reset token already used' },
        ]);
      }
      await tx.user.update({
        where: { id: record.user.id },
        data: { passwordHash },
      });
      await tx.session.updateMany({
        where: { userId: record.user.id, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'password_reset' },
      });
      await this.audit.record(tx, {
        organizationId: null,
        actorType: 'user',
        actorUserId: record.user.id,
        action: 'auth.password_reset.completed',
        resourceType: 'user',
        resourceId: record.user.id,
        ...this.metaFields(meta),
      });
    });

    return { message: 'Your password has been reset. Sign in with your new password.' };
  }

  async changePassword(
    auth: AuthContext,
    currentPassword: string,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const user = await this.database.user.findUnique({
      where: { id: auth.user.id },
      select: { id: true, passwordHash: true },
    });
    if (!user) {
      throw new UnauthenticatedError();
    }
    const valid = await verifyPassword(currentPassword, user.passwordHash);
    if (!valid) {
      throw new ValidationError('Your current password is incorrect.', [
        { path: 'currentPassword', message: 'Current password is incorrect' },
      ]);
    }
    const policy = await this.resolvePolicyForUser(auth);
    const policyError = passwordViolations(newPassword, policy);
    if (policyError) {
      throw policyError;
    }
    const passwordHash = await hashPassword(newPassword);
    const now = new Date();
    await withPlatformAccess(this.platform, async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: auth.sessionId } },
        data: { revokedAt: now, revokeReason: 'password_changed' },
      });
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorType: auth.isPlatformAdmin ? 'platform_admin' : 'user',
        actorUserId: user.id,
        action: 'auth.password_changed',
        resourceType: 'user',
        resourceId: user.id,
        ...this.metaFields(meta),
      });
    });
    return { message: 'Your password has been updated. Other sessions were signed out.' };
  }

  async getMe(auth: AuthContext): Promise<{
    user: AuthUserSummary;
    organizations: OrganizationSummaryView[];
    activeOrganizationId: string | null;
    roleKeys: string[];
    permissions: string[];
    platformPermissions: string[];
    isPlatformAdmin: boolean;
    flags: { emailDeliveryConfigured: boolean };
    csrfToken: string;
  }> {
    const organizations = await withPlatformAccess(this.platform, async (tx) => {
      const memberships = await tx.organizationMembership.findMany({
        where: {
          userId: auth.user.id,
          deletedAt: null,
          status: { in: ['active', 'suspended'] },
          organization: { deletedAt: null },
        },
        include: { organization: { select: { id: true, name: true, slug: true, status: true } } },
        orderBy: { createdAt: 'asc' },
      });
      return memberships.map((membership) => ({
        organizationId: membership.organizationId,
        name: membership.organization.name,
        slug: membership.organization.slug,
        status: membership.organization.status,
        membershipStatus: membership.status,
      }));
    });

    return {
      user: auth.user,
      organizations,
      activeOrganizationId: auth.organizationId,
      roleKeys: auth.roleKeys,
      permissions: auth.permissions,
      platformPermissions: auth.platformPermissions,
      isPlatformAdmin: auth.isPlatformAdmin,
      flags: { emailDeliveryConfigured: isEmailDeliveryConfigured() },
      csrfToken: auth.csrfToken,
    };
  }

  async switchOrganization(
    auth: AuthContext,
    organizationId: string,
    meta: RequestMeta,
  ): Promise<{ organizationId: string; name: string; slug: string; status: string }> {
    return withPlatformAccess(this.platform, async (tx) => {
      const membership = await tx.organizationMembership.findFirst({
        where: { organizationId, userId: auth.user.id, deletedAt: null },
        include: {
          organization: { select: { id: true, name: true, slug: true, status: true, deletedAt: true } },
        },
      });
      if (!membership || membership.organization.deletedAt) {
        throw new ForbiddenError('You do not have access to this organization');
      }
      if (membership.status !== 'active') {
        throw new ForbiddenError('Your membership in this organization is not active');
      }
      if (membership.organization.status === 'suspended') {
        throw new AppError(
          'ORGANIZATION_SUSPENDED',
          403,
          'This organization is suspended. Contact ScaleOs support.',
        );
      }
      await tx.session.update({
        where: { id: auth.sessionId },
        data: { activeOrganizationId: organizationId },
      });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'organization.switched',
        resourceType: 'organization',
        resourceId: organizationId,
        ...this.metaFields(meta),
      });
      return {
        organizationId,
        name: membership.organization.name,
        slug: membership.organization.slug,
        status: membership.organization.status,
      };
    });
  }

  async previewInvitation(token: string): Promise<InvitationPreview> {
    const now = Date.now();
    return withPlatformAccess(this.platform, async (tx) => {
      const invitation = await tx.organizationInvitation.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { organization: { select: { id: true, name: true, status: true, deletedAt: true } } },
      });
      if (!invitation || invitation.organization.deletedAt) {
        throw new NotFoundError('This invitation link is invalid.');
      }
      let status: string = invitation.status;
      if (status === 'pending' && invitation.expiresAt.getTime() <= now) {
        status = 'expired';
      }
      const role = invitation.roleId
        ? await tx.role.findFirst({
            where: { id: invitation.roleId, organizationId: invitation.organizationId },
            select: { name: true },
          })
        : null;
      const existingUser = await tx.user.findFirst({
        where: { email: exactEmail(invitation.email), deletedAt: null },
        select: { id: true },
      });
      return {
        organizationId: invitation.organizationId,
        organizationName: invitation.organization.name,
        email: invitation.email,
        roleName: role?.name ?? null,
        memberType: invitation.memberType,
        status,
        expiresAt: invitation.expiresAt.toISOString(),
        accountExists: existingUser !== null,
      };
    });
  }

  async acceptInvitation(
    token: string,
    input: InvitationAcceptInput,
    auth: AuthContext | null,
    meta: RequestMeta,
  ): Promise<SessionResult & { organizationId: string; organizationName: string; createdAccount: boolean }> {
    const now = new Date();
    const config = getAuthConfig();

    return withPlatformAccess(this.platform, async (tx) => {
      const invitation = await tx.organizationInvitation.findUnique({
        where: { tokenHash: hashToken(token) },
        include: {
          organization: { select: { id: true, name: true, status: true, deletedAt: true } },
        },
      });
      if (!invitation || invitation.organization.deletedAt) {
        throw new NotFoundError('This invitation link is invalid.');
      }
      if (invitation.status === 'accepted') {
        throw new AppError('CONFLICT', 409, 'This invitation has already been accepted.');
      }
      if (invitation.status === 'revoked') {
        throw new AppError('CONFLICT', 409, 'This invitation has been revoked.');
      }
      if (invitation.status === 'expired' || invitation.expiresAt.getTime() <= now.getTime()) {
        if (invitation.status === 'pending') {
          await tx.organizationInvitation.update({
            where: { id: invitation.id },
            data: { status: 'expired' },
          });
        }
        throw new AppError(
          'PRECONDITION_FAILED',
          412,
          'This invitation has expired. Ask an organization administrator to resend it.',
        );
      }
      if (invitation.organization.status === 'suspended') {
        throw new AppError('ORGANIZATION_SUSPENDED', 403, 'This organization is suspended.');
      }

      const email = invitation.email.toLowerCase();
      const existingUser = await tx.user.findFirst({
        where: { email: exactEmail(email) },
        include: { profile: true },
      });
      if (existingUser?.deletedAt) {
        throw new ForbiddenError('This account is not active.');
      }

      let user: UserRecord;
      let createdAccount = false;
      if (existingUser) {
        if (!auth || auth.user.id !== existingUser.id) {
          throw new UnauthenticatedError(
            'Sign in with the invited email address to accept this invitation.',
          );
        }
        user = existingUser;
      } else {
        if (!input.firstName?.trim() || !input.lastName?.trim() || !input.password) {
          throw new ValidationError(
            'Create your account to accept the invitation.',
            [
              { path: 'firstName', message: 'First name is required' },
              { path: 'lastName', message: 'Last name is required' },
              { path: 'password', message: 'Password is required' },
            ],
          );
        }
        const orgSettings = await tx.organizationSetting.findUnique({
          where: { id: invitation.organizationId },
          select: { securitySettings: true },
        });
        const policy = resolvePasswordPolicy(orgSettings?.securitySettings ?? null);
        const policyError = passwordViolations(input.password, policy);
        if (policyError) {
          throw policyError;
        }
        const passwordHash = await hashPassword(input.password);
        user = await tx.user.create({
          data: {
            email,
            passwordHash,
            status: 'active',
            profile: {
              create: {
                firstName: input.firstName.trim(),
                lastName: input.lastName.trim(),
              },
            },
          },
          include: { profile: true },
        });
        createdAccount = true;
      }

      const role = invitation.roleId
        ? await tx.role.findFirst({
            where: {
              id: invitation.roleId,
              organizationId: invitation.organizationId,
              deletedAt: null,
              isAssignable: true,
            },
            select: { id: true, key: true },
          })
        : null;
      if (invitation.roleId && !role) {
        throw new AppError(
          'PRECONDITION_FAILED',
          412,
          'The role for this invitation is no longer available. Ask an administrator to resend the invitation.',
        );
      }

      const existingMembership = await tx.organizationMembership.findUnique({
        where: {
          organizationId_userId: {
            organizationId: invitation.organizationId,
            userId: user.id,
          },
        },
      });
      if (invitation.memberType === 'internal' && existingMembership?.status !== 'active') {
        const activeInternal = await tx.organizationMembership.count({
          where: { organizationId: invitation.organizationId, status: 'active', memberType: 'internal', deletedAt: null },
        });
        await this.features.assertWithinLimit(invitation.organizationId, LIMITS.seats, activeInternal);
      }
      if (existingMembership) {
        await tx.organizationMembership.update({
          where: { id: existingMembership.id },
          data: {
            status: 'active',
            deletedAt: null,
            joinedAt: existingMembership.joinedAt ?? now,
          },
        });
      } else {
        await tx.organizationMembership.create({
          data: {
            organizationId: invitation.organizationId,
            userId: user.id,
            memberType: invitation.memberType,
            status: 'active',
            joinedAt: now,
            invitedBy: invitation.invitedBy,
          },
        });
      }

      if (role) {
        const existingAssignment = await tx.userRoleAssignment.findFirst({
          where: {
            userId: user.id,
            roleId: role.id,
            organizationId: invitation.organizationId,
            scopeType: 'organization',
            scopeId: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          select: { id: true },
        });
        if (!existingAssignment) {
          await tx.userRoleAssignment.create({
            data: {
              userId: user.id,
              roleId: role.id,
              organizationId: invitation.organizationId,
              scopeType: 'organization',
              scopeId: null,
              assignedBy: invitation.invitedBy,
            },
          });
        }
      }

      if (invitation.departmentId && role) {
        const department = await tx.department.findFirst({
          where: {
            id: invitation.departmentId,
            organizationId: invitation.organizationId,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (department) {
          const scopedAssignment = await tx.userRoleAssignment.findFirst({
            where: {
              userId: user.id,
              roleId: role.id,
              organizationId: invitation.organizationId,
              scopeType: 'department',
              scopeId: department.id,
              OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            },
            select: { id: true },
          });
          if (!scopedAssignment) {
            await tx.userRoleAssignment.create({
              data: {
                userId: user.id,
                roleId: role.id,
                organizationId: invitation.organizationId,
                scopeType: 'department',
                scopeId: department.id,
                assignedBy: invitation.invitedBy,
              },
            });
          }
        }
      }

      await tx.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: 'accepted', acceptedAt: now, acceptedBy: user.id },
      });

      await this.audit.record(tx, {
        organizationId: invitation.organizationId,
        actorType: 'user',
        actorUserId: user.id,
        action: 'invitation.accepted',
        resourceType: 'organization_invitation',
        resourceId: invitation.id,
        metadata: { email, createdAccount },
        ...this.metaFields(meta),
      });

      let sessionToken: string;
      let expiresAt: Date;
      if (auth && !createdAccount) {
        sessionToken = '';
        expiresAt = new Date(now.getTime() + config.sessionTtlMs);
      } else {
        const session = await this.createSessionRecord(
          tx,
          user.id,
          invitation.organizationId,
          meta,
        );
        sessionToken = session.token;
        expiresAt = session.expiresAt;
      }

      return {
        sessionToken,
        sessionExpiresAt: expiresAt.toISOString(),
        user: serializeUser(user),
        activeOrganizationId: invitation.organizationId,
        organizationId: invitation.organizationId,
        organizationName: invitation.organization.name,
        createdAccount,
      };
    });
  }

  private async resolvePolicyForUser(auth: AuthContext): Promise<PasswordPolicy> {
    const organizationId = auth.organizationId;
    if (!organizationId) {
      return DEFAULT_PASSWORD_POLICY;
    }
    return withPlatformAccess(this.platform, async (tx) => {
      const settings = await tx.organizationSetting.findUnique({
        where: { id: organizationId },
        select: { securitySettings: true },
      });
      return resolvePasswordPolicy(settings?.securitySettings ?? null);
    });
  }

  private async findDefaultOrganization(
    tx: TenantTransaction,
    userId: string,
  ): Promise<string | null> {
    const membership = await tx.organizationMembership.findFirst({
      where: {
        userId,
        status: 'active',
        deletedAt: null,
        organization: { status: 'active', deletedAt: null },
      },
      orderBy: { createdAt: 'asc' },
      select: { organizationId: true },
    });
    return membership?.organizationId ?? null;
  }

  private async createSessionRecord(
    tx: TenantTransaction,
    userId: string,
    activeOrganizationId: string | null,
    meta: RequestMeta,
  ): Promise<{ token: string; expiresAt: Date }> {
    const config = getAuthConfig();
    const token = generateToken();
    const expiresAt = new Date(Date.now() + config.sessionTtlMs);
    await tx.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        activeOrganizationId,
        ipAddress: meta.ip ? meta.ip.slice(0, 64) : null,
        userAgent: meta.userAgent ? meta.userAgent.slice(0, 500) : null,
        expiresAt,
      },
    });
    return { token, expiresAt };
  }

  private async assertNotLocked(
    email: string,
    maxAttempts: number,
    baseLockMs: number,
  ): Promise<void> {
    const since = new Date(Date.now() - DAY_MS);
    // Login failures have no workspace, so only the platform client can see them through RLS.
    const failures = await withPlatformAccess(this.platform, async (tx) => {
      const lastReset = await tx.auditEvent.findFirst({
        where: {
          action: 'auth.password_reset.completed',
          createdAt: { gt: since },
          resourceId: {
            in: (
              await tx.user.findMany({ where: { email: exactEmail(email) }, select: { id: true } })
            ).map((row) => row.id),
          },
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      return tx.auditEvent.findMany({
        where: {
          action: 'auth.login.failed',
          resourceType: 'auth',
          resourceId: loginKey(email),
          createdAt: { gt: lastReset?.createdAt ?? since },
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
        take: 100,
      });
    });
    if (failures.length < maxAttempts) {
      return;
    }
    const exponent = Math.floor((failures.length - maxAttempts) / maxAttempts);
    const lockMs = Math.min(baseLockMs * 2 ** exponent, MAX_LOCKOUT_MS);
    const lastFailure = failures[0]?.createdAt.getTime() ?? 0;
    const remaining = lastFailure + lockMs - Date.now();
    if (remaining > 0) {
      throw new AppError(
        'RATE_LIMITED',
        429,
        `Too many failed sign-in attempts. Try again in ${Math.ceil(remaining / 1000)} seconds.`,
      );
    }
  }

  private async recordLoginFailure(
    email: string,
    userId: string | null,
    meta: RequestMeta,
  ): Promise<void> {
    await this.recordAuthEvent('auth.login.failed', userId, email, 'invalid_credentials', meta);
  }

  private async recordAuthEvent(
    action: string,
    userId: string | null,
    email: string,
    reason: string,
    meta: RequestMeta,
  ): Promise<void> {
    await this.audit.recordInPlatformScope(this.platform, {
      organizationId: null,
      actorType: userId ? 'user' : 'system',
      actorUserId: userId,
      action,
      resourceType: 'auth',
      resourceId: loginKey(email),
      metadata: { email, reason },
      ...this.metaFields(meta),
    });
  }

  private metaFields(meta: RequestMeta): {
    actorIp: string | null;
    actorUserAgent: string | null;
    requestId: string | null;
  } {
    return {
      actorIp: meta.ip,
      actorUserAgent: meta.userAgent,
      requestId: meta.requestId,
    };
  }
}
