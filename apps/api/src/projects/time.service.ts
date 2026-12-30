import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient, Prisma, TenantTransaction, TimeEntryStatus } from '@scaleos/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  calculateDurationMinutes,
  intervalsOverlap,
  summarizeTimesheet,
} from './project-logic';
import {
  assertProjectVisible,
  auditResource,
  canApproveTime,
  parseDateOnly,
  parseOptionalDate,
  withDeliveryTenant,
} from './projects-shared';

export interface TimeEntryListQuery {
  projectId?: string;
  taskId?: string;
  userId?: string;
  status?: TimeEntryStatus;
  running?: 'true' | 'false';
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

@Injectable()
export class TimeService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  list(auth: AuthContext, query: TimeEntryListQuery) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.TimeEntryWhereInput = {
        organizationId,
        ...(query.projectId ? { projectId: query.projectId } : {}),
        ...(query.taskId ? { taskId: query.taskId } : {}),
        // The restriction comes last so a userId filter cannot widen it.
        ...(!canApproveTime(auth)
          ? { userId: auth.user.id }
          : query.userId
            ? { userId: query.userId }
            : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.running ? { source: 'timer', endedAt: query.running === 'true' ? null : { not: null } } : {}),
        ...(query.from || query.to
          ? {
              workDate: {
                ...(query.from ? { gte: parseDateOnly(query.from) } : {}),
                ...(query.to ? { lte: parseDateOnly(query.to) } : {}),
              },
            }
          : {}),
      };
      const [total, rows] = await Promise.all([
        tx.timeEntry.count({ where }),
        tx.timeEntry.findMany({
          where,
          orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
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

  async createManual(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: {
      projectId: string;
      taskId?: string | null;
      description?: string | null;
      workDate?: string;
      startedAt?: string;
      endedAt?: string;
      durationMinutes?: number;
      billable?: boolean;
    },
  ) {
    if (!auth.permissions.includes('delivery.time.create')) {
      throw new ForbiddenError('You do not have permission to log time');
    }
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      return this.insertEntry(tx, auth, meta, organizationId, input, 'manual');
    });
  }

  async startTimer(auth: AuthContext, input: { projectId: string; taskId?: string | null; description?: string | null }) {
    if (!auth.permissions.includes('delivery.time.create')) {
      throw new ForbiddenError('You do not have permission to log time');
    }
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      await assertProjectVisible(tx, auth, input.projectId, organizationId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`timer:${organizationId}:${auth.user.id}`}))`;
      const running = await tx.timeEntry.findFirst({
        where: { organizationId, userId: auth.user.id, endedAt: null, source: 'timer' },
      });
      if (running) throw new ConflictError('A timer is already running');
      const task = input.taskId ? await this.requireTask(tx, organizationId, input.taskId, input.projectId) : null;
      return tx.timeEntry.create({
        data: {
          organizationId,
          projectId: input.projectId,
          taskId: task?.id ?? null,
          userId: auth.user.id,
          description: input.description?.trim() || null,
          workDate: new Date(new Date().toISOString().slice(0, 10)),
          startedAt: new Date(),
          durationMinutes: 0,
          source: 'timer',
          status: 'draft',
        },
      });
    });
  }

  async stopTimer(auth: AuthContext, entryId: string, breakMinutes = 0) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const entry = await tx.timeEntry.findFirst({ where: { id: entryId, organizationId } });
      if (!entry) throw new NotFoundError('Time entry not found');
      if (entry.userId !== auth.user.id) throw new ForbiddenError('Only the owner can stop this timer');
      if (entry.source !== 'timer' || !entry.startedAt || entry.endedAt) {
        throw new ConflictError('Timer is not running');
      }
      const endedAt = new Date();
      const durationMinutes = calculateDurationMinutes(entry.startedAt, endedAt, breakMinutes);
      const updated = await tx.timeEntry.update({
        where: { id: entryId },
        data: { endedAt, durationMinutes },
      });
      if (updated.taskId) {
        await tx.task.update({
          where: { id: updated.taskId },
          data: { actualMinutes: { increment: durationMinutes } },
        });
      }
      return updated;
    });
  }

  async submit(auth: AuthContext, entryId: string) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const entry = await tx.timeEntry.findFirst({ where: { id: entryId, organizationId } });
      if (!entry) throw new NotFoundError('Time entry not found');
      if (entry.userId !== auth.user.id) throw new ForbiddenError('Only the owner can submit this entry');
      if (entry.status !== 'draft' && entry.status !== 'rejected') {
        throw new ConflictError('Only draft or rejected entries can be submitted');
      }
      if (entry.durationMinutes <= 0) throw new ValidationError('Time entries must have a positive duration');
      return tx.timeEntry.update({
        where: { id: entryId },
        data: { status: 'submitted', submittedAt: new Date(), rejectionReason: null },
      });
    });
  }

  async decide(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    entryId: string,
    approve: boolean,
    reason?: string | null,
  ) {
    if (!canApproveTime(auth)) {
      throw new ForbiddenError('You do not have permission to approve time entries');
    }
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const entry = await tx.timeEntry.findFirst({ where: { id: entryId, organizationId } });
      if (!entry) throw new NotFoundError('Time entry not found');
      if (entry.status !== 'submitted') throw new ConflictError('Only submitted entries can be reviewed');
      if (!approve && !reason?.trim()) throw new ValidationError('A rejection reason is required');
      const updated = await tx.timeEntry.update({
        where: { id: entryId },
        data: {
          status: approve ? 'approved' : 'rejected',
          approvedBy: approve ? auth.user.id : null,
          approvedAt: approve ? new Date() : null,
          rejectionReason: approve ? null : reason?.trim() ?? null,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: approve ? 'time_entry.approved' : 'time_entry.rejected',
        resourceType: 'time_entry',
        resourceId: entryId,
        beforeState: { status: entry.status },
        afterState: { status: updated.status },
      });
      return updated;
    });
  }

  summary(auth: AuthContext, query: { from?: string; to?: string }) {
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const entries = await tx.timeEntry.findMany({
        where: {
          organizationId,
          ...(canApproveTime(auth) ? {} : { userId: auth.user.id }),
          ...(query.from || query.to
            ? {
                workDate: {
                  ...(query.from ? { gte: parseDateOnly(query.from) } : {}),
                  ...(query.to ? { lte: parseDateOnly(query.to) } : {}),
                },
              }
            : {}),
        },
        select: { projectId: true, taskId: true, userId: true, durationMinutes: true, billable: true, status: true },
      });
      return summarizeTimesheet(entries);
    });
  }

  private async insertEntry(
    tx: TenantTransaction,
    auth: AuthContext,
    meta: RequestMeta | undefined,
    organizationId: string,
    input: {
      projectId: string;
      taskId?: string | null;
      description?: string | null;
      workDate?: string;
      startedAt?: string;
      endedAt?: string;
      durationMinutes?: number;
      billable?: boolean;
    },
    source: string,
  ) {
    await assertProjectVisible(tx, auth, input.projectId, organizationId);
    if (input.taskId) {
      await this.requireTask(tx, organizationId, input.taskId, input.projectId);
    }
    const startedAt = parseOptionalDate(input.startedAt);
    const endedAt = parseOptionalDate(input.endedAt);
    let durationMinutes: number;
    if (startedAt && endedAt) {
      if (endedAt < startedAt) throw new ValidationError('End time must be after start time');
      durationMinutes = calculateDurationMinutes(startedAt, endedAt);
    } else if (typeof input.durationMinutes === 'number' && input.durationMinutes > 0) {
      durationMinutes = Math.floor(input.durationMinutes);
    } else {
      throw new ValidationError('Provide a duration or both start and end times');
    }
    if (durationMinutes > 24 * 60) throw new ValidationError('A single time entry cannot exceed 24 hours');
    if (startedAt && endedAt) {
      const sameDay = await tx.timeEntry.findMany({
        where: {
          organizationId,
          userId: auth.user.id,
          startedAt: { not: null },
          endedAt: { not: null },
          workDate: input.workDate ? parseDateOnly(input.workDate) : parseDateOnly(input.startedAt ?? new Date().toISOString()),
        },
        select: { startedAt: true, endedAt: true },
      });
      for (const other of sameDay) {
        if (!other.startedAt || !other.endedAt) continue;
        if (intervalsOverlap({ start: startedAt, end: endedAt }, { start: other.startedAt, end: other.endedAt })) {
          throw new ConflictError('This time entry overlaps another entry');
        }
      }
    }
    const created = await tx.timeEntry.create({
      data: {
        organizationId,
        projectId: input.projectId,
        taskId: input.taskId ?? null,
        userId: auth.user.id,
        description: input.description?.trim() || null,
        workDate: input.workDate
          ? parseDateOnly(input.workDate)
          : parseDateOnly((startedAt ?? new Date()).toISOString()),
        startedAt,
        endedAt,
        durationMinutes,
        billable: input.billable ?? true,
        source,
        status: 'draft',
      },
    });
    await auditResource(this.audit, tx, auth, meta, {
      action: 'time_entry.created',
      resourceType: 'time_entry',
      resourceId: created.id,
      afterState: { projectId: created.projectId, durationMinutes: created.durationMinutes },
    });
    return created;
  }

  private async requireTask(tx: TenantTransaction, organizationId: string, taskId: string, projectId: string) {
    const task = await tx.task.findFirst({ where: { id: taskId, organizationId }, select: { id: true, projectId: true } });
    if (!task) throw new NotFoundError('Task not found');
    if (task.projectId !== projectId) throw new ValidationError('Task does not belong to this project');
    return task;
  }
}
