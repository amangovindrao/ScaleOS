import 'reflect-metadata';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { FEATURE_CATALOG } from '@scaleos/types';
import { AppModule } from '../src/app.module';
import {
  CORE_FEATURE_KEY,
  IS_PUBLIC_KEY,
  MEMBER_ACCESS_KEY,
  ORGANIZATION_OPTIONAL_KEY,
  REQUIRED_FEATURES_KEY,
  REQUIRED_PERMISSIONS_KEY,
  REQUIRED_PLATFORM_PERMISSIONS_KEY,
} from '../src/auth/auth.types';

/**
 * Deny by default, checked statically for every route the API serves:
 *  - exactly one access policy (Public, OrganizationOptional, MemberAccess, RequirePermissions,
 *    RequirePlatformPermissions);
 *  - workspace routes (MemberAccess / RequirePermissions) also declare RequireFeature or CoreFeature;
 *  - every feature key used exists in the shared catalogue.
 * The AuthGuard enforces the same rule at runtime, so a missed route fails closed.
 */

type Controller = abstract new (...args: never[]) => unknown;

function collectControllers(moduleType: unknown, seen = new Set<unknown>()): Controller[] {
  if (!moduleType || seen.has(moduleType)) return [];
  seen.add(moduleType);
  const imports = (Reflect.getMetadata('imports', moduleType) ?? []) as unknown[];
  const controllers = (Reflect.getMetadata('controllers', moduleType) ?? []) as Controller[];
  return [...controllers, ...imports.flatMap((child) => collectControllers(child, seen))];
}

interface RouteInfo {
  route: string;
  access: string[];
  features: string[];
  core: boolean;
}

function meta<T>(key: string, handler: object, controller: object): T | undefined {
  return (
    (Reflect.getMetadata(key, handler) as T | undefined) ??
    (Reflect.getMetadata(key, controller) as T | undefined)
  );
}

const METHOD_NAMES = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD', 'SEARCH'];

function routes(): RouteInfo[] {
  const result: RouteInfo[] = [];
  for (const controller of new Set(collectControllers(AppModule))) {
    const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
    const proto = controller.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (typeof handler !== 'function' || name === 'constructor') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
      if (method === undefined) continue;
      const path = String(Reflect.getMetadata(PATH_METADATA, handler) ?? '');
      const access: string[] = [];
      if (meta<boolean>(IS_PUBLIC_KEY, handler, controller)) access.push('public');
      if (meta<boolean>(ORGANIZATION_OPTIONAL_KEY, handler, controller)) access.push('user');
      if (meta<boolean>(MEMBER_ACCESS_KEY, handler, controller)) access.push('member');
      if ((meta<string[]>(REQUIRED_PERMISSIONS_KEY, handler, controller) ?? []).length)
        access.push('permissions');
      if ((meta<string[]>(REQUIRED_PLATFORM_PERMISSIONS_KEY, handler, controller) ?? []).length)
        access.push('platform');
      result.push({
        route:
          `${METHOD_NAMES[method] ?? method} /${[base, path].filter(Boolean).join('/')}`.replace(
            /\/+/g,
            '/',
          ),
        access,
        features: meta<string[]>(REQUIRED_FEATURES_KEY, handler, controller) ?? [],
        core: Boolean(meta<boolean>(CORE_FEATURE_KEY, handler, controller)),
      });
    }
  }
  return result;
}

describe('route policy (deny by default)', () => {
  const all = routes();

  it('finds every route', () => {
    expect(all.length).toBeGreaterThan(330);
  });

  it('every route declares exactly one access policy', () => {
    const missing = all.filter((route) => route.access.length === 0).map((route) => route.route);
    const ambiguous = all
      .filter((route) => route.access.length > 1)
      .map((route) => `${route.route} (${route.access.join(', ')})`);
    expect(missing).toEqual([]);
    expect(ambiguous).toEqual([]);
  });

  it('every workspace route declares a feature or is core', () => {
    const missing = all
      .filter((route) =>
        route.access.some((access) => access === 'member' || access === 'permissions'),
      )
      .filter((route) => route.features.length === 0 && !route.core)
      .map((route) => route.route);
    expect(missing).toEqual([]);
  });

  it('every feature key used by a route exists in the catalogue', () => {
    const known = new Set(FEATURE_CATALOG.map((feature) => feature.key));
    const unknown = [...new Set(all.flatMap((route) => route.features))].filter(
      (key) => !known.has(key as never),
    );
    expect(unknown).toEqual([]);
  });

  it('public routes are a short, reviewed list', () => {
    const publicRoutes = all
      .filter((route) => route.access.includes('public'))
      .map((route) => route.route)
      .sort();
    expect(publicRoutes).toEqual(
      [
        'GET /healthz',
        'GET /readyz',
        'GET /system/info',
        'POST /auth/register',
        'POST /auth/login',
        'POST /auth/mfa/verify',
        'POST /auth/passkeys/login/options',
        'POST /auth/passkeys/login/verify',
        'GET /public/client-link/',
        'POST /public/client-link/otp',
        'POST /public/client-link/sign',
        'POST /public/client-link/decline',
        'POST /public/client-link/pay',
        'POST /auth/forgot-password',
        'POST /auth/reset-password',
        'GET /invitations/:token',
        'POST /invitations/:token/accept',
        'POST /finance/webhooks/:connectionId',
        'GET /public/careers/:key/jobs',
        'POST /public/careers/:key/jobs/:jobOpeningId/apply',
      ].sort(),
    );
  });
});
