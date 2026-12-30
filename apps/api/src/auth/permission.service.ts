import { Injectable } from '@nestjs/common';
import type { TenantTransaction } from '@scaleos/database';

export interface OrganizationAccess {
  roleKeys: string[];
  permissions: string[];
}

const COLLABORATOR_PERMISSIONS: ReadonlySet<string> = new Set([
  'portal.access',
  'delivery.projects.read',
  'delivery.tasks.read',
  'delivery.milestones.read',
  'delivery.deliverables.read',
]);

@Injectable()
export class PermissionService {
  async getPlatformAccess(
    tx: TenantTransaction,
    userId: string,
  ): Promise<{ roleKeys: string[]; permissions: string[] }> {
    const now = new Date();
    const assignments = await tx.userRoleAssignment.findMany({
      where: {
        userId,
        organizationId: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      include: {
        role: {
          include: {
            permissions: {
              include: { permission: { select: { key: true, scope: true } } },
            },
          },
        },
      },
    });

    const permissions = new Set<string>();
    const roleKeys = new Set<string>();
    for (const assignment of assignments) {
      const role = assignment.role;
      if (!role || role.deletedAt || role.scope !== 'platform' || role.organizationId !== null) {
        continue;
      }
      roleKeys.add(role.key);
      for (const rolePermission of role.permissions) {
        if (rolePermission.permission.scope === 'platform') {
          permissions.add(rolePermission.permission.key);
        }
      }
    }
    return { roleKeys: [...roleKeys], permissions: [...permissions] };
  }

  async getOrganizationAccess(
    tx: TenantTransaction,
    userId: string,
    organizationId: string,
  ): Promise<OrganizationAccess> {
    const now = new Date();
    const assignments = await tx.userRoleAssignment.findMany({
      where: {
        userId,
        organizationId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      include: {
        role: {
          include: {
            permissions: {
              include: { permission: { select: { key: true, scope: true } } },
            },
          },
        },
      },
    });

    const permissions = new Set<string>();
    const roleKeys = new Set<string>();
    for (const assignment of assignments) {
      const role = assignment.role;
      if (
        !role ||
        role.deletedAt ||
        role.scope !== 'organization' ||
        role.organizationId !== organizationId
      ) {
        continue;
      }
      roleKeys.add(role.key);
      for (const rolePermission of role.permissions) {
        if (rolePermission.permission.scope === 'organization') {
          permissions.add(rolePermission.permission.key);
        }
      }
    }
    // This role is meant for outside collaborators, but the API cannot yet limit it to one
    // client. Until it can, keep only reads of projects the person is a member of.
    if (roleKeys.has('client_collaborator') && !roleKeys.has('org_owner')) {
      return {
        roleKeys: [...roleKeys],
        permissions: [...permissions].filter((key) => COLLABORATOR_PERMISSIONS.has(key)),
      };
    }
    return { roleKeys: [...roleKeys], permissions: [...permissions] };
  }

  async hasOrganizationPermission(
    tx: TenantTransaction,
    userId: string,
    organizationId: string,
    permission: string,
  ): Promise<boolean> {
    const access = await this.getOrganizationAccess(tx, userId, organizationId);
    return access.permissions.includes(permission);
  }
}
