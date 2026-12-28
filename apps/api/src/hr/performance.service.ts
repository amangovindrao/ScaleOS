import { Inject, Injectable } from '@nestjs/common';
import type {
  AnnouncementAudience,
  DatabaseClient,
  EvaluationCriterion,
  PerformanceCycleStatus,
  Prisma,
  ReviewType,
  TenantTransaction,
} from '@scaleon/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@scaleon/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  auditResource,
  canManageAnnouncements,
  canManagePerformance,
  ensureHrSettings,
  employeeForUser,
  internForUser,
  asText,
  internForUser as findInternForUser,
  parseDateOnly,
  parseOptionalDate,
  withHrTenant,
} from './hr-shared';
import { computeWeightedScore, type EvaluationCriterionInput } from './hr-logic';

function criteriaFrom(rows: EvaluationCriterion[]): EvaluationCriterionInput[] {
  return rows.map((row) => ({ id: row.id, weight: Number(row.weight), maxScore: row.maxScore }));
}

@Injectable()
export class PerformanceService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async listCycles(auth: AuthContext) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.performanceCycle.findMany({
        where: { organizationId },
        orderBy: { startDate: 'desc' },
        include: { _count: { select: { reviews: true, criteria: true } } },
      }),
    );
  }

  async createCycle(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const startDate = parseDateOnly(asText(body.startDate));
      const endDate = parseDateOnly(asText(body.endDate));
      if (endDate.getTime() < startDate.getTime()) throw new ValidationError('Cycle end date must be on or after the start date');
      const cycle = await tx.performanceCycle.create({
        data: {
          organizationId,
          name: asText(body.name),
          periodType: asText(body.periodType ?? 'quarterly'),
          startDate,
          endDate,
          status: 'draft',
          departmentId: (body.departmentId as string | null | undefined) ?? null,
          createdBy: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.performance_cycle.created',
        resourceType: 'performance_cycle',
        resourceId: cycle.id,
        afterState: cycle,
      });
      return cycle;
    });
  }

  async updateCycle(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.performanceCycle.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Performance cycle not found');
      const target = body.status as PerformanceCycleStatus | undefined;
      if (target && target !== existing.status) {
        const transitions: Record<PerformanceCycleStatus, PerformanceCycleStatus[]> = {
          draft: ['active'],
          active: ['completed'],
          completed: [],
        };
        if (!transitions[existing.status].includes(target)) {
          throw new ConflictError(`Cannot move performance cycle from ${existing.status} to ${target}`);
        }
      }
      const updated = await tx.performanceCycle.update({
        where: { id },
        data: {
          name: body.name === undefined ? undefined : asText(body.name),
          periodType: body.periodType === undefined ? undefined : asText(body.periodType),
          startDate: body.startDate === undefined ? undefined : parseDateOnly(asText(body.startDate)),
          endDate: body.endDate === undefined ? undefined : parseDateOnly(asText(body.endDate)),
          departmentId: body.departmentId === undefined ? undefined : ((body.departmentId as string | null) ?? null),
          status: target ?? undefined,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.performance_cycle.updated',
        resourceType: 'performance_cycle',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async listCriteria(auth: AuthContext, query: { cycleId?: string; appliesTo?: string }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.evaluationCriterion.findMany({
        where: {
          organizationId,
          ...(query.cycleId ? { OR: [{ cycleId: query.cycleId }, { cycleId: null }] } : {}),
          ...(query.appliesTo ? { appliesTo: query.appliesTo } : {}),
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
    );
  }

  async createCriterion(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const weight = Number(body.weight ?? 1);
      const maxScore = Number(body.maxScore ?? 5);
      if (!Number.isFinite(weight) || weight <= 0) throw new ValidationError('Weight must be greater than zero');
      if (!Number.isInteger(maxScore) || maxScore <= 0) throw new ValidationError('Max score must be a positive integer');
      const criterion = await tx.evaluationCriterion.create({
        data: {
          organizationId,
          cycleId: (body.cycleId as string | null | undefined) ?? null,
          name: asText(body.name),
          description: (body.description as string | null | undefined) ?? null,
          weight,
          maxScore,
          appliesTo: asText(body.appliesTo ?? 'employee'),
          sortOrder: Number(body.sortOrder ?? 0),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.evaluation_criterion.created',
        resourceType: 'evaluation_criterion',
        resourceId: criterion.id,
        afterState: criterion,
      });
      return criterion;
    });
  }

  async updateCriterion(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.evaluationCriterion.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Evaluation criterion not found');
      const updated = await tx.evaluationCriterion.update({
        where: { id },
        data: {
          name: body.name === undefined ? undefined : asText(body.name),
          description: body.description === undefined ? undefined : ((body.description as string | null) ?? null),
          weight: body.weight === undefined ? undefined : Number(body.weight),
          maxScore: body.maxScore === undefined ? undefined : Number(body.maxScore),
          appliesTo: body.appliesTo === undefined ? undefined : asText(body.appliesTo),
          sortOrder: body.sortOrder === undefined ? undefined : Number(body.sortOrder),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.evaluation_criterion.updated',
        resourceType: 'evaluation_criterion',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async generateReviews(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: { cycleId: string; subject: 'employee' | 'intern'; departmentId?: string | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const cycle = await tx.performanceCycle.findFirst({ where: { id: body.cycleId, organizationId } });
      if (!cycle) throw new NotFoundError('Performance cycle not found');
      if (cycle.status !== 'active') throw new ConflictError('Reviews can only be generated for an active cycle');
      const departmentId = body.departmentId ?? cycle.departmentId ?? undefined;
      let created = 0;
      let skipped = 0;
      const ensureReview = async (input: {
        employeeId: string | null;
        internId: string | null;
        reviewerUserId: string | null;
        reviewType: ReviewType;
      }) => {
        if (!input.reviewerUserId) {
          skipped += 1;
          return;
        }
        const existing = await tx.performanceReview.findFirst({
          where: {
            organizationId,
            cycleId: cycle.id,
            employeeId: input.employeeId,
            internId: input.internId,
            reviewType: input.reviewType,
          },
          select: { id: true },
        });
        if (existing) {
          skipped += 1;
          return;
        }
        await tx.performanceReview.create({
          data: {
            organizationId,
            cycleId: cycle.id,
            employeeId: input.employeeId,
            internId: input.internId,
            reviewerUserId: input.reviewerUserId,
            reviewType: input.reviewType,
            status: 'pending',
            scores: {},
            goals: [],
          },
        });
        created += 1;
      };
      if (body.subject === 'employee') {
        const employees = await tx.employee.findMany({
          where: {
            organizationId,
            archivedAt: null,
            status: { in: ['active', 'on_hold', 'notice_period'] },
            ...(departmentId ? { departmentId } : {}),
          },
          select: { id: true, userId: true, managerId: true },
        });
        for (const employee of employees) {
          await ensureReview({ employeeId: employee.id, internId: null, reviewerUserId: employee.userId, reviewType: 'self' });
          if (employee.managerId && employee.managerId !== employee.userId) {
            await ensureReview({ employeeId: employee.id, internId: null, reviewerUserId: employee.managerId, reviewType: 'manager' });
          } else {
            skipped += 1;
          }
        }
      } else {
        const interns = await tx.intern.findMany({
          where: {
            organizationId,
            archivedAt: null,
            status: { in: ['active', 'on_hold', 'completed', 'onboarding'] },
            ...(departmentId ? { departmentId } : {}),
          },
          select: { id: true, userId: true, mentorId: true },
        });
        for (const intern of interns) {
          await ensureReview({ employeeId: null, internId: intern.id, reviewerUserId: intern.userId, reviewType: 'self' });
          await ensureReview({ employeeId: null, internId: intern.id, reviewerUserId: intern.mentorId, reviewType: 'mentor' });
        }
      }
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.performance_reviews.generated',
        resourceType: 'performance_cycle',
        resourceId: cycle.id,
        metadata: { created, skipped, subject: body.subject },
      });
      return { cycleId: cycle.id, created, skipped };
    });
  }

  async listReviews(
    auth: AuthContext,
    query: { cycleId?: string; status?: string; reviewType?: ReviewType; page: number; pageSize: number },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.PerformanceReviewWhereInput = {
        organizationId,
        ...(query.cycleId ? { cycleId: query.cycleId } : {}),
        ...(query.reviewType ? { reviewType: query.reviewType } : {}),
        ...(query.status ? { status: query.status as Prisma.EnumReviewStatusFilter['equals'] } : {}),
      };
      if (!canManagePerformance(auth)) {
        const [employee, intern] = await Promise.all([
          employeeForUser(tx, organizationId, auth.user.id),
          findInternForUser(tx, organizationId, auth.user.id),
        ]);
        where.AND = [
          {
            OR: [
              { reviewerUserId: auth.user.id },
              ...(employee ? [{ employeeId: employee.id }] : []),
              ...(intern ? [{ internId: intern.id }] : []),
            ],
          },
        ];
      }
      const [items, total] = await Promise.all([
        tx.performanceReview.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: {
            cycle: { select: { id: true, name: true, status: true } },
            employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
            intern: { select: { id: true, firstName: true, lastName: true, internCode: true } },
          },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.performanceReview.count({ where }),
      ]);
      return { items, total, page: query.page, pageSize: query.pageSize };
    });
  }

  async submitReview(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const review = await tx.performanceReview.findFirst({ where: { id, organizationId } });
      if (!review) throw new NotFoundError('Performance review not found');
      const isReviewer = review.reviewerUserId === auth.user.id;
      if (!isReviewer && !canManagePerformance(auth)) throw new ForbiddenError('You cannot submit this review');
      if (review.status === 'submitted' || review.status === 'completed') throw new ConflictError('Review has already been submitted');
      const subjectType = review.internId ? 'intern' : 'employee';
      const criteria = await tx.evaluationCriterion.findMany({
        where: {
          organizationId,
          appliesTo: subjectType,
          OR: [{ cycleId: review.cycleId }, { cycleId: null }],
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      const scores = (body.scores ?? {}) as Record<string, number>;
      let overallScore: number | null;
      if (criteria.length > 0) {
        overallScore = computeWeightedScore(scores, criteriaFrom(criteria)).overall;
      } else {
        const values = Object.values(scores).filter((value) => Number.isFinite(Number(value))).map(Number);
        overallScore = values.length > 0 ? Math.round((values.reduce((sum, value) => sum + Math.min(Math.max(value, 0), 5), 0) / values.length) * 100) / 100 : null;
      }
      const updated = await tx.performanceReview.update({
        where: { id },
        data: {
          scores: scores,
          strengths: body.strengths === undefined ? review.strengths : ((body.strengths as string | null) ?? null),
          improvements: body.improvements === undefined ? review.improvements : ((body.improvements as string | null) ?? null),
          goals: (body.goals === undefined ? review.goals : body.goals) as Prisma.InputJsonValue,
          overallScore,
          status: 'submitted',
          submittedAt: new Date(),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.performance_review.submitted',
        resourceType: 'performance_review',
        resourceId: id,
        beforeState: { status: review.status },
        afterState: { status: updated.status, overallScore },
      });
      return updated;
    });
  }

  async acknowledgeReview(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const review = await tx.performanceReview.findFirst({ where: { id, organizationId } });
      if (!review) throw new NotFoundError('Performance review not found');
      if (review.status !== 'submitted') throw new ConflictError('Only submitted reviews can be acknowledged');
      let isSubject = false;
      if (review.employeeId) {
        const employee = await employeeForUser(tx, organizationId, auth.user.id);
        isSubject = employee?.id === review.employeeId;
      } else if (review.internId) {
        const intern = await internForUser(tx, organizationId, auth.user.id);
        isSubject = intern?.id === review.internId;
      }
      if (!isSubject) throw new ForbiddenError('Only the review subject can acknowledge this review');
      const updated = await tx.performanceReview.update({
        where: { id },
        data: { acknowledgedAt: new Date(), status: 'completed' },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.performance_review.acknowledged',
        resourceType: 'performance_review',
        resourceId: id,
      });
      return updated;
    });
  }

  private async visibleAnnouncements(
    tx: TenantTransaction,
    organizationId: string,
    auth: AuthContext,
    where: Prisma.AnnouncementWhereInput,
  ) {
    const now = new Date();
    const [employee, intern] = await Promise.all([
      employeeForUser(tx, organizationId, auth.user.id),
      internForUser(tx, organizationId, auth.user.id),
    ]);
    const audience: Prisma.AnnouncementWhereInput[] = [
      { audienceType: 'organization' },
      { audienceType: 'user', audienceId: auth.user.id },
    ];
    if (employee) {
      audience.push({ audienceType: 'employees' });
      if (employee.departmentId) audience.push({ audienceType: 'department', audienceId: employee.departmentId });
      if (employee.teamId) audience.push({ audienceType: 'team', audienceId: employee.teamId });
    }
    if (intern) {
      audience.push({ audienceType: 'interns' });
      if (intern.departmentId) audience.push({ audienceType: 'department', audienceId: intern.departmentId });
      if (intern.teamId) audience.push({ audienceType: 'team', audienceId: intern.teamId });
    }
    const rows = await tx.announcement.findMany({
      where: {
        organizationId,
        ...where,
        publishedAt: { not: null, lte: now },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gte: now } }] },
          ...(canManageAnnouncements(auth) ? [] : [{ OR: audience }]),
        ],
      },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    const acknowledgements = await tx.announcementAcknowledgement.findMany({
      where: { organizationId, userId: auth.user.id, announcementId: { in: rows.map((row) => row.id) } },
      select: { announcementId: true, acknowledgedAt: true },
    });
    const ackMap = new Map(acknowledgements.map((ack) => [ack.announcementId, ack.acknowledgedAt]));
    return rows.map((row) => ({ ...row, acknowledgedByMe: ackMap.has(row.id), acknowledgedAt: ackMap.get(row.id) ?? null }));
  }

  async listAnnouncements(auth: AuthContext) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      if (canManageAnnouncements(auth)) {
        const rows = await tx.announcement.findMany({
          where: { organizationId },
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: { _count: { select: { acknowledgements: true } } },
        });
        return rows;
      }
      return this.visibleAnnouncements(tx, organizationId, auth, {});
    });
  }

  async createAnnouncement(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const audienceType = (body.audienceType as AnnouncementAudience | undefined) ?? 'organization';
      const audienceId = (body.audienceId as string | null | undefined) ?? null;
      if (audienceType !== 'organization' && audienceType !== 'employees' && audienceType !== 'interns' && !audienceId) {
        throw new ValidationError('An audience id is required for this audience type');
      }
      const announcement = await tx.announcement.create({
        data: {
          organizationId,
          title: asText(body.title),
          body: asText(body.body),
          audienceType,
          audienceId,
          requiresAck: body.requiresAck === undefined ? false : Boolean(body.requiresAck),
          isMandatory: body.isMandatory === undefined ? false : Boolean(body.isMandatory),
          attachments: (body.attachments ?? []),
          publishedAt: body.publish === true ? new Date() : null,
          expiresAt: parseOptionalDate(body.expiresAt as string | null | undefined),
          createdBy: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.announcement.created',
        resourceType: 'announcement',
        resourceId: announcement.id,
        afterState: announcement,
      });
      return announcement;
    });
  }

  async updateAnnouncement(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.announcement.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Announcement not found');
      const updated = await tx.announcement.update({
        where: { id },
        data: {
          title: body.title === undefined ? undefined : asText(body.title),
          body: body.body === undefined ? undefined : asText(body.body),
          audienceType: body.audienceType === undefined ? undefined : (body.audienceType as AnnouncementAudience),
          audienceId: body.audienceId === undefined ? undefined : ((body.audienceId as string | null) ?? null),
          requiresAck: body.requiresAck === undefined ? undefined : Boolean(body.requiresAck),
          isMandatory: body.isMandatory === undefined ? undefined : Boolean(body.isMandatory),
          attachments: body.attachments === undefined ? undefined : (body.attachments as Prisma.InputJsonValue),
          expiresAt: body.expiresAt === undefined ? undefined : parseOptionalDate(body.expiresAt as string | null),
          publishedAt: body.publish === true && !existing.publishedAt ? new Date() : existing.publishedAt,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.announcement.updated',
        resourceType: 'announcement',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async acknowledgeAnnouncement(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const visible = await this.visibleAnnouncements(tx, organizationId, auth, { id });
      if (visible.length === 0) throw new NotFoundError('Announcement not found');
      const existing = await tx.announcementAcknowledgement.findFirst({
        where: { organizationId, announcementId: id, userId: auth.user.id },
      });
      const ack = existing
        ? existing
        : await tx.announcementAcknowledgement.create({
            data: { organizationId, announcementId: id, userId: auth.user.id, acknowledgedAt: new Date() },
          });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.announcement.acknowledged',
        resourceType: 'announcement',
        resourceId: id,
      });
      return ack;
    });
  }

  async dashboard(auth: AuthContext) {
    if (!auth.permissions.some((permission) => permission.startsWith('hr.'))) {
      throw new ForbiddenError('You do not have access to the HR dashboard');
    }
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const now = new Date();
      const todayKey = now.toISOString().slice(0, 10);
      const dayStart = new Date(`${todayKey}T00:00:00.000Z`);
      const dayEnd = new Date(`${todayKey}T23:59:59.999Z`);
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      const settings = await ensureHrSettings(tx, organizationId);
      const [
        employeeStatusGroups,
        employeeDeptGroups,
        internStatusGroups,
        internProgramGroups,
        newHires,
        todayRecords,
        pendingLeave,
        pendingCorrections,
        upcomingInterviews,
        pendingReviews,
        certificatesIssued,
        probationDue,
        upcomingHolidays,
        employeesForDates,
      ] = await Promise.all([
        tx.employee.groupBy({ by: ['status'], where: { organizationId, archivedAt: null }, _count: { _all: true } }),
        tx.employee.groupBy({ by: ['departmentId'], where: { organizationId, archivedAt: null }, _count: { _all: true } }),
        tx.intern.groupBy({ by: ['status'], where: { organizationId, archivedAt: null }, _count: { _all: true } }),
        tx.intern.groupBy({ by: ['programId'], where: { organizationId, archivedAt: null }, _count: { _all: true } }),
        tx.employee.count({ where: { organizationId, archivedAt: null, joinDate: { gte: monthStart, lte: now } } }),
        tx.attendanceRecord.groupBy({ by: ['status'], where: { organizationId, workDate: { gte: dayStart, lte: dayEnd } }, _count: { _all: true } }),
        tx.leaveRequest.count({ where: { organizationId, status: { in: ['pending_manager', 'pending_hr'] } } }),
        tx.attendanceCorrection.count({ where: { organizationId, status: 'pending' } }),
        tx.interview.findMany({
          where: { organizationId, status: 'scheduled', scheduledAt: { gte: now } },
          orderBy: { scheduledAt: 'asc' },
          take: 10,
          include: { candidate: { select: { id: true, firstName: true, lastName: true, email: true } } },
        }),
        tx.performanceReview.count({ where: { organizationId, status: { in: ['pending', 'in_progress', 'submitted'] } } }),
        tx.certificate.count({ where: { organizationId, status: 'issued' } }),
        tx.employee.count({
          where: {
            organizationId,
            archivedAt: null,
            confirmationDate: null,
            probationEndDate: { gte: now, lte: in30Days },
          },
        }),
        tx.holiday.findMany({
          where: { organizationId, date: { gte: dayStart } },
          orderBy: { date: 'asc' },
          take: 10,
        }),
        settings.showBirthdays || settings.showAnniversaries
          ? tx.employee.findMany({
              where: { organizationId, archivedAt: null, status: { not: 'archived' } },
              select: { id: true, firstName: true, lastName: true, dateOfBirth: true, joinDate: true },
            })
          : Promise.resolve([]),
      ]);
      const [departments, programs] = await Promise.all([
        tx.department.findMany({ where: { organizationId }, select: { id: true, name: true } }),
        tx.internshipProgram.findMany({ where: { organizationId }, select: { id: true, name: true } }),
      ]);
      const departmentName = new Map(departments.map((department) => [department.id, department.name]));
      const programName = new Map(programs.map((program) => [program.id, program.name]));
      const employeesByDepartment = employeeDeptGroups.map((group) => ({
        departmentId: group.departmentId,
        departmentName: group.departmentId ? departmentName.get(group.departmentId) ?? 'Unknown' : 'Unassigned',
        count: group._count._all,
      }));
      const internsByProgram = internProgramGroups.map((group) => ({
        programId: group.programId,
        programName: group.programId ? programName.get(group.programId) ?? 'Unknown' : 'Unassigned',
        count: group._count._all,
      }));
      const attendanceToday: Record<string, number> = {};
      for (const group of todayRecords) attendanceToday[group.status] = group._count._all;
      const activeEmployeeCount = await tx.employee.count({
        where: { organizationId, archivedAt: null, status: { in: ['onboarding', 'active', 'on_hold', 'notice_period'] } },
      });
      const activeInternCount = await tx.intern.count({
        where: { organizationId, archivedAt: null, status: { in: ['onboarding', 'active', 'on_hold'] } },
      });
      const birthdays = settings.showBirthdays
        ? (employeesForDates as Array<{ id: string; firstName: string; lastName: string; dateOfBirth: Date | null; joinDate: Date }>)
            .filter((employee) => employee.dateOfBirth && employee.dateOfBirth.getUTCMonth() === now.getUTCMonth() && employee.dateOfBirth.getUTCDate() === now.getUTCDate())
            .map((employee) => ({ id: employee.id, name: `${employee.firstName} ${employee.lastName}`.trim(), dateOfBirth: employee.dateOfBirth }))
        : [];
      const anniversaries = settings.showAnniversaries
        ? (employeesForDates as Array<{ id: string; firstName: string; lastName: string; dateOfBirth: Date | null; joinDate: Date }>)
            .filter((employee) => employee.joinDate.getUTCMonth() === now.getUTCMonth() && employee.joinDate.getUTCDate() === now.getUTCDate() && employee.joinDate.getUTCFullYear() < now.getUTCFullYear())
            .map((employee) => ({
              id: employee.id,
              name: `${employee.firstName} ${employee.lastName}`.trim(),
              joinDate: employee.joinDate,
              years: now.getUTCFullYear() - employee.joinDate.getUTCFullYear(),
            }))
        : [];
      return {
        date: todayKey,
        employees: {
          total: employeeStatusGroups.reduce((sum, group) => sum + group._count._all, 0),
          byStatus: employeeStatusGroups.map((group) => ({ status: group.status, count: group._count._all })),
          byDepartment: employeesByDepartment,
          activeHeadcount: activeEmployeeCount,
          newHiresThisMonth: newHires,
          probationConfirmationsDue: probationDue,
        },
        interns: {
          total: internStatusGroups.reduce((sum, group) => sum + group._count._all, 0),
          byStatus: internStatusGroups.map((group) => ({ status: group.status, count: group._count._all })),
          byProgram: internsByProgram,
          activeCount: activeInternCount,
        },
        attendanceToday: {
          byStatus: attendanceToday,
          present: (attendanceToday.present ?? 0) + (attendanceToday.late ?? 0) + (attendanceToday.early_departure ?? 0) + (attendanceToday.half_day ?? 0),
          onLeave: attendanceToday.on_leave ?? 0,
          absent: attendanceToday.absent ?? 0,
          late: attendanceToday.late ?? 0,
        },
        pendingLeaveRequests: pendingLeave,
        pendingCorrections,
        upcomingInterviews,
        pendingReviews,
        certificatesIssued,
        upcomingHolidays,
        birthdays,
        anniversaries,
      };
    });
  }
}
