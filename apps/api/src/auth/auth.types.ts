import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

export const IS_PUBLIC_KEY = 'scaleos:isPublic';
export const REQUIRED_PERMISSIONS_KEY = 'scaleos:permissions';
export const REQUIRED_PLATFORM_PERMISSIONS_KEY = 'scaleos:platformPermissions';
export const ORGANIZATION_OPTIONAL_KEY = 'scaleos:organizationOptional';

export interface AuthUserSummary {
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
}

export interface AuthContext {
  user: AuthUserSummary;
  sessionId: string;
  organizationId: string | null;
  membershipId: string | null;
  membershipStatus: string | null;
  memberType: string | null;
  clientCompanyId: string | null;
  organizationStatus: string | null;
  roleKeys: string[];
  permissions: string[];
  platformPermissions: string[];
  isPlatformAdmin: boolean;
  /** Per-session CSRF token (see csrfTokenFor). Required on state-changing requests. */
  csrfToken: string;
}

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
  meta?: RequestMeta;
}

export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

export const IGNORE_SESSION_KEY = 'scaleos:ignoreSession';
/** Public routes authorized only by their own token: the staff session cookie is not read. */
export const IgnoreSession = (): MethodDecorator & ClassDecorator => SetMetadata(IGNORE_SESSION_KEY, true);

export const MEMBER_ACCESS_KEY = 'scaleos:memberAccess';
export const REQUIRED_FEATURES_KEY = 'scaleos:features';
export const CORE_FEATURE_KEY = 'scaleos:coreFeature';

/**
 * Any active member of the current workspace may call this route (no specific permission).
 * Deny by default: a route needs exactly one access decorator (Public, OrganizationOptional,
 * MemberAccess, RequirePermissions or RequirePlatformPermissions) or the guard refuses it.
 */
export const MemberAccess = (): MethodDecorator & ClassDecorator => SetMetadata(MEMBER_ACCESS_KEY, true);

/**
 * The workspace must have every listed feature enabled (global switch, workspace override, plan).
 * Workspace routes must declare RequireFeature or CoreFeature.
 */
export const RequireFeature = (...features: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRED_FEATURES_KEY, features);

/** Part of every workspace on every plan (login, members, settings, plan information). */
export const CoreFeature = (): MethodDecorator & ClassDecorator => SetMetadata(CORE_FEATURE_KEY, true);

/**
 * For public routes inside a feature-gated controller that find their own workspace (payment
 * webhooks, the public career portal). The service checks the feature after resolving the workspace.
 */
export const SkipFeatureCheck = (): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_FEATURES_KEY, []);

export const OrganizationOptional = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ORGANIZATION_OPTIONAL_KEY, true);

export const RequirePermissions = (
  ...permissions: string[]
): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);

export const RequirePlatformPermissions = (
  ...permissions: string[]
): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_PLATFORM_PERMISSIONS_KEY, permissions);

export const CurrentAuth = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthContext => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.auth) {
      throw new Error('Authenticated request context is missing');
    }
    return request.auth;
  },
);

export const CurrentMeta = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestMeta => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return (
      request.meta ?? {
        ip: null,
        userAgent: null,
        requestId: null,
      }
    );
  },
);
