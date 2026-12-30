import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { withPlatformAccess, type DatabaseClient } from '@scaleos/database';
import {
  AppError,
  ForbiddenError,
  UnauthenticatedError,
  ValidationError,
} from '@scaleos/shared';
import type { Response } from 'express';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';
import {
  getAuthConfig,
  isEmailDeliveryConfigured,
  type AuthConfig,
} from './auth-config';
import {
  CORE_FEATURE_KEY,
  IGNORE_SESSION_KEY,
  IS_PUBLIC_KEY,
  MEMBER_ACCESS_KEY,
  ORGANIZATION_OPTIONAL_KEY,
  REQUIRED_FEATURES_KEY,
  REQUIRED_PERMISSIONS_KEY,
  REQUIRED_PLATFORM_PERMISSIONS_KEY,
  type AuthContext,
  type AuthUserSummary,
  type AuthenticatedRequest,
} from './auth.types';
import { csrfTokenFor, hashToken, safeEqualText } from './crypto';
import { PermissionService } from './permission.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LAST_USED_REFRESH_MS = 5 * 60 * 1000;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) {
    return result;
  }
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) {
      continue;
    }
    const name = part.slice(0, index).trim();
    const rawValue = part.slice(index + 1).trim();
    if (!name) {
      continue;
    }
    try {
      result[name] = decodeURIComponent(rawValue);
    } catch {
      result[name] = rawValue;
    }
  }
  return result;
}

export function isEmailDeliveryAvailable(config: AuthConfig = getAuthConfig()): boolean {
  return isEmailDeliveryConfigured(config);
}

function toUserSummary(user: {
  id: string;
  email: string;
  status: string;
  emailVerifiedAt: Date | null;
  profile: {
    firstName: string;
    lastName: string;
    phone: string | null;
    jobTitle: string | null;
    locale: string;
    timezone: string;
    preferences: unknown;
  } | null;
}): AuthUserSummary {
  const preferences =
    user.profile?.preferences && typeof user.profile.preferences === 'object'
      ? (user.profile.preferences as Record<string, unknown>)
      : {};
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
  };
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(DB_CLIENT) private readonly database: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
    private readonly permissions: PermissionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();
    const response = http.getResponse<Response>();
    const handler = context.getHandler();
    const controllerType = context.getClass();

    request.meta = {
      ip: request.ip ?? null,
      userAgent: request.header('user-agent') ?? null,
      requestId:
        typeof response.locals.requestId === 'string' ? response.locals.requestId : null,
    };

    const isPublic =
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [handler, controllerType]) ?? false;
    const requiredPermissions =
      this.reflector.getAllAndOverride<string[]>(REQUIRED_PERMISSIONS_KEY, [
        handler,
        controllerType,
      ]) ?? [];
    const requiredPlatformPermissions =
      this.reflector.getAllAndOverride<string[]>(REQUIRED_PLATFORM_PERMISSIONS_KEY, [
        handler,
        controllerType,
      ]) ?? [];
    const organizationOptional =
      this.reflector.getAllAndOverride<boolean>(ORGANIZATION_OPTIONAL_KEY, [
        handler,
        controllerType,
      ]) ?? false;
    const memberAccess =
      this.reflector.getAllAndOverride<boolean>(MEMBER_ACCESS_KEY, [handler, controllerType]) ?? false;
    const requiredFeatures =
      this.reflector.getAllAndOverride<string[]>(REQUIRED_FEATURES_KEY, [handler, controllerType]) ?? [];
    const coreFeature =
      this.reflector.getAllAndOverride<boolean>(CORE_FEATURE_KEY, [handler, controllerType]) ?? false;

    // Deny by default: every route must say who may call it, and workspace routes must say which
    // feature they belong to. apps/api/test/route-policy.test.ts checks this for every route.
    const declared =
      isPublic ||
      organizationOptional ||
      memberAccess ||
      requiredPermissions.length > 0 ||
      requiredPlatformPermissions.length > 0;
    if (!declared) {
      throw new ForbiddenError('This route has no access policy');
    }
    const workspaceScoped = memberAccess || requiredPermissions.length > 0;
    if (workspaceScoped && requiredFeatures.length === 0 && !coreFeature) {
      throw new ForbiddenError('This route has no feature policy');
    }

    this.enforceSameOrigin(request);

    const config = getAuthConfig();
    const token = parseCookies(request.headers.cookie)[config.cookieName];
    let auth: AuthContext | null = null;

    const ignoreSession =
      isPublic &&
      (this.reflector.getAllAndOverride<boolean>(IGNORE_SESSION_KEY, [handler, controllerType]) ?? false);
    if (token && !ignoreSession) {
      auth = await this.resolveAuthContext(
        request,
        token,
        requiredPermissions,
        !workspaceScoped,
      );
    }

    // CSRF: any state-changing request made with a live session must carry that session's token.
    if (auth && !SAFE_METHODS.has(request.method.toUpperCase())) {
      const sent = request.header('x-csrf-token') ?? '';
      if (!sent || !safeEqualText(sent, auth.csrfToken)) {
        throw new AppError('FORBIDDEN', 403, 'Your session security token is missing or out of date. Reload the page and try again.');
      }
    }

    if (isPublic) {
      if (auth) {
        request.auth = auth;
      }
      return true;
    }

    if (!auth) {
      throw new UnauthenticatedError();
    }
    request.auth = auth;

    if (requiredPlatformPermissions.length > 0) {
      for (const permission of requiredPlatformPermissions) {
        if (!auth.platformPermissions.includes(permission)) {
          throw new ForbiddenError();
        }
      }
      return true;
    }

    if (requiredPermissions.length > 0) {
      if (!auth.organizationId) {
        throw new ForbiddenError('An active organization is required for this action');
      }
      for (const permission of requiredPermissions) {
        if (!auth.permissions.includes(permission)) {
          throw new ForbiddenError();
        }
      }
      return true;
    }

    if (!organizationOptional && !auth.organizationId) {
      throw new ForbiddenError('An active organization is required for this action');
    }

    return true;
  }

  private enforceSameOrigin(request: AuthenticatedRequest): void {
    const method = request.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return;
    }
    const origin = request.header('origin');
    if (!origin) {
      return;
    }
    const config = getAuthConfig();
    const allowedOrigins = new Set<string>([config.webUrl]);
    const configured = process.env.CORS_ORIGINS;
    if (configured) {
      for (const item of configured.split(',')) {
        const trimmed = item.trim();
        if (trimmed) {
          allowedOrigins.add(trimmed.replace(/\/$/, ''));
        }
      }
    }
    const host = request.header('host');
    if (host) {
      allowedOrigins.add(`http://${host}`);
      allowedOrigins.add(`https://${host}`);
    }
    const normalized = origin.replace(/\/$/, '');
    if (!allowedOrigins.has(normalized)) {
      throw new ForbiddenError('Cross-origin requests are not allowed for this action');
    }
  }

  private async resolveAuthContext(
    request: AuthenticatedRequest,
    token: string,
    requiredPermissions: string[],
    outsideWorkspace: boolean,
  ): Promise<AuthContext | null> {
    const session = await this.database.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { include: { profile: true } } },
    });
    if (!session || session.revokedAt) {
      return null;
    }
    if (session.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    const idleMs = getAuthConfig().sessionIdleMs;
    if (Date.now() - session.lastUsedAt.getTime() > idleMs) {
      await this.database.session.update({
        where: { id: session.id },
        data: { revokedAt: new Date(), revokeReason: 'idle_timeout' },
      });
      return null;
    }
    if (Date.now() - session.lastUsedAt.getTime() > LAST_USED_REFRESH_MS) {
      const touchedAt = new Date();
      await this.database.session.update({
        where: { id: session.id },
        data: { lastUsedAt: touchedAt },
      });
      session.lastUsedAt = touchedAt;
    }
    const user = session.user;
    if (!user || user.deletedAt) {
      return null;
    }
    if (user.status === 'suspended' || user.status === 'deactivated') {
      throw new AppError(
        'FORBIDDEN',
        403,
        'Your account is not active. Contact your organization administrator.',
      );
    }
    if (user.status !== 'active') {
      throw new AppError('FORBIDDEN', 403, 'Your account is not active.');
    }

    const headerOrgId = request.header('x-organization-id')?.trim();
    if (headerOrgId && !UUID_PATTERN.test(headerOrgId)) {
      throw new ValidationError('x-organization-id must be a valid organization id', [
        { path: 'x-organization-id', message: 'Invalid organization id' },
      ]);
    }
    const explicitOrgRequest = Boolean(headerOrgId);
    const candidateOrgId = headerOrgId || session.activeOrganizationId;

    const resolved = await withPlatformAccess(this.platform, async (tx) => {
      const platformAccess = await this.permissions.getPlatformAccess(tx, user.id);
      let organizationId: string | null = null;
      let organizationStatus: string | null = null;
      let membershipId: string | null = null;
      let membershipStatus: string | null = null;
      let memberType: string | null = null;
      let clientCompanyId: string | null = null;
      let roleKeys: string[] = [];
      let organizationPermissions: string[] = [];

      if (candidateOrgId) {
        const membership = await tx.organizationMembership.findFirst({
          where: { organizationId: candidateOrgId, userId: user.id, deletedAt: null },
          include: { organization: { select: { id: true, status: true, deletedAt: true } } },
        });
        if (membership && !membership.organization.deletedAt) {
          organizationId = membership.organizationId;
          organizationStatus = membership.organization.status;
          membershipId = membership.id;
          membershipStatus = membership.status;
          memberType = membership.memberType;
          clientCompanyId = membership.clientCompanyId;
          if (membership.status === 'active') {
            const access = await this.permissions.getOrganizationAccess(
              tx,
              user.id,
              membership.organizationId,
            );
            roleKeys = access.roleKeys;
            organizationPermissions = access.permissions;
            // Collaborators see only what is marked visible to clients.
            if (roleKeys.includes('client_collaborator') && !roleKeys.includes('org_owner')) memberType = 'client';
          }
        }
      }

      return {
        platformAccess,
        organizationId,
        organizationStatus,
        membershipId,
        membershipStatus,
        memberType,
        clientCompanyId,
        roleKeys,
        organizationPermissions,
      };
    });

    if (explicitOrgRequest) {
      if (!resolved.organizationId) {
        throw new ForbiddenError('You do not have access to this organization');
      }
      if (resolved.membershipStatus !== 'active') {
        throw new ForbiddenError('Your membership in this organization is not active');
      }
    }

    const suspended = Boolean(resolved.organizationId) && resolved.organizationStatus === 'suspended';
    // Account routes (me, logout, switching workspace, sign-in) keep working without the suspended
    // workspace, so one suspension cannot lock a person out of their account.
    if (suspended && (!outsideWorkspace || explicitOrgRequest)) {
      throw new AppError(
        'ORGANIZATION_SUSPENDED',
        403,
        'This organization is suspended. Contact ScaleOs support.',
      );
    }

    if (resolved.organizationId && (suspended || resolved.membershipStatus !== 'active')) {
      if (requiredPermissions.length > 0) {
        throw new ForbiddenError('Your membership in this organization is not active');
      }
      resolved.organizationId = null;
      resolved.organizationStatus = null;
      resolved.membershipId = null;
      resolved.membershipStatus = null;
      resolved.memberType = null;
      resolved.clientCompanyId = null;
      resolved.roleKeys = [];
      resolved.organizationPermissions = [];
    }

    if (
      !outsideWorkspace &&
      resolved.organizationId &&
      resolved.organizationStatus !== 'active'
    ) {
      throw new AppError(
        'ORGANIZATION_SUSPENDED',
        403,
        'This organization is not active yet. Contact ScaleOs support.',
      );
    }

    const platformPermissions = resolved.platformAccess.permissions;
    return {
      user: toUserSummary(user),
      sessionId: session.id,
      organizationId: resolved.organizationId,
      membershipId: resolved.membershipId,
      membershipStatus: resolved.membershipStatus,
      memberType: resolved.memberType,
      clientCompanyId: resolved.clientCompanyId,
      organizationStatus: resolved.organizationStatus,
      roleKeys: resolved.roleKeys,
      permissions: resolved.organizationPermissions,
      platformPermissions,
      isPlatformAdmin: platformPermissions.length > 0,
      csrfToken: csrfTokenFor(session.tokenHash),
    };
  }
}
