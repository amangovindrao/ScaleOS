import type { PermissionScope } from '@scaleon/types';
import { PERMISSION_BY_KEY } from './catalog';

export interface PermissionAssignment {
  roleScope: PermissionScope;
  permissions: Iterable<string>;
  expiresAt?: Date | string | null;
  suspended?: boolean;
}

export interface Principal {
  userId: string;
  permissions: ReadonlySet<string>;
  suspended?: boolean;
}

function toTime(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

function isActive(assignment: PermissionAssignment, now: number): boolean {
  if (assignment.suspended) {
    return false;
  }
  if (assignment.expiresAt === null || assignment.expiresAt === undefined) {
    return true;
  }
  const expiresAt = toTime(assignment.expiresAt);
  return Number.isNaN(expiresAt) || expiresAt > now;
}

export function resolveEffectivePermissions(
  assignments: readonly PermissionAssignment[],
  targetScope: PermissionScope = 'organization',
  now: Date = new Date(),
): Set<string> {
  const effective = new Set<string>();
  const nowTime = now.getTime();

  for (const assignment of assignments) {
    if (assignment.roleScope !== targetScope || !isActive(assignment, nowTime)) {
      continue;
    }
    for (const key of assignment.permissions) {
      const definition = PERMISSION_BY_KEY.get(key);
      if (definition && definition.scope === targetScope) {
        effective.add(key);
      }
    }
  }

  return effective;
}

export function can(principal: Principal, permission: string): boolean {
  if (principal.suspended) {
    return false;
  }
  return principal.permissions.has(permission);
}

export function canAny(principal: Principal, permissions: Iterable<string>): boolean {
  for (const permission of permissions) {
    if (can(principal, permission)) {
      return true;
    }
  }
  return false;
}

export function canAll(principal: Principal, permissions: Iterable<string>): boolean {
  for (const permission of permissions) {
    if (!can(principal, permission)) {
      return false;
    }
  }
  return true;
}
