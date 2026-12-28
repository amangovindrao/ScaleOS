import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

export const IS_PUBLIC_KEY = 'scaleon:isPublic';
export const REQUIRED_PERMISSIONS_KEY = 'scaleon:permissions';
export const REQUIRED_PLATFORM_PERMISSIONS_KEY = 'scaleon:platformPermissions';
export const ORGANIZATION_OPTIONAL_KEY = 'scaleon:organizationOptional';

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
