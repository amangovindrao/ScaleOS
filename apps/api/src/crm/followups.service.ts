import { Inject, Injectable } from '@nestjs/common';
import type {
  DatabaseClient,
  FollowUpPriority,
  FollowUpStatus,
  FollowUpType,
  Prisma,
  TenantTransaction,
} from '@scaleos/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import { assertActiveMember, resolveUserNames } from './crm-lookups';
import {
  addDays,
  assertLeadAccess,
  canManageLeads,
  emitOutboxEvent,
  endOfDay,
  hasPermission,
  leadVisibilityWhere,
  paginated,
  parsePagination,
  recordActivity,
  recordAudit,
  startOfDay,
  withCrmTenant,
} from './crm-shared';

export interface FollowUpListQuery {
  view?: 'today' | 'upcoming' | 'overdue' | 'completed' | 'mine' | 'team' | 'all';
  leadId?: string;
  assignedUserId?: string;
  status?: FollowUpStatus;
  priority?: FollowUpPriority;
  type?: FollowUpType;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

export interface FollowUpCreateInput {
  leadId: string;
  title: string;
  description?: string | null;
  type?: FollowUpType;
  channel?: 'phone' | 'email' | 'whatsapp' | 'meeting' | 'other' | null;
  priority?: FollowUpPriority;
  dueAt: string;
  reminderAt?: string | null;
  assignedUserId?: string | null;
  activityId?: string | null;
}

const MANAGER_ROLE_KEYS = [
  'org_owner',
  'agency_admin',
  'operations_manager',
  'sales_manager',
  'department_manager',
];

export function canManageFollowUps(auth: AuthContext): boolean {
  return hasPermission(auth, 'crm.followups.manage') || canManageLeads(auth);
}

function parseDate(value: string | null | undefined, field: string): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError('Invalid date', [{ path: field, message: 'Enter a valid date and time' }]);
  }
  return date;
}

@Injectable()
export class FollowUpsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  /**
   * Sends in-app notifications for reminders and missed follow-ups. Idempotent:
   * each follow-up is notified at most once per event via dedupe keys and the
   * reminderSentAt / missedNotifiedAt markers. Missed follow-ups are never
   * silently completed; they stay pending and are flagged as overdue.
   */
  async escalateOverdue(
    tx: TenantTransaction,
    organizationId: string,
    now = new Date(),
  ): Promise<{ reminders: number; missed: number }> {
    let reminders = 0;
    let missed = 0;

    const dueReminders = await tx.followUp.findMany({
      where: {
        organizationId,
        status: 'pending',
        reminderAt: { not: null, lte: now },
        reminderSentAt: null,
      },
      include: { lead: { select: { name: true } } },
      take: 200,
    });
    for (const followUp of dueReminders) {
      await this.notify(tx, {
        organizationId,
        recipientUserId: followUp.assignedUserId,
        type: 'crm.followup.reminder',
        title: `Follow-up due: ${followUp.title}`,
        body: `Your follow-up for ${followUp.lead.name} is due ${followUp.dueAt.toISOString()}.`,
        dedupeKey: `followup-reminder:${followUp.id}`,
        data: { followUpId: followUp.id, leadId: followUp.leadId },
      });
      await tx.followUp.update({
        where: { id: followUp.id },
        data: { reminderSentAt: now },
      });
      reminders += 1;
    }

    const overdue = await tx.followUp.findMany({
      where: {
        organizationId,
        status: 'pending',
        dueAt: { lt: now },
        missedNotifiedAt: null,
      },
      include: { lead: { select: { name: true } } },
      take: 200,
    });
    if (overdue.length > 0) {
      const assignments = await tx.userRoleAssignment.findMany({
        where: {
          organizationId,
          role: { key: { in: MANAGER_ROLE_KEYS } },
        },
        select: { userId: true },
      });
      const managerIds = [...new Set(assignments.map((item) => item.userId))];
      for (const followUp of overdue) {
        await this.notify(tx, {
          organizationId,
          recipientUserId: followUp.assignedUserId,
          type: 'crm.followup.missed',
          title: `Follow-up missed: ${followUp.title}`,
          body: `The follow-up for ${followUp.lead.name} was due ${followUp.dueAt.toISOString()} and has not been completed.`,
          dedupeKey: `followup-missed:${followUp.id}:assignee`,
          data: { followUpId: followUp.id, leadId: followUp.leadId },
        });
        for (const managerId of managerIds) {
          if (managerId === followUp.assignedUserId) continue;
          await this.notify(tx, {
            organizationId,
            recipientUserId: managerId,
            type: 'crm.followup.missed.manager',
            title: `Team follow-up missed: ${followUp.title}`,
            body: `A follow-up for ${followUp.lead.name} (due ${followUp.dueAt.toISOString()}) was missed.`,
            dedupeKey: `followup-missed:${followUp.id}:manager:${managerId}`,
            data: { followUpId: followUp.id, leadId: followUp.leadId, assignedUserId: followUp.assignedUserId },
          });
        }
        await tx.followUp.update({
          where: { id: followUp.id },
          data: { escalatedAt: now, missedNotifiedAt: now },
        });
        missed += 1;
      }
    }
    return { reminders, missed };
  }

  private async notify(
    tx: TenantTransaction,
    input: {
      organizationId: string;
      recipientUserId: string;
      type: string;
      title: string;
      body: string;
      dedupeKey: string;
      data: Prisma.InputJsonValue;
    },
  ): Promise<void> {
    const existing = await tx.notification.findFirst({
      where: { organizationId: input.organizationId, dedupeKey: input.dedupeKey },
      select: { id: true },
    });
    if (existing) return;
    await tx.notification.create({
      data: {
        organizationId: input.organizationId,
        recipientUserId: input.recipientUserId,
        type: input.type,
        title: input.title.slice(0, 200),
        body: input.body,
        dedupeKey: input.dedupeKey,
        data: input.data,
      },
    });
  }

  private async refreshLeadNextFollowUp(tx: TenantTransaction, organizationId: string, leadId: string) {
    const next = await tx.followUp.findFirst({
      where: { organizationId, leadId, status: 'pending' },
      orderBy: { dueAt: 'asc' },
      select: { dueAt: true },
    });
    await tx.lead.update({
      where: { id: leadId },
      data: { nextFollowUpAt: next?.dueAt ?? null },
    });
  }

  private accessFilter(auth: AuthContext): Prisma.FollowUpWhereInput {
    if (canManageFollowUps(auth)) return {};
    const visibility = leadVisibilityWhere(auth);
    return {
      OR: [
        { assignedUserId: auth.user.id },
        { createdBy: auth.user.id },
        { lead: { is: { deletedAt: null, ...visibility } } },
      ],
    };
  }

  async list(auth: AuthContext, query: FollowUpListQuery) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const now = new Date();
      await this.escalateOverdue(tx, organizationId, now);
      const and: Prisma.FollowUpWhereInput[] = [
        { organizationId },
        { lead: { is: { organizationId, deletedAt: null } } },
        this.accessFilter(auth),
      ];
      const view = query.view ?? 'all';
      if (view === 'today') {
        and.push({ status: 'pending', dueAt: { gte: startOfDay(now), lte: endOfDay(now) } });
      } else if (view === 'upcoming') {
        and.push({ status: 'pending', dueAt: { gt: endOfDay(now) } });
      } else if (view === 'overdue') {
        and.push({ status: 'pending', dueAt: { lt: now } });
      } else if (view === 'completed') {
        and.push({ status: 'completed' });
      } else if (view === 'mine') {
        and.push({ assignedUserId: auth.user.id });
      }
      if (query.leadId) and.push({ leadId: query.leadId });
      if (query.assignedUserId) and.push({ assignedUserId: query.assignedUserId });
      if (query.status) and.push({ status: query.status });
      if (query.priority) and.push({ priority: query.priority });
      if (query.type) and.push({ type: query.type });
      if (query.from && !Number.isNaN(new Date(query.from).getTime())) {
        and.push({ dueAt: { gte: new Date(query.from) } });
      }
      if (query.to && !Number.isNaN(new Date(query.to).getTime())) {
        and.push({ dueAt: { lte: new Date(query.to) } });
      }
      const where: Prisma.FollowUpWhereInput = { AND: and };
      const { skip, take } = parsePagination(query.page, query.pageSize);
      const [total, items, counts] = await Promise.all([
        tx.followUp.count({ where }),
        tx.followUp.findMany({
          where,
          orderBy: [{ status: 'asc' }, { dueAt: 'asc' }],
          skip,
          take,
          include: { lead: { select: { id: true, name: true, companyName: true, assignedToUserId: true } } },
        }),
        this.viewCounts(tx, auth, organizationId, now),
      ]);
      const names = await resolveUserNames(tx, [
        ...items.map((item) => item.assignedUserId),
        ...items.map((item) => item.completedBy),
        ...items.map((item) => item.createdBy),
      ]);
      return {
        ...paginated(
          items.map((item) => ({
            ...item,
            isOverdue: item.status === 'pending' && item.dueAt < now,
            leadName: item.lead?.name ?? null,
            lead: undefined,
            assignedToName: names.get(item.assignedUserId) ?? null,
            completedByName: item.completedBy ? names.get(item.completedBy) ?? null : null,
            createdByName: item.createdBy ? names.get(item.createdBy) ?? null : null,
          })),
          total,
          query.page,
          query.pageSize,
        ),
        counts,
      };
    });
  }

  private async viewCounts(
    tx: TenantTransaction,
    auth: AuthContext,
    organizationId: string,
    now: Date,
  ): Promise<Record<string, number>> {
    const base: Prisma.FollowUpWhereInput = {
      organizationId,
      lead: { is: { organizationId, deletedAt: null } },
      AND: [this.accessFilter(auth)],
    };
    const [today, upcoming, overdue, completed, mine] = await Promise.all([
      tx.followUp.count({ where: { AND: [base, { status: 'pending', dueAt: { gte: startOfDay(now), lte: endOfDay(now) } }] } }),
      tx.followUp.count({ where: { AND: [base, { status: 'pending', dueAt: { gt: endOfDay(now) } }] } }),
      tx.followUp.count({ where: { AND: [base, { status: 'pending', dueAt: { lt: now } }] } }),
      tx.followUp.count({ where: { AND: [base, { status: 'completed' }] } }),
      tx.followUp.count({ where: { AND: [base, { assignedUserId: auth.user.id, status: 'pending' }] } }),
    ]);
    return { today, upcoming, overdue, completed, mine };
  }

  async create(auth: AuthContext, meta: RequestMeta | undefined, input: FollowUpCreateInput) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const lead = await tx.lead.findFirst({ where: { id: input.leadId, organizationId, deletedAt: null } });
      if (!lead) throw new NotFoundError('Lead not found');
      assertLeadAccess(auth, lead);
      if (lead.mergedIntoId) throw new ConflictError('Merged leads cannot receive new follow-ups');
      const dueAt = parseDate(input.dueAt, 'dueAt');
      if (!dueAt) throw new ValidationError('Due date is required', [{ path: 'dueAt', message: 'Required' }]);
      const reminderAt = parseDate(input.reminderAt, 'reminderAt');
      if (reminderAt && reminderAt > dueAt) {
        throw new ValidationError('Reminder must be before the due date', [
          { path: 'reminderAt', message: 'Reminder must be earlier than dueAt' },
        ]);
      }
      const assignedUserId = input.assignedUserId ?? auth.user.id;
      await assertActiveMember(tx, organizationId, assignedUserId, 'assigned user');
      if (assignedUserId !== auth.user.id && !canManageFollowUps(auth)) {
        throw new ForbiddenError('You can only assign follow-ups to yourself');
      }
      if (input.activityId) {
        const activity = await tx.leadActivity.findFirst({
          where: { id: input.activityId, organizationId, leadId: lead.id },
          select: { id: true },
        });
        if (!activity) {
          throw new ValidationError('Related activity not found on this lead', [
            { path: 'activityId', message: 'Activity not found' },
          ]);
        }
      }
      const followUp = await tx.followUp.create({
        data: {
          organizationId,
          leadId: lead.id,
          activityId: input.activityId ?? null,
          title: input.title.trim(),
          description: input.description?.trim() || null,
          type: input.type ?? 'call',
          channel: input.channel ?? null,
          priority: input.priority ?? 'medium',
          dueAt,
          reminderAt,
          assignedUserId,
          createdBy: auth.user.id,
        },
      });
      await recordActivity(tx, {
        organizationId,
        leadId: lead.id,
        type: 'follow_up',
        title: `Follow-up scheduled: ${followUp.title}`,
        description: followUp.description,
        actorUserId: auth.user.id,
        occurredAt: new Date(),
        followUpId: followUp.id,
        metadata: {
          dueAt: dueAt.toISOString(),
          assignedUserId,
          priority: followUp.priority,
          followUpType: followUp.type,
        },
      });
      await this.refreshLeadNextFollowUp(tx, organizationId, lead.id);
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'crm.followup.created',
        aggregateType: 'follow_up',
        aggregateId: followUp.id,
        payload: { followUpId: followUp.id, leadId: lead.id, assignedUserId, dueAt: dueAt.toISOString() },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.followup.created',
        resourceType: 'follow_up',
        resourceId: followUp.id,
        afterState: followUp,
      });
      return followUp;
    });
  }

  private async loadAccessible(
    tx: TenantTransaction,
    auth: AuthContext,
    organizationId: string,
    followUpId: string,
  ) {
    const followUp = await tx.followUp.findFirst({
      where: { id: followUpId, organizationId },
      include: {
        lead: {
          select: {
            id: true,
            name: true,
            organizationId: true,
            assignedToUserId: true,
            ownerUserId: true,
            createdBy: true,
            discoveredBy: true,
            deletedAt: true,
            mergedIntoId: true,
          },
        },
      },
    });
    if (!followUp) throw new NotFoundError('Follow-up not found');
    const canManage = canManageFollowUps(auth);
    const isOwner = followUp.assignedUserId === auth.user.id || followUp.createdBy === auth.user.id;
    if (!canManage && !isOwner) {
      try {
        assertLeadAccess(auth, followUp.lead);
      } catch {
        throw new NotFoundError('Follow-up not found');
      }
    }
    return followUp;
  }

  async update(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    followUpId: string,
    input: {
      title?: string;
      description?: string | null;
      type?: FollowUpType;
      channel?: 'phone' | 'email' | 'whatsapp' | 'meeting' | 'other' | null;
      priority?: FollowUpPriority;
      dueAt?: string;
      reminderAt?: string | null;
      assignedUserId?: string;
    },
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const followUp = await this.loadAccessible(tx, auth, organizationId, followUpId);
      if (followUp.status !== 'pending') {
        throw new ConflictError('Only pending follow-ups can be edited');
      }
      if (input.assignedUserId && input.assignedUserId !== followUp.assignedUserId) {
        if (!canManageFollowUps(auth)) throw new ForbiddenError('You cannot reassign follow-ups');
        await assertActiveMember(tx, organizationId, input.assignedUserId, 'assigned user');
      }
      const dueAt = input.dueAt !== undefined ? parseDate(input.dueAt, 'dueAt') : undefined;
      const reminderAt = input.reminderAt !== undefined ? parseDate(input.reminderAt, 'reminderAt') : undefined;
      const nextDue = dueAt ?? followUp.dueAt;
      const nextReminder = reminderAt === undefined ? followUp.reminderAt : reminderAt;
      if (nextReminder && nextReminder > nextDue) {
        throw new ValidationError('Reminder must be before the due date', [
          { path: 'reminderAt', message: 'Reminder must be earlier than dueAt' },
        ]);
      }
      const updated = await tx.followUp.update({
        where: { id: followUp.id },
        data: {
          title: input.title?.trim() ?? followUp.title,
          description: input.description === undefined ? followUp.description : input.description?.trim() || null,
          type: input.type ?? followUp.type,
          channel: input.channel === undefined ? followUp.channel : input.channel,
          priority: input.priority ?? followUp.priority,
          dueAt: nextDue,
          reminderAt: nextReminder,
          reminderSentAt: reminderAt !== undefined ? null : followUp.reminderSentAt,
          assignedUserId: input.assignedUserId ?? followUp.assignedUserId,
        },
      });
      await this.refreshLeadNextFollowUp(tx, organizationId, followUp.leadId);
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.followup.updated',
        resourceType: 'follow_up',
        resourceId: followUp.id,
        beforeState: followUp,
        afterState: updated,
      });
      return updated;
    });
  }

  async complete(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    followUpId: string,
    outcome: string,
  ) {
    const cleanOutcome = outcome.trim();
    if (!cleanOutcome) {
      throw new ValidationError('A completed follow-up must capture its actual outcome', [
        { path: 'outcome', message: 'Outcome is required' },
      ]);
    }
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const followUp = await this.loadAccessible(tx, auth, organizationId, followUpId);
      if (followUp.status !== 'pending') {
        throw new ConflictError('Only pending follow-ups can be completed');
      }
      if (followUp.lead.mergedIntoId) {
        throw new ConflictError('The related lead was merged; this follow-up can no longer be completed');
      }
      const now = new Date();
      const updated = await tx.followUp.update({
        where: { id: followUp.id },
        data: {
          status: 'completed',
          outcome: cleanOutcome,
          completedAt: now,
          completedBy: auth.user.id,
        },
      });
      await recordActivity(tx, {
        organizationId,
        leadId: followUp.leadId,
        type: 'follow_up',
        title: `Follow-up completed: ${followUp.title}`,
        description: cleanOutcome,
        actorUserId: auth.user.id,
        outcome: cleanOutcome,
        followUpId: followUp.id,
        metadata: { completedAt: now.toISOString(), wasOverdue: followUp.dueAt < now },
      });
      await this.refreshLeadNextFollowUp(tx, organizationId, followUp.leadId);
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'crm.followup.completed',
        aggregateType: 'follow_up',
        aggregateId: followUp.id,
        payload: { followUpId: followUp.id, leadId: followUp.leadId, completedBy: auth.user.id },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.followup.completed',
        resourceType: 'follow_up',
        resourceId: followUp.id,
        beforeState: followUp,
        afterState: updated,
      });
      return updated;
    });
  }

  async reschedule(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    followUpId: string,
    input: { dueAt: string; reason?: string | null; assignedUserId?: string | null },
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const followUp = await this.loadAccessible(tx, auth, organizationId, followUpId);
      if (followUp.status !== 'pending') {
        throw new ConflictError('Only pending follow-ups can be rescheduled');
      }
      const dueAt = parseDate(input.dueAt, 'dueAt');
      if (!dueAt) throw new ValidationError('New due date is required', [{ path: 'dueAt', message: 'Required' }]);
      if (dueAt.getTime() === followUp.dueAt.getTime()) {
        throw new ValidationError('The new due date must differ from the current due date', [
          { path: 'dueAt', message: 'Choose a different date and time' },
        ]);
      }
      const assignedUserId = input.assignedUserId ?? followUp.assignedUserId;
      if (assignedUserId !== followUp.assignedUserId) {
        if (!canManageFollowUps(auth)) throw new ForbiddenError('You cannot reassign follow-ups');
        await assertActiveMember(tx, organizationId, assignedUserId, 'assigned user');
      }
      const now = new Date();
      const reason = input.reason?.trim() || 'Rescheduled';
      await tx.followUp.update({
        where: { id: followUp.id },
        data: {
          status: 'cancelled',
          cancelledAt: now,
          cancelReason: `Rescheduled to ${dueAt.toISOString()}`.slice(0, 300),
        },
      });
      const replacement = await tx.followUp.create({
        data: {
          organizationId,
          leadId: followUp.leadId,
          activityId: followUp.activityId,
          title: followUp.title,
          description: followUp.description,
          type: followUp.type,
          channel: followUp.channel,
          priority: followUp.priority,
          dueAt,
          reminderAt: null,
          assignedUserId,
          createdBy: auth.user.id,
          rescheduledFromId: followUp.id,
          rescheduleCount: followUp.rescheduleCount + 1,
        },
      });
      await recordActivity(tx, {
        organizationId,
        leadId: followUp.leadId,
        type: 'follow_up',
        title: `Follow-up rescheduled: ${followUp.title}`,
        description: `${reason} (from ${followUp.dueAt.toISOString()} to ${dueAt.toISOString()})`,
        actorUserId: auth.user.id,
        occurredAt: now,
        followUpId: replacement.id,
        metadata: {
          previousFollowUpId: followUp.id,
          previousDueAt: followUp.dueAt.toISOString(),
          dueAt: dueAt.toISOString(),
          reason,
          rescheduleCount: replacement.rescheduleCount,
        },
      });
      await this.refreshLeadNextFollowUp(tx, organizationId, followUp.leadId);
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'crm.followup.rescheduled',
        aggregateType: 'follow_up',
        aggregateId: replacement.id,
        payload: {
          previousFollowUpId: followUp.id,
          followUpId: replacement.id,
          leadId: followUp.leadId,
          dueAt: dueAt.toISOString(),
        },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.followup.rescheduled',
        resourceType: 'follow_up',
        resourceId: replacement.id,
        beforeState: { followUpId: followUp.id, dueAt: followUp.dueAt.toISOString() },
        afterState: { followUpId: replacement.id, dueAt: dueAt.toISOString(), reason },
      });
      return replacement;
    });
  }

  async cancel(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    followUpId: string,
    reason?: string | null,
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const followUp = await this.loadAccessible(tx, auth, organizationId, followUpId);
      if (followUp.status !== 'pending') {
        throw new ConflictError('Only pending follow-ups can be cancelled');
      }
      const now = new Date();
      const updated = await tx.followUp.update({
        where: { id: followUp.id },
        data: {
          status: 'cancelled',
          cancelledAt: now,
          cancelReason: reason?.trim() || 'Cancelled by user',
        },
      });
      await recordActivity(tx, {
        organizationId,
        leadId: followUp.leadId,
        type: 'follow_up',
        title: `Follow-up cancelled: ${followUp.title}`,
        description: updated.cancelReason,
        actorUserId: auth.user.id,
        followUpId: followUp.id,
      });
      await this.refreshLeadNextFollowUp(tx, organizationId, followUp.leadId);
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.followup.cancelled',
        resourceType: 'follow_up',
        resourceId: followUp.id,
        beforeState: followUp,
        afterState: updated,
      });
      return updated;
    });
  }

  async scanOverdue(auth: AuthContext) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      return this.escalateOverdue(tx, organizationId, new Date());
    });
  }
}

export function defaultFollowUpDue(now = new Date()): Date {
  return addDays(now, 1);
}
