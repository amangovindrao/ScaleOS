import { Inject, Injectable } from '@nestjs/common';
import { withTenant, type DatabaseClient } from '@scaleon/database';
import { AppError, ForbiddenError, NotFoundError, ValidationError } from '@scaleon/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';

export interface RoleView {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isAssignable: boolean;
  permissionKeys: string[];
  memberCount: number;
}

export interface PermissionView {
  key: string;
  domain: string;
  resource: string;
  action: string;
  description: string;
  scope: string;
}

export interface CreateRoleInput {
  name: string;
  description?: string | null;
  permissionKeys: string[];
}

export interface UpdateRoleInput {
  name?: string;
  description?: string | null;
  permissionKeys?: string[];
}

function requireOrganization(auth: AuthContext): string {
  if (!auth.organizationId) {
    throw new AppError('FORBIDDEN', 403, 'An active organization is required for this action');
  }
  return auth.organizationId;
}

function metaFields(meta: RequestMeta) {
  return { actorIp: meta.ip, actorUserAgent: meta.userAgent, requestId: meta.requestId };
}

function slugifyKey(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);
  return `custom_${slug || 'role'}`;
}

@Injectable()
export class RolesService {
  constructor(
    @Inject(DB_CLIENT) private readonly database: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async listRoles(auth: AuthContext): Promise<{ items: RoleView[] }> {
    const organizationId = requireOrganization(auth);
    return withTenant(this.database, organizationId, async (tx) => {
      const [roles, assignments] = await Promise.all([
        tx.role.findMany({
          where: { organizationId, scope: 'organization', deletedAt: null },
          include: { permissions: { include: { permission: { select: { key: true } } } } },
          orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
        }),
        tx.userRoleAssignment.findMany({
          where: { organizationId, scopeType: 'organization', scopeId: null },
          select: { roleId: true, userId: true, expiresAt: true },
        }),
      ]);
      const usersByRole = new Map<string, Set<string>>();
      const now = Date.now();
      for (const assignment of assignments) {
        if (assignment.expiresAt && assignment.expiresAt.getTime() <= now) {
          continue;
        }
        const set = usersByRole.get(assignment.roleId) ?? new Set<string>();
        set.add(assignment.userId);
        usersByRole.set(assignment.roleId, set);
      }
      return {
        items: roles.map((role) => ({
          id: role.id,
          key: role.key,
          name: role.name,
          description: role.description,
          isSystem: role.isSystem,
          isAssignable: role.isAssignable,
          permissionKeys: role.permissions
            .map((item) => item.permission.key)
            .sort((a, b) => a.localeCompare(b)),
          memberCount: usersByRole.get(role.id)?.size ?? 0,
        })),
      };
    });
  }

  async listPermissions(auth: AuthContext): Promise<{ items: PermissionView[] }> {
    requireOrganization(auth);
    const permissions = await this.database.permission.findMany({
      where: { scope: 'organization' },
      orderBy: [{ domain: 'asc' }, { resource: 'asc' }, { action: 'asc' }],
    });
    return {
      items: permissions.map((permission) => ({
        key: permission.key,
        domain: permission.domain,
        resource: permission.resource,
        action: permission.action,
        description: permission.description,
        scope: permission.scope,
      })),
    };
  }

  async createRole(
    auth: AuthContext,
    input: CreateRoleInput,
    meta: RequestMeta,
  ): Promise<{ role: RoleView }> {
    const organizationId = requireOrganization(auth);
    const permissionIds = await this.resolveGrantablePermissions(auth, input.permissionKeys);
    return withTenant(this.database, organizationId, async (tx) => {
      const baseKey = slugifyKey(input.name);
      let key = baseKey;
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const existing = await tx.role.findFirst({
          where: { organizationId, key },
          select: { id: true },
        });
        if (!existing) {
          break;
        }
        key = `${baseKey}_${attempt + 2}`;
      }
      const role = await tx.role.create({
        data: {
          organizationId,
          scope: 'organization',
          key,
          name: input.name.trim(),
          description: input.description?.trim() || null,
          isSystem: false,
          isAssignable: true,
        },
      });
      if (permissionIds.length > 0) {
        await tx.rolePermission.createMany({
          data: permissionIds.map((permissionId) => ({
            roleId: role.id,
            permissionId,
            organizationId,
          })),
        });
      }
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'role.created',
        resourceType: 'role',
        resourceId: role.id,
        metadata: { key, name: role.name, permissionKeys: input.permissionKeys },
        ...metaFields(meta),
      });
      return {
        role: {
          id: role.id,
          key: role.key,
          name: role.name,
          description: role.description,
          isSystem: role.isSystem,
          isAssignable: role.isAssignable,
          permissionKeys: [...input.permissionKeys].sort((a, b) => a.localeCompare(b)),
          memberCount: 0,
        },
      };
    });
  }

  async updateRole(
    auth: AuthContext,
    roleId: string,
    input: UpdateRoleInput,
    meta: RequestMeta,
  ): Promise<{ role: RoleView }> {
    const organizationId = requireOrganization(auth);
    const newPermissionIds = input.permissionKeys
      ? await this.resolveGrantablePermissions(auth, input.permissionKeys)
      : null;
    return withTenant(this.database, organizationId, async (tx) => {
      const role = await tx.role.findFirst({
        where: { id: roleId, organizationId, scope: 'organization', deletedAt: null },
        include: { permissions: { include: { permission: { select: { key: true } } } } },
      });
      if (!role) {
        throw new NotFoundError('Role not found');
      }
      if (role.isSystem) {
        throw new ForbiddenError(
          'System roles are protected and cannot be modified. Create a custom role instead.',
        );
      }
      if (role.key === 'org_owner') {
        throw new ForbiddenError('The organization owner role cannot be modified.');
      }
      const existingKeys = role.permissions.map((item) => item.permission.key);
      for (const key of existingKeys) {
        if (!auth.permissions.includes(key)) {
          throw new ForbiddenError('You cannot modify a role that has permissions you do not have.');
        }
      }
      if (input.permissionKeys) {
        await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
        if (newPermissionIds && newPermissionIds.length > 0) {
          await tx.rolePermission.createMany({
            data: newPermissionIds.map((permissionId) => ({
              roleId: role.id,
              permissionId,
              organizationId,
            })),
          });
        }
      }
      const updated = await tx.role.update({
        where: { id: role.id },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined
            ? { description: input.description?.trim() || null }
            : {}),
        },
      });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'role.updated',
        resourceType: 'role',
        resourceId: role.id,
        beforeState: { name: role.name, permissionKeys: existingKeys },
        afterState: { name: updated.name, permissionKeys: input.permissionKeys ?? existingKeys },
        ...metaFields(meta),
      });
      return {
        role: {
          id: updated.id,
          key: updated.key,
          name: updated.name,
          description: updated.description,
          isSystem: updated.isSystem,
          isAssignable: updated.isAssignable,
          permissionKeys: (input.permissionKeys ?? existingKeys).slice().sort((a, b) => a.localeCompare(b)),
          memberCount: 0,
        },
      };
    });
  }

  async deleteRole(
    auth: AuthContext,
    roleId: string,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const organizationId = requireOrganization(auth);
    await withTenant(this.database, organizationId, async (tx) => {
      const role = await tx.role.findFirst({
        where: { id: roleId, organizationId, scope: 'organization', deletedAt: null },
      });
      if (!role) {
        throw new NotFoundError('Role not found');
      }
      if (role.isSystem) {
        throw new ForbiddenError('System roles cannot be deleted.');
      }
      const assignmentCount = await tx.userRoleAssignment.count({ where: { roleId: role.id } });
      if (assignmentCount > 0) {
        throw new AppError(
          'CONFLICT',
          409,
          `This role is still assigned to ${assignmentCount} member assignment(s). Reassign them before deleting it.`,
        );
      }
      await tx.role.update({ where: { id: role.id }, data: { deletedAt: new Date() } });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'role.deleted',
        resourceType: 'role',
        resourceId: role.id,
        metadata: { key: role.key, name: role.name },
        ...metaFields(meta),
      });
    });
    return { message: 'Role deleted.' };
  }

  private async resolveGrantablePermissions(
    auth: AuthContext,
    permissionKeys: string[],
  ): Promise<string[]> {
    const uniqueKeys = [...new Set(permissionKeys)];
    for (const key of uniqueKeys) {
      if (!auth.permissions.includes(key)) {
        throw new ForbiddenError('You cannot grant permissions you do not have.');
      }
    }
    const permissions = await this.database.permission.findMany({
      where: { scope: 'organization', key: { in: uniqueKeys } },
      select: { id: true, key: true },
    });
    if (permissions.length !== uniqueKeys.length) {
      const found = new Set(permissions.map((permission) => permission.key));
      throw new ValidationError(
        'Unknown permission',
        uniqueKeys
          .filter((key) => !found.has(key))
          .map((key) => ({ path: 'permissionKeys', message: `Unknown permission: ${key}` })),
      );
    }
    return permissions.map((permission) => permission.id);
  }
}

