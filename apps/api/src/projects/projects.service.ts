import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type {
  DatabaseClient,
  DeliverableStatus,
  MilestoneStatus,
  Prisma,
  ProjectPriority,
  ProjectStatus,
} from '@scaleos/database';
import { ConflictError, ForbiddenError, NotFoundError } from '@scaleos/shared';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  computeProjectProgress,
  instantiateTemplateItems,
  type TemplateItemInput,
} from './project-logic';
import {
  assertProjectVisible,
  auditResource,
  canApproveDeliverables,
  canManageProjects,
  cleanTags,
  dispatchWorkflowEvents,
  emitOutboxEvent,
  ensureProjectStatuses,
  ensureTaskStatuses,
  hasPermission,
  nextProjectCode,
  parseDateOnly,
  projectAccessWhere,
  withDeliveryTenant,
} from './projects-shared';
import { FeatureService } from '../features/feature.service';
import { LIMITS } from '@scaleos/types';

export interface ProjectListQuery {
  status?: ProjectStatus;
  priority?: ProjectPriority;
  categoryId?: string;
  clientId?: string;
  managerUserId?: string;
  projectType?: string;
  search?: string;
  includeArchived?: boolean;
  page: number;
  pageSize: number;
}

export interface ProjectInput {
  name: string;
  description?: string | null;
  clientId?: string | null;
  dealId?: string | null;
  categoryId?: string | null;
  projectType?: string;
  priority?: ProjectPriority;
  status?: ProjectStatus;
  managerUserId?: string | null;
  startDate?: string | null;
  targetEndDate?: string | null;
  budgetAmount?: number | null;
  budgetCurrency?: string;
  estimatedHours?: number | null;
  scope?: string | null;
  deliverablesSummary?: string | null;
  resourceNotes?: string | null;
  tags?: string[];
  customFields?: Record<string, unknown>;
  internalNotes?: string | null;
  memberUserIds?: string[];
}

export interface MilestoneInput {
  title: string;
  description?: string | null;
  dueDate?: string | null;
  status?: MilestoneStatus;
  ownerUserId?: string | null;
  sortOrder?: number;
}

export interface DeliverableInput {
  title: string;
  description?: string | null;
  milestoneId?: string | null;
  linkUrl?: string | null;
  fileId?: string | null;
  dueDate?: string | null;
  isClientVisible?: boolean;
  status?: DeliverableStatus;
}

const DELIVERABLE_TRANSITIONS: Record<DeliverableStatus, DeliverableStatus[]> = {
  draft: ['submitted', 'superseded'],
  submitted: ['approved', 'rejected', 'draft'],
  rejected: ['draft', 'submitted', 'superseded'],
  approved: ['superseded'],
  superseded: [],
};

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
    private readonly features: FeatureService,
  ) {}

  list(auth: AuthContext, query: ProjectListQuery) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.ProjectWhereInput = {
        organizationId,
        ...projectAccessWhere(auth),
        ...(query.status ? { status: query.status } : {}),
        ...(query.priority ? { priority: query.priority } : {}),
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.managerUserId ? { managerUserId: query.managerUserId } : {}),
        ...(query.projectType ? { projectType: query.projectType } : {}),
        ...(query.includeArchived ? {} : { archivedAt: null }),
        ...(query.search
          ? {
              AND: [
                {
                  OR: [
                    { name: { contains: query.search, mode: 'insensitive' } },
                    { code: { contains: query.search, mode: 'insensitive' } },
                    { description: { contains: query.search, mode: 'insensitive' } },
                  ],
                },
              ],
            }
          : {}),
      };
      const [total, rows] = await Promise.all([
        tx.project.count({ where }),
        tx.project.findMany({
          where,
          orderBy: [{ updatedAt: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: {
            members: { select: { userId: true, role: true } },
            milestones: { select: { status: true, dueDate: true, title: true } },
            tasks: { select: { status: true, parentTaskId: true, dueDate: true, title: true } },
          },
        }),
      ]);
      return {
        data: rows.map((project) => ({
          ...project,
          progress: computeProjectProgress(project.tasks, project.milestones),
        })),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      };
    });
  }

  get(auth: AuthContext, projectId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const project = await tx.project.findFirst({
        where: { id: projectId, organizationId, ...projectAccessWhere(auth) },
        include: {
          members: true,
          milestones: { orderBy: [{ sortOrder: 'asc' }, { dueDate: 'asc' }], include: { deliverables: true } },
          deliverables: { orderBy: { createdAt: 'desc' } },
          updates: { orderBy: { createdAt: 'desc' }, take: 25 },
          tasks: { orderBy: [{ status: 'asc' }, { dueDate: 'asc' }] },
        },
      });
      if (!project) throw new NotFoundError('Project not found');
      const isClient = auth.memberType === 'client';
      return {
        ...project,
        updates: isClient ? project.updates.filter((update) => update.visibility === 'client_visible') : project.updates,
        deliverables: isClient ? project.deliverables.filter((item) => item.isClientVisible) : project.deliverables,
        progress: computeProjectProgress(project.tasks, project.milestones),
      };
    });
  }

  async create(auth: AuthContext, meta: RequestMeta | undefined, input: ProjectInput) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const activeProjects = await tx.project.count({ where: { organizationId, archivedAt: null } });
      await this.features.assertWithinLimit(organizationId, LIMITS.activeProjects, activeProjects);
      await ensureProjectStatuses(tx, organizationId);
      const code = await nextProjectCode(tx, organizationId, input.name);
      const workspace = input.budgetCurrency
        ? null
        : await tx.organizationSetting.findUnique({ where: { id: organizationId }, select: { currency: true } });
      const created = await tx.project.create({
        data: {
          organizationId,
          code,
          name: input.name.trim(),
          description: input.description ?? null,
          clientId: input.clientId ?? null,
          dealId: input.dealId ?? null,
          categoryId: input.categoryId ?? null,
          projectType: input.projectType ?? 'other',
          priority: input.priority ?? 'medium',
          status: input.status ?? 'planning',
          managerUserId: input.managerUserId ?? auth.user.id,
          startDate: input.startDate ? parseDateOnly(input.startDate) : null,
          targetEndDate: input.targetEndDate ? parseDateOnly(input.targetEndDate) : null,
          budgetAmount: input.budgetAmount ?? null,
          budgetCurrency: (input.budgetCurrency ?? workspace?.currency ?? 'INR').toUpperCase().slice(0, 3),
          estimatedHours: input.estimatedHours ?? null,
          scope: input.scope ?? null,
          deliverablesSummary: input.deliverablesSummary ?? null,
          resourceNotes: input.resourceNotes ?? null,
          tags: cleanTags(input.tags),
          customFields: (input.customFields ?? {}) as Prisma.InputJsonValue,
          internalNotes: input.internalNotes ?? null,
          createdBy: auth.user.id,
        },
      });
      const memberIds = new Set<string>([auth.user.id]);
      if (created.managerUserId) memberIds.add(created.managerUserId);
      for (const userId of input.memberUserIds ?? []) memberIds.add(userId);
      await tx.projectMember.createMany({
        data: [...memberIds].map((userId) => ({
          organizationId,
          projectId: created.id,
          userId,
          role: userId === created.managerUserId ? 'manager' : 'member',
          addedBy: auth.user.id,
        })),
        skipDuplicates: true,
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'project.created',
        resourceType: 'project',
        resourceId: created.id,
        afterState: { code: created.code, name: created.name, status: created.status },
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'project.created',
        aggregateType: 'project',
        aggregateId: created.id,
        payload: { projectId: created.id, code: created.code, name: created.name },
      });
      await dispatchWorkflowEvents(tx, organizationId, {
        eventType: 'project.created',
        entityType: 'project',
        entityId: created.id,
        eventKey: `${created.id}:created`,
      });
      return created;
    });
  }

  async update(auth: AuthContext, meta: RequestMeta | undefined, projectId: string, input: Partial<ProjectInput>) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const project = await tx.project.findFirst({ where: { id: projectId, organizationId } });
      if (!project) throw new NotFoundError('Project not found');
      if (!canManageProjects(auth) && project.managerUserId !== auth.user.id && project.createdBy !== auth.user.id) {
        throw new ForbiddenError('Only the project manager can edit this project');
      }
      if (project.status === 'archived' && input.status && input.status !== 'archived') {
        throw new ConflictError('Archived projects cannot be reopened directly');
      }
      const nextStatus = input.status ?? project.status;
      const updated = await tx.project.update({
        where: { id: projectId },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.clientId !== undefined ? { clientId: input.clientId } : {}),
          ...(input.dealId !== undefined ? { dealId: input.dealId } : {}),
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.projectType !== undefined ? { projectType: input.projectType } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.managerUserId !== undefined ? { managerUserId: input.managerUserId } : {}),
          ...(input.startDate !== undefined ? { startDate: input.startDate ? parseDateOnly(input.startDate) : null } : {}),
          ...(input.targetEndDate !== undefined
            ? { targetEndDate: input.targetEndDate ? parseDateOnly(input.targetEndDate) : null }
            : {}),
          ...(input.budgetAmount !== undefined ? { budgetAmount: input.budgetAmount } : {}),
          ...(input.budgetCurrency !== undefined
            ? { budgetCurrency: input.budgetCurrency.toUpperCase().slice(0, 3) }
            : {}),
          ...(input.estimatedHours !== undefined ? { estimatedHours: input.estimatedHours } : {}),
          ...(input.scope !== undefined ? { scope: input.scope } : {}),
          ...(input.deliverablesSummary !== undefined ? { deliverablesSummary: input.deliverablesSummary } : {}),
          ...(input.resourceNotes !== undefined ? { resourceNotes: input.resourceNotes } : {}),
          ...(input.tags !== undefined ? { tags: cleanTags(input.tags) } : {}),
          ...(input.customFields !== undefined ? { customFields: input.customFields as Prisma.InputJsonValue } : {}),
          ...(input.internalNotes !== undefined ? { internalNotes: input.internalNotes } : {}),
          ...(nextStatus === 'completed' && project.status !== 'completed' ? { actualEndDate: new Date() } : {}),
        },
      });
      if (input.status && input.status !== project.status) {
        await emitOutboxEvent(tx, {
          organizationId,
          eventType: 'project.status_changed',
          aggregateType: 'project',
          aggregateId: projectId,
          payload: { projectId, from: project.status, to: input.status },
        });
        await dispatchWorkflowEvents(tx, organizationId, {
          eventType: 'project.status_changed',
          entityType: 'project',
          entityId: projectId,
          eventKey: `${projectId}:${project.status}->${input.status}:${Date.now()}`,
        });
      }
      await auditResource(this.audit, tx, auth, meta, {
        action: 'project.updated',
        resourceType: 'project',
        resourceId: projectId,
        beforeState: { status: project.status, priority: project.priority },
        afterState: { status: updated.status, priority: updated.priority },
      });
      return updated;
    });
  }

  async archive(auth: AuthContext, meta: RequestMeta | undefined, projectId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const project = await tx.project.findFirst({ where: { id: projectId, organizationId } });
      if (!project) throw new NotFoundError('Project not found');
      if (!canManageProjects(auth) && project.managerUserId !== auth.user.id) {
        throw new ForbiddenError('Only the project manager can archive this project');
      }
      const archived = await tx.project.update({
        where: { id: projectId },
        data: { status: 'archived', archivedAt: new Date() },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'project.archived',
        resourceType: 'project',
        resourceId: projectId,
        beforeState: { status: project.status },
        afterState: { status: 'archived' },
      });
      return archived;
    });
  }

  listCategories(auth: AuthContext) {
    return withDeliveryTenant(this.db, auth, (tx, organizationId) =>
      tx.projectCategory.findMany({ where: { organizationId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    );
  }

  createCategory(auth: AuthContext, input: { name: string; description?: string | null; color?: string; sortOrder?: number }) {
    return withDeliveryTenant(this.db, auth, (tx, organizationId) =>
      tx.projectCategory.create({
        data: {
          organizationId,
          name: input.name.trim(),
          description: input.description ?? null,
          color: input.color ?? '#6366f1',
          sortOrder: input.sortOrder ?? 0,
        },
      }),
    );
  }

  listStatuses(auth: AuthContext) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await ensureProjectStatuses(tx, organizationId);
      return tx.projectStatusConfig.findMany({ where: { organizationId }, orderBy: { sortOrder: 'asc' } });
    });
  }

  async createStatus(
    auth: AuthContext,
    input: { key: string; name: string; color?: string; sortOrder?: number; isTerminal?: boolean },
  ) {
    if (!hasPermission(auth, 'delivery.projects.manage') && !canManageProjects(auth)) {
      throw new ForbiddenError('Project administration permission required');
    }
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.projectStatusConfig.findUnique({
        where: { organizationId_key: { organizationId, key: input.key } },
      });
      if (existing) throw new ConflictError('A project status with this key already exists');
      return tx.projectStatusConfig.create({
        data: {
          organizationId,
          key: input.key,
          name: input.name.trim(),
          color: input.color ?? '#64748b',
          sortOrder: input.sortOrder ?? 100,
          isTerminal: input.isTerminal ?? false,
        },
      });
    });
  }

  listTemplates(auth: AuthContext) {
    return withDeliveryTenant(this.db, auth, (tx, organizationId) =>
      tx.projectTemplate.findMany({
        where: { organizationId },
        orderBy: { name: 'asc' },
        include: { items: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
      }),
    );
  }

  async createTemplate(
    auth: AuthContext,
    input: {
      name: string;
      description?: string | null;
      projectType?: string;
      categoryId?: string | null;
      defaultPriority?: ProjectPriority;
      items: Array<{
        title: string;
        description?: string | null;
        kind?: 'task' | 'milestone' | 'deliverable';
        offsetDays?: number;
        durationDays?: number;
        estimateMinutes?: number | null;
        priority?: ProjectPriority | null;
        roleKey?: string | null;
        sortOrder?: number;
        parentIndex?: number | null;
      }>;
    },
  ) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const template = await tx.projectTemplate.create({
        data: {
          organizationId,
          name: input.name.trim(),
          description: input.description ?? null,
          projectType: input.projectType ?? 'other',
          categoryId: input.categoryId ?? null,
          defaultPriority: input.defaultPriority ?? 'medium',
          createdBy: auth.user.id,
        },
      });
      const createdIds: string[] = [];
      const sorted = input.items.map((item, index) => ({ item, index })).sort(
        (a, b) => (a.item.sortOrder ?? a.index) - (b.item.sortOrder ?? b.index),
      );
      for (const { item, index } of sorted) {
        const parentId =
          item.parentIndex !== undefined && item.parentIndex !== null
            ? (createdIds[item.parentIndex] ?? null)
            : null;
        const created = await tx.projectTemplateItem.create({
          data: {
            organizationId,
            templateId: template.id,
            parentId,
            kind: item.kind ?? 'task',
            title: item.title.trim(),
            description: item.description ?? null,
            offsetDays: Math.max(0, item.offsetDays ?? 0),
            durationDays: Math.max(0, item.durationDays ?? 1),
            estimateMinutes: item.estimateMinutes ?? null,
            priority: item.priority ?? null,
            roleKey: item.roleKey ?? null,
            sortOrder: item.sortOrder ?? index * 10,
          },
        });
        createdIds[index] = created.id;
      }
      return tx.projectTemplate.findUniqueOrThrow({
        where: { id: template.id },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
    });
  }

  async instantiateTemplate(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    templateId: string,
    input: { name: string; startDate?: string | null; targetEndDate?: string | null; clientId?: string | null },
  ) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await ensureProjectStatuses(tx, organizationId);
      await ensureTaskStatuses(tx, organizationId);
      const template = await tx.projectTemplate.findFirst({
        where: { id: templateId, organizationId, isActive: true },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
      if (!template) throw new NotFoundError('Project template not found');
      const start = input.startDate ? parseDateOnly(input.startDate) : new Date();
      const items: TemplateItemInput[] = template.items.map((item) => ({
        id: item.id,
        parentId: item.parentId,
        kind: item.kind,
        title: item.title,
        offsetDays: item.offsetDays,
        durationDays: item.durationDays,
        sortOrder: item.sortOrder,
      }));
      const instantiated = instantiateTemplateItems(items, start);
      const plannedEnd = instantiated.reduce<Date | null>(
        (latest, item) => (!latest || item.dueDate > latest ? item.dueDate : latest),
        null,
      );
      const project = await this.create(auth, meta, {
        name: input.name,
        clientId: input.clientId ?? null,
        categoryId: template.categoryId,
        projectType: template.projectType,
        priority: template.defaultPriority,
        startDate: start.toISOString().slice(0, 10),
        targetEndDate: input.targetEndDate ?? (plannedEnd ? plannedEnd.toISOString().slice(0, 10) : null),
      });
      const milestoneIdBySource = new Map<string, string>();
      const taskIdBySource = new Map<string, string>();
      let milestoneOrder = 0;
      for (const item of instantiated) {
        if (item.kind === 'milestone') {
          const source = template.items.find((row) => row.id === item.sourceId);
          const milestone = await tx.milestone.create({
            data: {
              organizationId,
              projectId: project.id,
              title: item.title,
              description: source?.description ?? null,
              dueDate: item.dueDate,
              sortOrder: milestoneOrder++ * 10,
              createdBy: auth.user.id,
            },
          });
          if (item.sourceId) milestoneIdBySource.set(item.sourceId, milestone.id);
        }
      }
      for (const item of instantiated) {
        if (item.kind === 'task') {
          const source = template.items.find((row) => row.id === item.sourceId);
          const parentId = item.parentSourceId ? (taskIdBySource.get(item.parentSourceId) ?? null) : null;
          const task = await tx.task.create({
            data: {
              organizationId,
              projectId: project.id,
              parentTaskId: parentId,
              title: item.title,
              description: source?.description ?? null,
              priority: (source?.priority ?? 'medium'),
              startDate: item.startDate,
              dueDate: item.dueDate,
              estimatedMinutes: source?.estimateMinutes ?? null,
              createdBy: auth.user.id,
            },
          });
          if (item.sourceId) taskIdBySource.set(item.sourceId, task.id);
        }
        if (item.kind === 'deliverable') {
          const source = template.items.find((row) => row.id === item.sourceId);
          await tx.deliverable.create({
            data: {
              organizationId,
              projectId: project.id,
              title: item.title,
              description: source?.description ?? null,
              dueDate: item.dueDate,
              status: 'draft',
              createdBy: auth.user.id,
            },
          });
        }
      }
      return { project, createdTasks: taskIdBySource.size, createdMilestones: milestoneIdBySource.size };
    });
  }

  addMember(auth: AuthContext, projectId: string, input: { userId: string; role?: string }) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertProjectVisible(tx, auth, projectId, organizationId);
      if (!canManageProjects(auth)) throw new ForbiddenError('Only the project manager can manage the team');
      const existing = await tx.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: input.userId } } });
      if (existing) throw new ConflictError('User is already a project member');
      return tx.projectMember.create({
        data: {
          organizationId,
          projectId,
          userId: input.userId,
          role: input.role ?? 'member',
          addedBy: auth.user.id,
        },
      });
    });
  }

  removeMember(auth: AuthContext, projectId: string, userId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertProjectVisible(tx, auth, projectId, organizationId);
      if (!canManageProjects(auth)) throw new ForbiddenError('Only the project manager can manage the team');
      const result = await tx.projectMember.deleteMany({ where: { organizationId, projectId, userId } });
      if (result.count === 0) throw new NotFoundError('Project member not found');
      return { removed: true };
    });
  }

  listMilestones(auth: AuthContext, projectId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertProjectVisible(tx, auth, projectId, organizationId);
      return tx.milestone.findMany({
        where: { organizationId, projectId },
        orderBy: [{ sortOrder: 'asc' }, { dueDate: 'asc' }],
        include: { deliverables: auth.memberType === 'client' ? { where: { isClientVisible: true } } : true },
      });
    });
  }

  async createMilestone(auth: AuthContext, projectId: string, input: MilestoneInput) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertProjectVisible(tx, auth, projectId, organizationId);
      if (!canManageProjects(auth)) throw new ForbiddenError('Only the project manager can add milestones');
      return tx.milestone.create({
        data: {
          organizationId,
          projectId,
          title: input.title.trim(),
          description: input.description ?? null,
          dueDate: input.dueDate ? parseDateOnly(input.dueDate) : null,
          status: input.status ?? 'planned',
          ownerUserId: input.ownerUserId ?? null,
          sortOrder: input.sortOrder ?? 0,
          createdBy: auth.user.id,
        },
      });
    });
  }

  async updateMilestone(auth: AuthContext, milestoneId: string, input: Partial<MilestoneInput>) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const milestone = await tx.milestone.findFirst({ where: { id: milestoneId, organizationId } });
      if (!milestone) throw new NotFoundError('Milestone not found');
      await assertProjectVisible(tx, auth, milestone.projectId, organizationId);
      if (!canManageProjects(auth)) throw new ForbiddenError('Only the project manager can update milestones');
      const nextStatus = input.status ?? milestone.status;
      const updated = await tx.milestone.update({
        where: { id: milestoneId },
        data: {
          ...(input.title !== undefined ? { title: input.title.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.dueDate !== undefined ? { dueDate: input.dueDate ? parseDateOnly(input.dueDate) : null } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.ownerUserId !== undefined ? { ownerUserId: input.ownerUserId } : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
          ...(nextStatus === 'completed' && milestone.status !== 'completed' ? { completedAt: new Date() } : {}),
        },
      });
      if (input.status === 'delayed' && milestone.status !== 'delayed') {
        await dispatchWorkflowEvents(tx, organizationId, {
          eventType: 'milestone.delayed',
          entityType: 'milestone',
          entityId: milestoneId,
          eventKey: `${milestoneId}:delayed:${Date.now()}`,
        });
      }
      return updated;
    });
  }

  async deleteMilestone(auth: AuthContext, milestoneId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const milestone = await tx.milestone.findFirst({ where: { id: milestoneId, organizationId } });
      if (!milestone) throw new NotFoundError('Milestone not found');
      await assertProjectVisible(tx, auth, milestone.projectId, organizationId);
      if (!canManageProjects(auth)) throw new ForbiddenError('Only the project manager can delete milestones');
      await tx.milestone.delete({ where: { id: milestoneId } });
      return { deleted: true };
    });
  }

  listDeliverables(auth: AuthContext, projectId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertProjectVisible(tx, auth, projectId, organizationId);
      const isClient = auth.memberType === 'client';
      return tx.deliverable.findMany({
        where: { organizationId, projectId, ...(isClient ? { isClientVisible: true } : {}) },
        orderBy: { createdAt: 'desc' },
      });
    });
  }

  async createDeliverable(auth: AuthContext, projectId: string, input: DeliverableInput) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertProjectVisible(tx, auth, projectId, organizationId);
      return tx.deliverable.create({
        data: {
          organizationId,
          projectId,
          milestoneId: input.milestoneId ?? null,
          title: input.title.trim(),
          description: input.description ?? null,
          status: input.status ?? 'draft',
          linkUrl: input.linkUrl ?? null,
          fileId: input.fileId ?? null,
          dueDate: input.dueDate ? parseDateOnly(input.dueDate) : null,
          isClientVisible: input.isClientVisible ?? false,
          createdBy: auth.user.id,
        },
      });
    });
  }

  async updateDeliverableStatus(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    deliverableId: string,
    status: DeliverableStatus,
  ) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const deliverable = await tx.deliverable.findFirst({ where: { id: deliverableId, organizationId } });
      if (!deliverable) throw new NotFoundError('Deliverable not found');
      await assertProjectVisible(tx, auth, deliverable.projectId, organizationId);
      if (!DELIVERABLE_TRANSITIONS[deliverable.status].includes(status)) {
        throw new ConflictError(`Cannot move deliverable from ${deliverable.status} to ${status}`);
      }
      if (status === 'approved' && !canApproveDeliverables(auth)) {
        throw new ForbiddenError('You do not have permission to approve deliverables');
      }
      const updated = await tx.deliverable.update({
        where: { id: deliverableId },
        data: {
          status,
          ...(status === 'submitted' ? { submittedBy: auth.user.id, submittedAt: new Date() } : {}),
          ...(status === 'approved' ? { approvedBy: auth.user.id, approvedAt: new Date() } : {}),
          ...(status === 'superseded' ? { version: deliverable.version + 1 } : {}),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'deliverable.status_changed',
        resourceType: 'deliverable',
        resourceId: deliverableId,
        beforeState: { status: deliverable.status },
        afterState: { status },
      });
      if (status === 'approved') {
        await dispatchWorkflowEvents(tx, organizationId, {
          eventType: 'deliverable.approved',
          entityType: 'deliverable',
          entityId: deliverableId,
          eventKey: `${deliverableId}:approved`,
        });
      }
      return updated;
    });
  }

  async createUpdate(
    auth: AuthContext,
    projectId: string,
    input: { title: string; body: string; visibility?: 'internal' | 'client_visible' | 'management_private'; isPinned?: boolean },
  ) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertProjectVisible(tx, auth, projectId, organizationId);
      if (input.visibility === 'management_private' && !canManageProjects(auth)) {
        throw new ForbiddenError('Only managers can post management-private updates');
      }
      return tx.projectUpdate.create({
        data: {
          organizationId,
          projectId,
          authorUserId: auth.user.id,
          title: input.title.trim(),
          body: input.body.trim(),
          visibility: input.visibility ?? 'internal',
          isPinned: input.isPinned ?? false,
          publishedAt: input.visibility === 'client_visible' ? new Date() : null,
        },
      });
    });
  }

  listUpdates(auth: AuthContext, projectId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertProjectVisible(tx, auth, projectId, organizationId);
      if (auth.memberType === 'client') {
        return tx.projectUpdate.findMany({
          where: { organizationId, projectId, visibility: 'client_visible' },
          orderBy: { createdAt: 'desc' },
        });
      }
      return tx.projectUpdate.findMany({ where: { organizationId, projectId }, orderBy: { createdAt: 'desc' } });
    });
  }

  overview(auth: AuthContext) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const access = projectAccessWhere(auth);
      const now = new Date();
      const [projects, overdueTasks, dueToday, upcomingMilestones, pendingDeliverables, timeSoon] = await Promise.all([
        tx.project.findMany({
          where: { organizationId, archivedAt: null, ...access },
          select: { id: true, name: true, code: true, status: true, priority: true, targetEndDate: true },
        }),
        tx.task.count({
          where: { organizationId, archivedAt: null, dueDate: { lt: now }, status: { notIn: ['completed', 'cancelled'] } },
        }),
        tx.task.count({
          where: {
            organizationId,
            archivedAt: null,
            dueDate: { gte: new Date(now.toISOString().slice(0, 10)), lt: new Date(new Date(now.toISOString().slice(0, 10)).getTime() + 86_400_000) },
            status: { notIn: ['completed', 'cancelled'] },
          },
        }),
        tx.milestone.count({
          where: {
            organizationId,
            status: { notIn: ['completed', 'cancelled'] },
            dueDate: { gte: now, lt: new Date(now.getTime() + 14 * 86_400_000) },
          },
        }),
        tx.deliverable.count({ where: { organizationId, status: 'submitted' } }),
        tx.project.count({
          where: {
            organizationId,
            archivedAt: null,
            targetEndDate: { gte: now, lt: new Date(now.getTime() + 7 * 86_400_000) },
            status: { notIn: ['completed', 'cancelled'] },
          },
        }),
      ]);
      const byStatus: Record<string, number> = {};
      for (const project of projects) byStatus[project.status] = (byStatus[project.status] ?? 0) + 1;
      return {
        totalProjects: projects.length,
        byStatus,
        overdueTasks,
        dueToday,
        upcomingMilestones,
        pendingDeliverables,
        projectsDueSoon: timeSoon,
      };
    });
  }
}
