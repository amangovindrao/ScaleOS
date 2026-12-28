import { Inject, Injectable } from '@nestjs/common';
import { withTenant, type DatabaseClient, type TenantTransaction } from '@scaleon/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@scaleon/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import {
  getDepartmentExtras,
  getDepartmentExtrasFor,
  getTeamExtras,
  getTeamExtrasFor,
  saveDepartmentExtras,
  saveTeamExtras,
  type DepartmentExtras,
  type TeamExtras,
} from '../common/sql-extensions';
import { DB_CLIENT } from '../database/database.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface UserLabel {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
}

export interface DepartmentView {
  id: string;
  name: string;
  description: string | null;
  code: string;
  parentDepartmentId: string | null;
  managerUserId: string | null;
  managerName: string | null;
  status: string;
  sortOrder: number;
  memberCount: number;
  teamCount: number;
  childCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DepartmentMemberView {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  role: string;
}

export interface TeamView {
  id: string;
  name: string;
  description: string | null;
  objectives: string | null;
  status: string;
  visibility: string;
  departmentId: string | null;
  departmentName: string | null;
  leadUserId: string | null;
  leadName: string | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TeamMemberView {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  addedAt: string;
}

export interface CreateDepartmentInput {
  name: string;
  description?: string | null;
  code?: string | null;
  parentDepartmentId?: string | null;
  managerUserId?: string | null;
  status?: 'active' | 'inactive';
  sortOrder?: number;
}

export type UpdateDepartmentInput = Partial<CreateDepartmentInput>;

export interface CreateTeamInput {
  name: string;
  description?: string | null;
  objectives?: string | null;
  departmentId?: string | null;
  leadUserId?: string | null;
  status?: 'active' | 'inactive' | 'archived';
  visibility?: 'organization' | 'department' | 'private';
}

export type UpdateTeamInput = Partial<CreateTeamInput>;

function slugCode(name: string): string {
  const code = name
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase()
    .slice(0, 32);
  return code || `DEPT-${Date.now().toString(36).toUpperCase()}`;
}

function displayName(firstName: string | null | undefined, lastName: string | null | undefined, email: string | null | undefined): string {
  const full = [firstName, lastName].filter(Boolean).join(' ').trim();
  return full || email || '';
}

@Injectable()
export class StructureService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  private organizationOf(auth: AuthContext): string {
    if (!auth.organizationId) {
      throw new ForbiddenError('An active organization is required for this action');
    }
    return auth.organizationId;
  }

  async listDepartments(auth: AuthContext, query: { q?: string; status?: string }) {
    const organizationId = this.organizationOf(auth);
    return withTenant(this.db, organizationId, async (tx) => {
      const where = {
        organizationId,
        deletedAt: null,
        ...(query.status && ['active', 'inactive'].includes(query.status) ? { status: query.status } : {}),
        ...(query.q
          ? {
              OR: [
                { name: { contains: query.q, mode: 'insensitive' as const } },
                { code: { contains: query.q, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };
      const departments = await tx.department.findMany({
        where,
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      const managers = await this.loadUsers(tx, departments.map((d) => d.managerUserId));
      const extras = await getDepartmentExtras(tx, organizationId);
      const ids = departments.map((d) => d.id);
      const teamCounts = ids.length
        ? await tx.team.groupBy({
            by: ['departmentId'],
            where: { organizationId, departmentId: { in: ids }, deletedAt: null },
            _count: { _all: true },
          })
        : [];
      const memberCounts = ids.length
        ? await tx.$queryRaw<Array<{ scope_id: string; count: bigint }>>`
            SELECT scope_id::text AS scope_id, COUNT(DISTINCT user_id)::bigint AS count
            FROM user_role_assignments
            WHERE organization_id = ${organizationId}::uuid
              AND scope_type = 'department'
              AND scope_id = ANY(${ids}::uuid[])
            GROUP BY scope_id`
        : [];
      const teamCountMap = new Map<string, number>();
      for (const row of teamCounts) {
        if (row.departmentId) teamCountMap.set(row.departmentId, row._count._all);
      }
      const memberCountMap = new Map<string, number>();
      for (const row of memberCounts) {
        memberCountMap.set(row.scope_id, Number(row.count));
      }
      const childCountMap = new Map<string, number>();
      for (const d of departments) {
        if (d.parentDepartmentId) {
          childCountMap.set(d.parentDepartmentId, (childCountMap.get(d.parentDepartmentId) ?? 0) + 1);
        }
      }
      return {
        items: departments.map((d) =>
          this.toDepartmentView(
            d,
            extras.get(d.id),
            teamCountMap.get(d.id) ?? 0,
            memberCountMap.get(d.id) ?? 0,
            childCountMap.get(d.id) ?? 0,
            d.managerUserId ? managers.get(d.managerUserId) ?? null : null,
          ),
        ),
        total: departments.length,
      };
    });
  }

  private toDepartmentView(
    department: {
      id: string;
      name: string;
      code: string;
      parentDepartmentId: string | null;
      managerUserId: string | null;
      status: string;
      sortOrder: number;
      createdAt: Date;
      updatedAt: Date;
    },
    extras: DepartmentExtras | undefined,
    teamCount: number,
    memberCount: number,
    childCount: number,
    manager: UserLabel | null,
  ): DepartmentView {
    return {
      id: department.id,
      name: department.name,
      description: extras?.description ?? null,
      code: department.code,
      parentDepartmentId: department.parentDepartmentId,
      managerUserId: department.managerUserId,
      managerName: manager ? displayName(manager.firstName, manager.lastName, manager.email) : null,
      status: department.status,
      sortOrder: department.sortOrder,
      memberCount,
      teamCount,
      childCount,
      createdAt: department.createdAt.toISOString(),
      updatedAt: department.updatedAt.toISOString(),
    };
  }

  async getDepartment(auth: AuthContext, id: string) {
    const organizationId = this.organizationOf(auth);
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Department not found');
    return withTenant(this.db, organizationId, async (tx) => {
      const department = await tx.department.findFirst({
        where: { id, organizationId, deletedAt: null },
      });
      if (!department) throw new NotFoundError('Department not found');
      const managers = await this.loadUsers(tx, [department.managerUserId]);
      const extras = await getDepartmentExtrasFor(tx, organizationId, id);
      const teamCount = await tx.team.count({ where: { organizationId, departmentId: id, deletedAt: null } });
      const members = await this.departmentMembers(tx, organizationId, id);
      const childCount = await tx.department.count({ where: { organizationId, parentDepartmentId: id, deletedAt: null } });
      return {
        department: this.toDepartmentView(
          department,
          extras,
          teamCount,
          members.length,
          childCount,
          department.managerUserId ? managers.get(department.managerUserId) ?? null : null,
        ),
        members,
      };
    });
  }

  private async departmentMembers(tx: TenantTransaction, organizationId: string, departmentId: string): Promise<DepartmentMemberView[]> {
    const rows = await tx.userRoleAssignment.findMany({
      where: { organizationId, scopeType: 'department', scopeId: departmentId },
      include: {
        user: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true, jobTitle: true } } } },
        role: { select: { name: true } },
      },
    });
    const byUser = new Map<string, DepartmentMemberView>();
    for (const row of rows) {
      if (byUser.has(row.userId)) continue;
      byUser.set(row.userId, {
        userId: row.user.id,
        email: row.user.email,
        firstName: row.user.profile?.firstName ?? '',
        lastName: row.user.profile?.lastName ?? '',
        jobTitle: row.user.profile?.jobTitle ?? null,
        role: row.role.name,
      });
    }
    return [...byUser.values()].sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));
  }

  async createDepartment(auth: AuthContext, input: CreateDepartmentInput, meta: RequestMeta) {
    const organizationId = this.organizationOf(auth);
    return withTenant(this.db, organizationId, async (tx) => {
      const name = input.name.trim();
      const duplicate = await tx.department.findFirst({
        where: { organizationId, deletedAt: null, name: { equals: name, mode: 'insensitive' } },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictError('A department with this name already exists', [
          { path: 'name', message: 'Department names must be unique' },
        ]);
      }
      if (input.parentDepartmentId) {
        const parent = await tx.department.findFirst({
          where: { id: input.parentDepartmentId, organizationId, deletedAt: null },
          select: { id: true },
        });
        if (!parent) {
          throw new ValidationError('Parent department not found', [
            { path: 'parentDepartmentId', message: 'Choose an active department in this organization' },
          ]);
        }
      }
      if (input.managerUserId) {
        await this.assertActiveMember(tx, organizationId, input.managerUserId, 'managerUserId', 'managerUserId');
      }
      const requestedCode = (input.code ?? '').trim().toUpperCase();
      let code = requestedCode || slugCode(name);
      const existingCode = await tx.department.findFirst({
        where: { organizationId, deletedAt: null, code },
        select: { id: true },
      });
      if (existingCode) {
        if (requestedCode) {
          throw new ConflictError('Department code is already in use', [
            { path: 'code', message: 'Use a different department code' },
          ]);
        }
        code = `${code.slice(0, 28)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      }
      const created = await tx.department.create({
        data: {
          organizationId,
          name,
          code,
          parentDepartmentId: input.parentDepartmentId ?? null,
          managerUserId: input.managerUserId ?? null,
          status: input.status ?? 'active',
          sortOrder: input.sortOrder ?? 0,
        },
      });
      await saveDepartmentExtras(tx, organizationId, created.id, { description: input.description?.trim() || null });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'department.created',
        resourceType: 'department',
        resourceId: created.id,
        afterState: { name, code, parentDepartmentId: created.parentDepartmentId, managerUserId: created.managerUserId, status: created.status },
      });
      const managers = await this.loadUsers(tx, [created.managerUserId]);
      return {
        department: this.toDepartmentView(
          created,
          { description: input.description?.trim() || null },
          0,
          0,
          0,
          created.managerUserId ? managers.get(created.managerUserId) ?? null : null,
        ),
      };
    });
  }

  async updateDepartment(auth: AuthContext, id: string, input: UpdateDepartmentInput, meta: RequestMeta) {
    const organizationId = this.organizationOf(auth);
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Department not found');
    return withTenant(this.db, organizationId, async (tx) => {
      const department = await tx.department.findFirst({ where: { id, organizationId, deletedAt: null } });
      if (!department) throw new NotFoundError('Department not found');

      if (input.name !== undefined) {
        const name = input.name.trim();
        const duplicate = await tx.department.findFirst({
          where: { organizationId, deletedAt: null, id: { not: id }, name: { equals: name, mode: 'insensitive' } },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictError('A department with this name already exists', [
            { path: 'name', message: 'Department names must be unique' },
          ]);
        }
      }
      if (input.parentDepartmentId !== undefined && input.parentDepartmentId !== null) {
        if (input.parentDepartmentId === id) {
          throw new ValidationError('A department cannot be its own parent', [
            { path: 'parentDepartmentId', message: 'Choose a different parent department' },
          ]);
        }
        const parent = await tx.department.findFirst({
          where: { id: input.parentDepartmentId, organizationId, deletedAt: null },
          select: { id: true },
        });
        if (!parent) {
          throw new ValidationError('Parent department not found', [
            { path: 'parentDepartmentId', message: 'Choose an active department in this organization' },
          ]);
        }
        await this.assertNoCycle(tx, organizationId, id, input.parentDepartmentId);
      }
      if (input.managerUserId) {
        await this.assertActiveMember(tx, organizationId, input.managerUserId, 'managerUserId', 'managerUserId');
      }
      if (input.code !== undefined && input.code !== null && input.code.trim()) {
        const code = input.code.trim().toUpperCase();
        const duplicateCode = await tx.department.findFirst({
          where: { organizationId, deletedAt: null, id: { not: id }, code },
          select: { id: true },
        });
        if (duplicateCode) {
          throw new ConflictError('Department code is already in use', [
            { path: 'code', message: 'Use a different department code' },
          ]);
        }
      }

      const updated = await tx.department.update({
        where: { id: department.id },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.parentDepartmentId !== undefined ? { parentDepartmentId: input.parentDepartmentId } : {}),
          ...(input.managerUserId !== undefined ? { managerUserId: input.managerUserId } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
          ...(input.code !== undefined && input.code !== null && input.code.trim() ? { code: input.code.trim().toUpperCase() } : {}),
        },
      });
      let extras = await getDepartmentExtrasFor(tx, organizationId, id);
      if (input.description !== undefined) {
        extras = { description: input.description?.trim() || null };
        await saveDepartmentExtras(tx, organizationId, id, extras);
      }
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'department.updated',
        resourceType: 'department',
        resourceId: id,
        beforeState: { name: department.name, code: department.code, parentDepartmentId: department.parentDepartmentId, managerUserId: department.managerUserId, status: department.status },
        afterState: { name: updated.name, code: updated.code, parentDepartmentId: updated.parentDepartmentId, managerUserId: updated.managerUserId, status: updated.status },
      });
      const managers = await this.loadUsers(tx, [updated.managerUserId]);
      const childCount = await tx.department.count({ where: { organizationId, parentDepartmentId: id, deletedAt: null } });
      return {
        department: this.toDepartmentView(
          updated,
          extras,
          await tx.team.count({ where: { organizationId, departmentId: id, deletedAt: null } }),
          (await this.departmentMembers(tx, organizationId, id)).length,
          childCount,
          updated.managerUserId ? managers.get(updated.managerUserId) ?? null : null,
        ),
      };
    });
  }

  async archiveDepartment(auth: AuthContext, id: string, meta: RequestMeta) {
    const organizationId = this.organizationOf(auth);
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Department not found');
    return withTenant(this.db, organizationId, async (tx) => {
      const department = await tx.department.findFirst({ where: { id, organizationId, deletedAt: null } });
      if (!department) throw new NotFoundError('Department not found');
      const activeChildren = await tx.department.count({
        where: { organizationId, parentDepartmentId: id, deletedAt: null },
      });
      if (activeChildren > 0) {
        throw new ConflictError('Move or archive child departments before archiving this department');
      }
      const activeTeams = await tx.team.count({ where: { organizationId, departmentId: id, deletedAt: null } });
      if (activeTeams > 0) {
        throw new ConflictError('Move or archive teams in this department before archiving it');
      }
      await tx.department.update({ where: { id }, data: { deletedAt: new Date(), status: 'inactive' } });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'department.archived',
        resourceType: 'department',
        resourceId: id,
        beforeState: { name: department.name, status: department.status },
      });
      return { archived: true, id };
    });
  }

  async setDepartmentMembers(auth: AuthContext, id: string, userIds: string[], meta: RequestMeta) {
    const organizationId = this.organizationOf(auth);
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Department not found');
    const desired = [...new Set(userIds)];
    return withTenant(this.db, organizationId, async (tx) => {
      const department = await tx.department.findFirst({ where: { id, organizationId, deletedAt: null }, select: { id: true } });
      if (!department) throw new NotFoundError('Department not found');
      if (desired.length > 0) {
        const memberships = await tx.organizationMembership.findMany({
          where: { organizationId, userId: { in: desired }, status: 'active', deletedAt: null },
          select: { userId: true },
        });
        if (memberships.length !== desired.length) {
          throw new ValidationError('One or more users are not active members of this organization', [
            { path: 'userIds', message: 'Select active organization members' },
          ]);
        }
      }
      const current = await tx.userRoleAssignment.findMany({
        where: { organizationId, scopeType: 'department', scopeId: id },
        select: { userId: true },
      });
      const currentIds = [...new Set(current.map((row) => row.userId))];
      const toRemove = currentIds.filter((userId) => !desired.includes(userId));
      const toAdd = desired.filter((userId) => !currentIds.includes(userId));
      if (toRemove.length > 0) {
        await tx.userRoleAssignment.deleteMany({
          where: { organizationId, scopeType: 'department', scopeId: id, userId: { in: toRemove } },
        });
      }
      for (const userId of toAdd) {
        const primary = await tx.userRoleAssignment.findFirst({
          where: { organizationId, userId, scopeType: 'organization', scopeId: null },
          orderBy: { assignedAt: 'desc' },
          select: { roleId: true },
        });
        if (!primary) {
          throw new ValidationError('Every member needs an organization role before joining a department', [
            { path: 'userIds', message: 'Assign an organization role first' },
          ]);
        }
        await tx.userRoleAssignment.create({
          data: {
            organizationId,
            userId,
            roleId: primary.roleId,
            scopeType: 'department',
            scopeId: id,
            assignedBy: auth.user.id,
          },
        });
      }
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'department.members.updated',
        resourceType: 'department',
        resourceId: id,
        metadata: { added: toAdd, removed: toRemove },
      });
      return { members: await this.departmentMembers(tx, organizationId, id) };
    });
  }

  private async assertActiveMember(tx: TenantTransaction, organizationId: string, userId: string, path: string, field: string): Promise<void> {
    const membership = await tx.organizationMembership.findFirst({
      where: { organizationId, userId, status: 'active', deletedAt: null },
      select: { id: true },
    });
    if (!membership) {
      throw new ValidationError('User is not an active member of this organization', [
        { path, message: `Choose an active ${field}` },
      ]);
    }
  }

  private async assertNoCycle(tx: TenantTransaction, organizationId: string, departmentId: string, parentId: string): Promise<void> {
    let cursor: string | null = parentId;
    let guard = 0;
    while (cursor && guard < 100) {
      if (cursor === departmentId) {
        throw new ValidationError('This parent would create a circular reporting structure', [
          { path: 'parentDepartmentId', message: 'Choose a department outside this hierarchy' },
        ]);
      }
      const next: { parentDepartmentId: string | null } | null = await tx.department.findFirst({
        where: { id: cursor, organizationId, deletedAt: null },
        select: { parentDepartmentId: true },
      });
      cursor = next?.parentDepartmentId ?? null;
      guard += 1;
    }
  }

  async listTeams(auth: AuthContext, query: { q?: string; departmentId?: string; status?: string }) {
    const organizationId = this.organizationOf(auth);
    return withTenant(this.db, organizationId, async (tx) => {
      const where = {
        organizationId,
        deletedAt: null,
        ...(query.departmentId && UUID_PATTERN.test(query.departmentId) ? { departmentId: query.departmentId } : {}),
        ...(query.q
          ? {
              OR: [
                { name: { contains: query.q, mode: 'insensitive' as const } },
                { description: { contains: query.q, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };
      const teams = await tx.team.findMany({
        where,
        orderBy: { name: 'asc' },
        include: {
          department: { select: { id: true, name: true } },
          _count: { select: { members: true } },
        },
      });
      const leads = await this.loadUsers(tx, teams.map((team) => team.leadUserId));
      const extras = await getTeamExtras(tx, organizationId);
      const items = teams
        .map((team) =>
          this.toTeamView(
            team,
            extras.get(team.id),
            team._count.members,
            team.leadUserId ? leads.get(team.leadUserId) ?? null : null,
          ),
        )
        .filter((team) => !query.status || team.status === query.status);
      return { items, total: items.length };
    });
  }

  private toTeamView(
    team: {
      id: string;
      name: string;
      description: string | null;
      departmentId: string | null;
      leadUserId: string | null;
      createdAt: Date;
      updatedAt: Date;
      department?: { id: string; name: string } | null;
    },
    extras: TeamExtras | undefined,
    memberCount: number,
    lead: UserLabel | null,
  ): TeamView {
    return {
      id: team.id,
      name: team.name,
      description: team.description,
      objectives: extras?.objectives ?? null,
      status: extras?.status ?? 'active',
      visibility: extras?.visibility ?? 'organization',
      departmentId: team.departmentId,
      departmentName: team.department?.name ?? null,
      leadUserId: team.leadUserId,
      leadName: lead ? displayName(lead.firstName, lead.lastName, lead.email) : null,
      memberCount,
      createdAt: team.createdAt.toISOString(),
      updatedAt: team.updatedAt.toISOString(),
    };
  }

  private async loadUsers(tx: TenantTransaction, ids: Array<string | null | undefined>): Promise<Map<string, UserLabel>> {
    const unique = [...new Set(ids.filter((value): value is string => Boolean(value)))];
    const map = new Map<string, UserLabel>();
    if (unique.length === 0) return map;
    const users = await tx.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } },
    });
    for (const user of users) {
      map.set(user.id, {
        id: user.id,
        email: user.email,
        firstName: user.profile?.firstName ?? null,
        lastName: user.profile?.lastName ?? null,
      });
    }
    return map;
  }

  private async teamMembers(tx: TenantTransaction, organizationId: string, teamId: string): Promise<TeamMemberView[]> {
    const rows = await tx.teamMember.findMany({
      where: { organizationId, teamId },
      orderBy: { addedAt: 'asc' },
    });
    const users = await this.loadUsers(tx, rows.map((row) => row.userId));
    return rows.map((row) => {
      const user = users.get(row.userId);
      return {
        userId: row.userId,
        email: user?.email ?? '',
        firstName: user?.firstName ?? '',
        lastName: user?.lastName ?? '',
        jobTitle: null,
        addedAt: row.addedAt.toISOString(),
      };
    });
  }

  async getTeam(auth: AuthContext, id: string) {
    const organizationId = this.organizationOf(auth);
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Team not found');
    return withTenant(this.db, organizationId, async (tx) => {
      const team = await tx.team.findFirst({
        where: { id, organizationId, deletedAt: null },
        include: {
          department: { select: { id: true, name: true } },
          _count: { select: { members: true } },
        },
      });
      if (!team) throw new NotFoundError('Team not found');
      const leads = await this.loadUsers(tx, [team.leadUserId]);
      const extras = await getTeamExtrasFor(tx, organizationId, id);
      return {
        team: this.toTeamView(
          team,
          extras,
          team._count.members,
          team.leadUserId ? leads.get(team.leadUserId) ?? null : null,
        ),
        members: await this.teamMembers(tx, organizationId, id),
      };
    });
  }

  async createTeam(auth: AuthContext, input: CreateTeamInput, meta: RequestMeta) {
    const organizationId = this.organizationOf(auth);
    return withTenant(this.db, organizationId, async (tx) => {
      const name = input.name.trim();
      const duplicate = await tx.team.findFirst({
        where: { organizationId, deletedAt: null, name: { equals: name, mode: 'insensitive' } },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictError('A team with this name already exists', [
          { path: 'name', message: 'Team names must be unique' },
        ]);
      }
      if (input.departmentId) {
        const department = await tx.department.findFirst({
          where: { id: input.departmentId, organizationId, deletedAt: null },
          select: { id: true },
        });
        if (!department) {
          throw new ValidationError('Department not found', [
            { path: 'departmentId', message: 'Choose an active department in this organization' },
          ]);
        }
      }
      if (input.leadUserId) {
        await this.assertActiveMember(tx, organizationId, input.leadUserId, 'leadUserId', 'team lead');
      }
      const created = await tx.team.create({
        data: {
          organizationId,
          name,
          description: input.description?.trim() || null,
          departmentId: input.departmentId ?? null,
          leadUserId: input.leadUserId ?? null,
        },
      });
      const extras: TeamExtras = {
        objectives: input.objectives?.trim() || null,
        status: input.status ?? 'active',
        visibility: input.visibility ?? 'organization',
      };
      await saveTeamExtras(tx, organizationId, created.id, extras);
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'team.created',
        resourceType: 'team',
        resourceId: created.id,
        afterState: { name, departmentId: created.departmentId, leadUserId: created.leadUserId, ...extras },
      });
      const leads = await this.loadUsers(tx, [created.leadUserId]);
      return {
        team: this.toTeamView(
          created,
          extras,
          0,
          created.leadUserId ? leads.get(created.leadUserId) ?? null : null,
        ),
      };
    });
  }

  async updateTeam(auth: AuthContext, id: string, input: UpdateTeamInput, meta: RequestMeta) {
    const organizationId = this.organizationOf(auth);
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Team not found');
    return withTenant(this.db, organizationId, async (tx) => {
      const team = await tx.team.findFirst({ where: { id, organizationId, deletedAt: null } });
      if (!team) throw new NotFoundError('Team not found');
      if (input.name !== undefined) {
        const duplicate = await tx.team.findFirst({
          where: { organizationId, deletedAt: null, id: { not: id }, name: { equals: input.name.trim(), mode: 'insensitive' } },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictError('A team with this name already exists', [
            { path: 'name', message: 'Team names must be unique' },
          ]);
        }
      }
      if (input.departmentId) {
        const department = await tx.department.findFirst({
          where: { id: input.departmentId, organizationId, deletedAt: null },
          select: { id: true },
        });
        if (!department) {
          throw new ValidationError('Department not found', [
            { path: 'departmentId', message: 'Choose an active department in this organization' },
          ]);
        }
      }
      if (input.leadUserId) {
        await this.assertActiveMember(tx, organizationId, input.leadUserId, 'leadUserId', 'team lead');
      }
      const updated = await tx.team.update({
        where: { id: team.id },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
          ...(input.departmentId !== undefined ? { departmentId: input.departmentId } : {}),
          ...(input.leadUserId !== undefined ? { leadUserId: input.leadUserId } : {}),
        },
      });
      const currentExtras = await getTeamExtrasFor(tx, organizationId, id);
      const extras: TeamExtras = {
        objectives: input.objectives !== undefined ? input.objectives?.trim() || null : currentExtras.objectives,
        status: input.status ?? currentExtras.status,
        visibility: input.visibility ?? currentExtras.visibility,
      };
      await saveTeamExtras(tx, organizationId, id, extras);
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'team.updated',
        resourceType: 'team',
        resourceId: id,
        beforeState: { name: team.name, departmentId: team.departmentId, leadUserId: team.leadUserId, ...currentExtras },
        afterState: { name: updated.name, departmentId: updated.departmentId, leadUserId: updated.leadUserId, ...extras },
      });
      const leads = await this.loadUsers(tx, [updated.leadUserId]);
      return {
        team: this.toTeamView(
          updated,
          extras,
          await tx.teamMember.count({ where: { organizationId, teamId: id } }),
          updated.leadUserId ? leads.get(updated.leadUserId) ?? null : null,
        ),
      };
    });
  }

  async archiveTeam(auth: AuthContext, id: string, meta: RequestMeta) {
    const organizationId = this.organizationOf(auth);
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Team not found');
    return withTenant(this.db, organizationId, async (tx) => {
      const team = await tx.team.findFirst({ where: { id, organizationId, deletedAt: null } });
      if (!team) throw new NotFoundError('Team not found');
      await tx.team.update({ where: { id }, data: { deletedAt: new Date() } });
      await tx.teamMember.deleteMany({ where: { organizationId, teamId: id } });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'team.archived',
        resourceType: 'team',
        resourceId: id,
        beforeState: { name: team.name, departmentId: team.departmentId },
      });
      return { archived: true, id };
    });
  }

  async setTeamMembers(auth: AuthContext, id: string, userIds: string[], meta: RequestMeta) {
    const organizationId = this.organizationOf(auth);
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Team not found');
    const desired = [...new Set(userIds)];
    return withTenant(this.db, organizationId, async (tx) => {
      const team = await tx.team.findFirst({ where: { id, organizationId, deletedAt: null }, select: { id: true } });
      if (!team) throw new NotFoundError('Team not found');
      if (desired.length > 0) {
        const memberships = await tx.organizationMembership.findMany({
          where: { organizationId, userId: { in: desired }, status: 'active', deletedAt: null },
          select: { userId: true },
        });
        if (memberships.length !== desired.length) {
          throw new ValidationError('One or more users are not active members of this organization', [
            { path: 'userIds', message: 'Select active organization members' },
          ]);
        }
      }
      await tx.teamMember.deleteMany({ where: { organizationId, teamId: id } });
      if (desired.length > 0) {
        await tx.teamMember.createMany({
          data: desired.map((userId) => ({ organizationId, teamId: id, userId })),
          skipDuplicates: true,
        });
      }
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'team.members.updated',
        resourceType: 'team',
        resourceId: id,
        metadata: { memberCount: desired.length },
      });
      return { members: await this.teamMembers(tx, organizationId, id) };
    });
  }
}
