import { Inject, Injectable } from '@nestjs/common';
import type {
  DatabaseClient,
  Prisma,
  TaskPriority,
  TaskStatus,
  TenantTransaction,
} from '@scaleos/database';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  allowedTaskTransitions,
  canTransitionTask,
  computeTaskProgress,
  nextFollowUpDueAt,
  wouldCreateDependencyCycle,
} from './project-logic';
import {
  assertCanEditTask,
  assertProjectVisible,
  assertTaskVisible,
  auditResource,
  canAssignTasks,
  canManageProjects,
  cleanTags,
  dispatchWorkflowEvents,
  emitOutboxEvent,
  parseDateOnly,
  parseOptionalDate,
  taskAccessWhere,
  withDeliveryTenant,
} from './projects-shared';

export interface TaskListQuery {
  projectId?: string;
  assigneeUserId?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  parentTaskId?: string;
  search?: string;
  overdue?: boolean;
  page: number;
  pageSize: number;
}

export interface TaskInput {
  title: string;
  description?: string | null;
  projectId?: string | null;
  parentTaskId?: string | null;
  milestoneId?: string | null;
  clientId?: string | null;
  priority?: TaskPriority;
  assigneeUserId?: string | null;
  reviewerUserId?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  estimatedMinutes?: number | null;
  tags?: string[];
  customFields?: Record<string, unknown>;
  isClientVisible?: boolean;
  status?: TaskStatus;
}

type FollowUpRecurrenceValue = 'none' | 'daily' | 'weekly' | 'biweekly' | 'monthly';

@Injectable()
export class TasksService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  list(auth: AuthContext, query: TaskListQuery) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.TaskWhereInput = {
        organizationId,
        archivedAt: null,
        ...taskAccessWhere(auth),
        ...(query.projectId ? { projectId: query.projectId } : {}),
        ...(query.assigneeUserId ? { assigneeUserId: query.assigneeUserId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.priority ? { priority: query.priority } : {}),
        ...(query.parentTaskId ? { parentTaskId: query.parentTaskId } : {}),
        ...(query.overdue
          ? { dueDate: { lt: new Date() }, status: { notIn: ['completed', 'cancelled'] } }
          : {}),
        ...(query.search
          ? {
              OR: [
                { title: { contains: query.search, mode: 'insensitive' } },
                { description: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      };
      const [total, rows] = await Promise.all([
        tx.task.count({ where }),
        tx.task.findMany({
          where,
          orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: {
            assignees: { select: { userId: true, isOwner: true } },
            checklist: { select: { id: true, title: true, isRequired: true, isCompleted: true } },
            _count: { select: { children: true, comments: true } },
          },
        }),
      ]);
      return {
        data: rows,
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      };
    });
  }

  myWork(auth: AuthContext) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const userId = auth.user.id;
      const now = new Date();
      const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const tomorrow = new Date(todayStart.getTime() + 86_400_000);
      const base: Prisma.TaskWhereInput = {
        organizationId,
        archivedAt: null,
        status: { notIn: ['completed', 'cancelled'] },
      };
      const [assigned, overdue, dueToday, reviews, followUps] = await Promise.all([
        tx.task.findMany({
          where: {
            ...base,
            OR: [{ assigneeUserId: userId }, { ownerUserId: userId }, { assignees: { some: { userId } } }],
          },
          orderBy: [{ dueDate: 'asc' }],
          take: 50,
          include: { project: { select: { id: true, name: true, code: true } } },
        }),
        tx.task.count({ where: { ...base, dueDate: { lt: todayStart }, assigneeUserId: userId } }),
        tx.task.count({ where: { ...base, dueDate: { gte: todayStart, lt: tomorrow }, assigneeUserId: userId } }),
        tx.taskReview.findMany({
          where: { organizationId, reviewerUserId: userId, decision: 'pending' },
          orderBy: { createdAt: 'desc' },
          include: { task: { select: { id: true, title: true, status: true, dueDate: true } } },
        }),
        tx.taskFollowUp.findMany({
          where: { organizationId, status: 'pending', OR: [{ ownerUserId: userId }, { createdBy: userId }] },
          orderBy: { dueAt: 'asc' },
          take: 25,
        }),
      ]);
      return { assigned, overdue, dueToday, pendingReviews: reviews, followUps };
    });
  }

  get(auth: AuthContext, taskId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const task = await tx.task.findFirst({
        where: { id: taskId, organizationId, ...taskAccessWhere(auth) },
        include: {
          assignees: true,
          checklist: { orderBy: { sortOrder: 'asc' } },
          dependencies: { include: { dependsOn: { select: { id: true, title: true, status: true } } } },
          dependents: { include: { task: { select: { id: true, title: true, status: true } } } },
          comments: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } },
          reviews: { orderBy: { createdAt: 'desc' } },
          followUps: { orderBy: { dueAt: 'asc' } },
          activities: { orderBy: { createdAt: 'desc' }, take: 50 },
          timeEntries: { orderBy: { workDate: 'desc' }, take: 25 },
          children: { select: { id: true, title: true, status: true, dueDate: true } },
        },
      });
      if (!task) throw new NotFoundError('Task not found');
      const isClient = auth.memberType === 'client';
      const pendingReviews = task.reviews.filter((review) => review.decision === 'pending').length;
      const requiredSubtasks = task.children;
      return {
        ...task,
        comments: isClient ? task.comments.filter((comment) => comment.visibility === 'client_visible') : task.comments,
        progress: computeTaskProgress({
          status: task.status,
          subtasks: requiredSubtasks.map((subtask) => ({ status: subtask.status })),
          checklist: task.checklist.map((item) => ({ isCompleted: item.isCompleted, isRequired: item.isRequired })),
          pendingReviews,
        }),
        allowedTransitions: allowedTaskTransitions(task.status),
      };
    });
  }

  async create(auth: AuthContext, meta: RequestMeta | undefined, input: TaskInput) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      if (input.projectId) {
        await assertProjectVisible(tx, auth, input.projectId, organizationId);
      }
      if (input.parentTaskId) {
        const parent = await assertTaskVisible(tx, auth, input.parentTaskId, organizationId);
        if (input.projectId && parent.projectId && parent.projectId !== input.projectId) {
          throw new ValidationError('Subtasks must belong to the same project as their parent task');
        }
      }
      if (input.assigneeUserId && input.assigneeUserId !== auth.user.id && !canAssignTasks(auth)) {
        throw new ForbiddenError('You do not have permission to assign tasks to other users');
      }
      if (input.assigneeUserId && input.reviewerUserId && input.assigneeUserId === input.reviewerUserId) {
        throw new ValidationError('A task reviewer must be independent from the assignee');
      }
      const status = input.status ?? 'todo';
      const created = await tx.task.create({
        data: {
          organizationId,
          projectId: input.projectId ?? null,
          parentTaskId: input.parentTaskId ?? null,
          milestoneId: input.milestoneId ?? null,
          clientId: input.clientId ?? null,
          title: input.title.trim(),
          description: input.description ?? null,
          status,
          priority: input.priority ?? 'medium',
          createdBy: auth.user.id,
          ownerUserId: auth.user.id,
          assigneeUserId: input.assigneeUserId ?? null,
          reviewerUserId: input.reviewerUserId ?? null,
          startDate: input.startDate ? parseDateOnly(input.startDate) : null,
          dueDate: input.dueDate ? parseDateOnly(input.dueDate) : null,
          estimatedMinutes: input.estimatedMinutes ?? null,
          tags: cleanTags(input.tags),
          customFields: (input.customFields ?? {}) as Prisma.InputJsonValue,
          isClientVisible: input.isClientVisible ?? false,
        },
      });
      if (input.assigneeUserId) {
        await tx.taskAssignee.create({
          data: { organizationId, taskId: created.id, userId: input.assigneeUserId, isOwner: true, assignedBy: auth.user.id },
        });
      }
      await this.recordActivity(tx, organizationId, created.id, auth.user.id, 'created', 'Task created');
      await auditResource(this.audit, tx, auth, meta, {
        action: 'task.created',
        resourceType: 'task',
        resourceId: created.id,
        afterState: { title: created.title, projectId: created.projectId },
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'task.created',
        aggregateType: 'task',
        aggregateId: created.id,
        payload: { taskId: created.id, projectId: created.projectId, assigneeUserId: created.assigneeUserId },
      });
      await dispatchWorkflowEvents(tx, organizationId, {
        eventType: 'task.created',
        entityType: 'task',
        entityId: created.id,
        eventKey: `${created.id}:created`,
      });
      if (input.assigneeUserId && input.assigneeUserId !== auth.user.id) {
        await dispatchWorkflowEvents(tx, organizationId, {
          eventType: 'task.assigned',
          entityType: 'task',
          entityId: created.id,
          eventKey: `${created.id}:assigned:${input.assigneeUserId}`,
        });
      }
      return created;
    });
  }

  async update(auth: AuthContext, meta: RequestMeta | undefined, taskId: string, input: Partial<TaskInput>) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const task = await assertTaskVisible(tx, auth, taskId, organizationId);
      assertCanEditTask(auth, task);
      if (input.assigneeUserId !== undefined && input.assigneeUserId !== task.assigneeUserId && !canAssignTasks(auth)) {
        throw new ForbiddenError('You do not have permission to reassign this task');
      }
      if (input.projectId) {
        await assertProjectVisible(tx, auth, input.projectId, organizationId);
      }
      const nextAssignee = input.assigneeUserId !== undefined ? input.assigneeUserId : task.assigneeUserId;
      const nextReviewer = task.reviewerUserId;
      if (nextAssignee && nextReviewer && nextAssignee === nextReviewer) {
        throw new ValidationError('A task reviewer must be independent from the assignee');
      }
      if (input.status && input.status !== task.status) {
        throw new ValidationError('Use the status transition endpoint to change task status');
      }
      const updated = await tx.task.update({
        where: { id: taskId },
        data: {
          ...(input.title !== undefined ? { title: input.title.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
          ...(input.parentTaskId !== undefined ? { parentTaskId: input.parentTaskId } : {}),
          ...(input.milestoneId !== undefined ? { milestoneId: input.milestoneId } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.assigneeUserId !== undefined ? { assigneeUserId: input.assigneeUserId } : {}),
          ...(input.reviewerUserId !== undefined ? { reviewerUserId: input.reviewerUserId } : {}),
          ...(input.startDate !== undefined ? { startDate: input.startDate ? parseDateOnly(input.startDate) : null } : {}),
          ...(input.dueDate !== undefined ? { dueDate: input.dueDate ? parseDateOnly(input.dueDate) : null } : {}),
          ...(input.estimatedMinutes !== undefined ? { estimatedMinutes: input.estimatedMinutes } : {}),
          ...(input.tags !== undefined ? { tags: cleanTags(input.tags) } : {}),
          ...(input.customFields !== undefined ? { customFields: input.customFields as Prisma.InputJsonValue } : {}),
          ...(input.isClientVisible !== undefined ? { isClientVisible: input.isClientVisible } : {}),
        },
      });
      await this.recordActivity(tx, organizationId, taskId, auth.user.id, 'updated', 'Task updated');
      await auditResource(this.audit, tx, auth, meta, {
        action: 'task.updated',
        resourceType: 'task',
        resourceId: taskId,
        afterState: { title: updated.title, assigneeUserId: updated.assigneeUserId },
      });
      return updated;
    });
  }

  async transition(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    taskId: string,
    status: TaskStatus,
    blockedReason?: string | null,
  ) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const task = await assertTaskVisible(tx, auth, taskId, organizationId);
      assertCanEditTask(auth, task);
      const full = await tx.task.findFirstOrThrow({
        where: { id: taskId },
        include: {
          checklist: true,
          children: { select: { status: true } },
          reviews: { where: { decision: 'pending' }, select: { id: true } },
        },
      });
      if (!canTransitionTask(full.status, status)) {
        throw new ConflictError(
          `Task cannot move from ${full.status} to ${status}; allowed: ${allowedTaskTransitions(full.status).join(', ')}`,
        );
      }
      if (status === 'blocked' && !blockedReason?.trim()) {
        throw new ValidationError('A reason is required when blocking a task');
      }
      if (status === 'completed') {
        const progress = computeTaskProgress({
          status: full.status,
          subtasks: full.children.map((child) => ({ status: child.status })),
          checklist: full.checklist.map((item) => ({ isCompleted: item.isCompleted, isRequired: item.isRequired })),
          pendingReviews: full.reviews.length,
        });
        if (!progress.completeEligible) {
          throw new ConflictError(`Task cannot be completed yet: ${progress.blockingReasons.join('; ')}`);
        }
      }
      const now = new Date();
      const updated = await tx.task.update({
        where: { id: taskId },
        data: {
          status,
          ...(status === 'completed' ? { completedAt: now } : { completedAt: null }),
          ...(status === 'blocked' ? { blockedReason: blockedReason?.trim() ?? null } : { blockedReason: null }),
        },
      });
      await this.recordActivity(tx, organizationId, taskId, auth.user.id, 'status_changed', `${full.status} -> ${status}`, {
        from: full.status,
        to: status,
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'task.status_changed',
        resourceType: 'task',
        resourceId: taskId,
        beforeState: { status: full.status },
        afterState: { status },
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: status === 'completed' ? 'task.completed' : 'task.status_changed',
        aggregateType: 'task',
        aggregateId: taskId,
        payload: { taskId, from: full.status, to: status },
      });
      await dispatchWorkflowEvents(tx, organizationId, {
        eventType: status === 'completed' ? 'task.completed' : 'task.status_changed',
        entityType: 'task',
        entityId: taskId,
        eventKey: `${taskId}:${full.status}->${status}:${now.getTime()}`,
      });
      return updated;
    });
  }

  async assign(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    taskId: string,
    input: { assigneeUserId: string | null; reviewerUserId?: string | null; ownerUserId?: string | null },
  ) {
    if (!canAssignTasks(auth)) {
      throw new ForbiddenError('You do not have permission to assign tasks');
    }
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const task = await assertTaskVisible(tx, auth, taskId, organizationId);
      if (input.assigneeUserId && input.reviewerUserId && input.assigneeUserId === input.reviewerUserId) {
        throw new ValidationError('A task reviewer must be independent from the assignee');
      }
      if (input.assigneeUserId && input.reviewerUserId === undefined && task.reviewerUserId === input.assigneeUserId) {
        throw new ValidationError('A task reviewer must be independent from the assignee');
      }
      await tx.taskAssignee.deleteMany({ where: { organizationId, taskId } });
      if (input.assigneeUserId) {
        await tx.taskAssignee.create({
          data: {
            organizationId,
            taskId,
            userId: input.assigneeUserId,
            isOwner: true,
            assignedBy: auth.user.id,
          },
        });
      }
      const updated = await tx.task.update({
        where: { id: taskId },
        data: {
          assigneeUserId: input.assigneeUserId,
          ...(input.reviewerUserId !== undefined ? { reviewerUserId: input.reviewerUserId } : {}),
          ...(input.ownerUserId !== undefined ? { ownerUserId: input.ownerUserId } : {}),
        },
      });
      await this.recordActivity(
        tx,
        organizationId,
        taskId,
        auth.user.id,
        'assigned',
        input.assigneeUserId ? `Assigned to ${input.assigneeUserId}` : 'Unassigned',
      );
      await auditResource(this.audit, tx, auth, meta, {
        action: 'task.assigned',
        resourceType: 'task',
        resourceId: taskId,
        beforeState: { assigneeUserId: task.assigneeUserId },
        afterState: { assigneeUserId: input.assigneeUserId },
      });
      if (input.assigneeUserId) {
        await dispatchWorkflowEvents(tx, organizationId, {
          eventType: 'task.assigned',
          entityType: 'task',
          entityId: taskId,
          eventKey: `${taskId}:assigned:${input.assigneeUserId}:${Date.now()}`,
        });
      }
      return updated;
    });
  }

  async addDependency(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    taskId: string,
    input: { dependsOnTaskId: string; type?: 'blocks' | 'related' },
  ) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const task = await assertTaskVisible(tx, auth, taskId, organizationId);
      assertCanEditTask(auth, task);
      const dependsOn = await assertTaskVisible(tx, auth, input.dependsOnTaskId, organizationId);
      if (task.projectId && dependsOn.projectId && task.projectId !== dependsOn.projectId) {
        throw new ValidationError('Dependencies must be within the same project');
      }
      const existing = await tx.taskDependency.findMany({
        where: { organizationId, type: 'blocks' },
        select: { taskId: true, dependsOnTaskId: true },
      });
      if (
        input.type !== 'related' &&
        wouldCreateDependencyCycle(existing, { taskId, dependsOnTaskId: input.dependsOnTaskId })
      ) {
        throw new ConflictError('This dependency would create a circular dependency between tasks');
      }
      const duplicate = await tx.taskDependency.findUnique({
        where: { taskId_dependsOnTaskId: { taskId, dependsOnTaskId: input.dependsOnTaskId } },
      });
      if (duplicate) throw new ConflictError('Dependency already exists');
      const created = await tx.taskDependency.create({
        data: {
          organizationId,
          taskId,
          dependsOnTaskId: input.dependsOnTaskId,
          type: input.type ?? 'blocks',
          createdBy: auth.user.id,
        },
      });
      await this.recordActivity(tx, organizationId, taskId, auth.user.id, 'dependency_added', `Depends on ${dependsOn.title}`);
      await auditResource(this.audit, tx, auth, meta, {
        action: 'task.dependency_added',
        resourceType: 'task',
        resourceId: taskId,
        afterState: { dependsOnTaskId: input.dependsOnTaskId, type: created.type },
      });
      return created;
    });
  }

  removeDependency(auth: AuthContext, taskId: string, dependencyId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const task = await assertTaskVisible(tx, auth, taskId, organizationId);
      assertCanEditTask(auth, task);
      const result = await tx.taskDependency.deleteMany({ where: { id: dependencyId, organizationId, taskId } });
      if (result.count === 0) throw new NotFoundError('Dependency not found');
      return { deleted: true };
    });
  }

  addChecklistItem(auth: AuthContext, taskId: string, input: { title: string; isRequired?: boolean; sortOrder?: number }) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const task = await assertTaskVisible(tx, auth, taskId, organizationId);
      assertCanEditTask(auth, task);
      return tx.taskChecklistItem.create({
        data: {
          organizationId,
          taskId,
          title: input.title.trim(),
          isRequired: input.isRequired ?? true,
          sortOrder: input.sortOrder ?? 0,
        },
      });
    });
  }

  toggleChecklistItem(auth: AuthContext, taskId: string, itemId: string, isCompleted: boolean) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const task = await assertTaskVisible(tx, auth, taskId, organizationId);
      assertCanEditTask(auth, task);
      const item = await tx.taskChecklistItem.findFirst({ where: { id: itemId, organizationId, taskId } });
      if (!item) throw new NotFoundError('Checklist item not found');
      return tx.taskChecklistItem.update({
        where: { id: itemId },
        data: {
          isCompleted,
          completedBy: isCompleted ? auth.user.id : null,
          completedAt: isCompleted ? new Date() : null,
        },
      });
    });
  }

  addComment(
    auth: AuthContext,
    taskId: string,
    input: { body: string; visibility?: 'internal' | 'client_visible' | 'management_private'; parentCommentId?: string | null; mentionedUserIds?: string[] },
  ) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertTaskVisible(tx, auth, taskId, organizationId);
      if (auth.memberType === 'client' && input.visibility && input.visibility !== 'client_visible') {
        throw new ForbiddenError('Clients can only post comments visible to clients');
      }
      if (input.visibility === 'management_private' && !canManageProjects(auth)) {
        throw new ForbiddenError('Only managers can post management-private comments');
      }
      const created = await tx.taskComment.create({
        data: {
          organizationId,
          taskId,
          authorUserId: auth.user.id,
          parentCommentId: input.parentCommentId ?? null,
          body: input.body.trim(),
          visibility: input.visibility ?? (auth.memberType === 'client' ? 'client_visible' : 'internal'),
          mentionedUserIds: [...new Set(input.mentionedUserIds ?? [])],
        },
      });
      await this.recordActivity(tx, organizationId, taskId, auth.user.id, 'commented', 'Comment added');
      for (const mentionedUserId of created.mentionedUserIds) {
        if (mentionedUserId === auth.user.id) continue;
        await emitOutboxEvent(tx, {
          organizationId,
          eventType: 'task.mention',
          aggregateType: 'task',
          aggregateId: taskId,
          payload: { taskId, commentId: created.id, mentionedUserId, authorUserId: auth.user.id },
        });
      }
      return created;
    });
  }

  deleteComment(auth: AuthContext, taskId: string, commentId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertTaskVisible(tx, auth, taskId, organizationId);
      const comment = await tx.taskComment.findFirst({ where: { id: commentId, organizationId, taskId } });
      if (!comment) throw new NotFoundError('Comment not found');
      if (comment.authorUserId !== auth.user.id && !canManageProjects(auth)) {
        throw new ForbiddenError('You can only delete your own comments');
      }
      await tx.taskComment.update({ where: { id: commentId }, data: { deletedAt: new Date() } });
      return { deleted: true };
    });
  }

  addFollowUp(
    auth: AuthContext,
    taskId: string,
    input: { title: string; dueAt: string; description?: string | null; ownerUserId?: string | null; recurrence?: FollowUpRecurrenceValue },
  ) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const task = await assertTaskVisible(tx, auth, taskId, organizationId);
      assertCanEditTask(auth, task);
      const dueAt = parseOptionalDate(input.dueAt);
      if (!dueAt) throw new ValidationError('Follow-up due date is required');
      return tx.taskFollowUp.create({
        data: {
          organizationId,
          taskId,
          title: input.title.trim(),
          description: input.description ?? null,
          dueAt,
          ownerUserId: input.ownerUserId ?? auth.user.id,
          recurrence: input.recurrence ?? 'none',
          createdBy: auth.user.id,
        },
      });
    });
  }

  async completeFollowUp(auth: AuthContext, followUpId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const followUp = await tx.taskFollowUp.findFirst({ where: { id: followUpId, organizationId } });
      if (!followUp) throw new NotFoundError('Follow-up not found');
      const task = await assertTaskVisible(tx, auth, followUp.taskId, organizationId);
      assertCanEditTask(auth, task);
      if (followUp.status !== 'pending') throw new ConflictError('Follow-up is already closed');
      const completed = await tx.taskFollowUp.update({
        where: { id: followUpId },
        data: { status: 'completed', completedAt: new Date() },
      });
      const nextDue = nextFollowUpDueAt(followUp.dueAt, followUp.recurrence);
      if (nextDue) {
        await tx.taskFollowUp.create({
          data: {
            organizationId,
            taskId: followUp.taskId,
            title: followUp.title,
            description: followUp.description,
            dueAt: nextDue,
            ownerUserId: followUp.ownerUserId,
            recurrence: followUp.recurrence,
            createdBy: followUp.createdBy,
          },
        });
      }
      return completed;
    });
  }

  async requestReview(auth: AuthContext, taskId: string, input: { reviewerUserId: string }) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const task = await assertTaskVisible(tx, auth, taskId, organizationId);
      assertCanEditTask(auth, task);
      if (input.reviewerUserId === task.assigneeUserId || input.reviewerUserId === task.createdBy) {
        throw new ValidationError('A task reviewer must be independent from the assignee and creator');
      }
      const existing = await tx.taskReview.findFirst({
        where: { organizationId, taskId, reviewerUserId: input.reviewerUserId, decision: 'pending' },
      });
      if (existing) throw new ConflictError('A review request for this reviewer is already pending');
      const review = await tx.taskReview.create({
        data: {
          organizationId,
          taskId,
          reviewerUserId: input.reviewerUserId,
          requestedBy: auth.user.id,
          requestedAt: new Date(),
        },
      });
      await tx.task.update({
        where: { id: taskId },
        data: { reviewerUserId: input.reviewerUserId, status: task.status === 'in_progress' || task.status === 'todo' ? 'under_review' : undefined },
      });
      await this.recordActivity(tx, organizationId, taskId, auth.user.id, 'review_requested', `Review requested from ${input.reviewerUserId}`);
      return review;
    });
  }

  async decideReview(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    reviewId: string,
    input: { decision: 'approved' | 'changes_requested' | 'rejected'; comments?: string | null },
  ) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const review = await tx.taskReview.findFirst({ where: { id: reviewId, organizationId } });
      if (!review) throw new NotFoundError('Review not found');
      if (review.decision !== 'pending') throw new ConflictError('This review has already been decided');
      if (review.reviewerUserId !== auth.user.id && !canManageProjects(auth)) {
        throw new ForbiddenError('Only the assigned reviewer can decide this review');
      }
      const task = await tx.task.findFirst({ where: { id: review.taskId, organizationId } });
      if (!task) throw new NotFoundError('Task not found');
      const nextStatus: TaskStatus =
        input.decision === 'approved' ? 'completed' : input.decision === 'rejected' ? 'in_progress' : 'changes_requested';
      if (!canTransitionTask(task.status, nextStatus) && task.status !== nextStatus) {
        throw new ConflictError(`Cannot apply review decision while task is ${task.status}`);
      }
      const now = new Date();
      const updatedReview = await tx.taskReview.update({
        where: { id: reviewId },
        data: { decision: input.decision, comments: input.comments ?? null, decidedAt: now },
      });
      await tx.task.update({
        where: { id: review.taskId },
        data: {
          status: nextStatus,
          ...(nextStatus === 'completed' ? { completedAt: now } : { completedAt: null }),
        },
      });
      await this.recordActivity(
        tx,
        organizationId,
        review.taskId,
        auth.user.id,
        'review_decided',
        `Review ${input.decision}`,
        { decision: input.decision },
      );
      await auditResource(this.audit, tx, auth, meta, {
        action: 'task.review_decided',
        resourceType: 'task_review',
        resourceId: reviewId,
        afterState: { decision: input.decision },
      });
      if (input.decision === 'approved') {
        await emitOutboxEvent(tx, {
          organizationId,
          eventType: 'task.completed',
          aggregateType: 'task',
          aggregateId: review.taskId,
          payload: { taskId: review.taskId, via: 'review' },
        });
        await dispatchWorkflowEvents(tx, organizationId, {
          eventType: 'task.completed',
          entityType: 'task',
          entityId: review.taskId,
          eventKey: `${review.taskId}:review-approved:${reviewId}`,
        });
      }
      return updatedReview;
    });
  }

  listActivity(auth: AuthContext, taskId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertTaskVisible(tx, auth, taskId, organizationId);
      if (auth.memberType === 'client') return [];
      return tx.taskActivity.findMany({ where: { organizationId, taskId }, orderBy: { createdAt: 'desc' }, take: 100 });
    });
  }

  private recordActivity(
    tx: TenantTransaction,
    organizationId: string,
    taskId: string,
    actorUserId: string,
    type: string,
    message: string,
    data?: Record<string, unknown>,
  ) {
    return tx.taskActivity.create({
      data: {
        organizationId,
        taskId,
        actorUserId,
        type,
        message,
        ...(data ? { data: data as Prisma.InputJsonValue } : {}),
      },
    });
  }
}
