import type { TenantTransaction } from '@scaleos/database';
import { ValidationError } from '@scaleos/shared';

export async function assertActiveMember(
  tx: TenantTransaction,
  organizationId: string,
  userId: string,
  label = 'assigned user',
): Promise<void> {
  const membership = await tx.organizationMembership.findFirst({
    where: { organizationId, userId, status: 'active', deletedAt: null },
    select: { id: true },
  });
  if (!membership) {
    throw new ValidationError(`The ${label} is not an active member of this organization`, [
      { path: label === 'owner' ? 'ownerUserId' : 'assignedToUserId', message: 'User is not an active member' },
    ]);
  }
}

export async function assertDepartmentExists(
  tx: TenantTransaction,
  organizationId: string,
  departmentId: string,
): Promise<void> {
  const department = await tx.department.findFirst({
    where: { id: departmentId, organizationId, deletedAt: null },
    select: { id: true },
  });
  if (!department) {
    throw new ValidationError('Department not found in this organization', [
      { path: 'departmentId', message: 'Department does not exist' },
    ]);
  }
}

export interface OrgMember {
  userId: string;
  email: string;
  name: string;
  roleKeys: string[];
  departmentId: string | null;
}

export async function listOrganizationMembers(
  tx: TenantTransaction,
  organizationId: string,
): Promise<OrgMember[]> {
  const memberships = await tx.organizationMembership.findMany({
    where: { organizationId, status: 'active', deletedAt: null },
    select: {
      userId: true,
      user: {
        select: {
          email: true,
          profile: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });
  if (memberships.length === 0) {
    return [];
  }
  const userIds = memberships.map((m) => m.userId);
  const assignments = await tx.userRoleAssignment.findMany({
    where: { organizationId, userId: { in: userIds } },
    select: { userId: true, role: { select: { key: true } } },
  });
  const rolesByUser = new Map<string, string[]>();
  for (const assignment of assignments) {
    const list = rolesByUser.get(assignment.userId) ?? [];
    if (assignment.role?.key) list.push(assignment.role.key);
    rolesByUser.set(assignment.userId, list);
  }
  return memberships.map((membership) => {
    const first = membership.user.profile?.firstName?.trim() ?? '';
    const last = membership.user.profile?.lastName?.trim() ?? '';
    return {
      userId: membership.userId,
      email: membership.user.email,
      name: `${first} ${last}`.trim() || membership.user.email,
      roleKeys: rolesByUser.get(membership.userId) ?? [],
      departmentId: null,
    };
  });
}

export async function findMemberByEmail(
  tx: TenantTransaction,
  organizationId: string,
  email: string,
): Promise<{ userId: string; name: string } | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const membership = await tx.organizationMembership.findFirst({
    where: {
      organizationId,
      status: 'active',
      deletedAt: null,
      user: { email: normalized },
    },
    select: {
      userId: true,
      user: { select: { email: true, profile: { select: { firstName: true, lastName: true } } } },
    },
  });
  if (!membership) return null;
  const first = membership.user.profile?.firstName?.trim() ?? '';
  const last = membership.user.profile?.lastName?.trim() ?? '';
  return { userId: membership.userId, name: `${first} ${last}`.trim() || membership.user.email };
}

export async function resolveUserNames(
  tx: TenantTransaction,
  userIds: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const users = await tx.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } },
  });
  for (const user of users) {
    const first = user.profile?.firstName?.trim() ?? '';
    const last = user.profile?.lastName?.trim() ?? '';
    map.set(user.id, `${first} ${last}`.trim() || user.email);
  }
  return map;
}

export async function resolveDepartmentNames(
  tx: TenantTransaction,
  departmentIds: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, string>> {
  const ids = [...new Set(departmentIds.filter((id): id is string => Boolean(id)))];
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const departments = await tx.department.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  for (const department of departments) {
    map.set(department.id, department.name);
  }
  return map;
}
