import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type {
  CertificateType,
  DatabaseClient,
  InternStatus,
  Prisma,
  TenantTransaction,
  TrainingStatus,
} from '@scaleos/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  auditResource,
  canManageInterns,
  dispatchWorkflowEvents,
  emitOutboxEvent,
  ensureHrSettings,
  nextHrCode,
  pagination,
  asText,
  parseDateOnly,
  parseOptionalDate,
  requireIntern,
  scopedInternWhere,
  withHrTenant,
} from './hr-shared';
import {
  allowedInternTransitions,
  canTransitionIntern,
  computeWeightedScore,
  evaluateCertificateEligibility,
  type EvaluationCriterionInput,
} from './hr-logic';

export interface InternInput {
  userId?: string | null;
  programId?: string | null;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  college?: string | null;
  course?: string | null;
  specialization?: string | null;
  internshipRole?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  mentorId?: string | null;
  managerId?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  status?: InternStatus;
  profilePhotoUrl?: string | null;
}

function parseCriteria(raw: unknown): EvaluationCriterionInput[] {
  if (!Array.isArray(raw)) return [];
  const criteria: EvaluationCriterionInput[] = [];
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const record = item as Record<string, unknown>;
    const id = asText(record.id ?? record.key ?? record.name ?? `criterion_${index + 1}`);
    const weight = Number(record.weight);
    const maxScore = Number(record.maxScore);
    criteria.push({
      id,
      weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
      maxScore: Number.isFinite(maxScore) && maxScore > 0 ? maxScore : 5,
    });
  });
  return criteria;
}

@Injectable()
export class InternsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async listPrograms(auth: AuthContext) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.internshipProgram.findMany({
        where: { organizationId, archivedAt: null },
        orderBy: { startDate: 'desc' },
        include: { _count: { select: { interns: true, modules: true } } },
      }),
    );
  }

  async createProgram(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const program = await tx.internshipProgram.create({
        data: {
          organizationId,
          name: asText(body.name),
          batchCode: asText(body.batchCode),
          departmentId: (body.departmentId as string | null | undefined) ?? null,
          description: (body.description as string | null | undefined) ?? null,
          roles: (body.roles ?? []),
          openings: Number(body.openings ?? 1),
          startDate: parseDateOnly(asText(body.startDate)),
          endDate: parseDateOnly(asText(body.endDate)),
          durationWeeks: body.durationWeeks === undefined || body.durationWeeks === null ? null : Number(body.durationWeeks),
          trainingSchedule: (body.trainingSchedule ?? []),
          evaluationCriteria: (body.evaluationCriteria ?? []),
          completionRequirements: (body.completionRequirements ?? {}),
          certificateEligibility: (body.certificateEligibility ?? {}),
          status: asText(body.status ?? 'draft'),
          createdBy: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.internship_program.created',
        resourceType: 'internship_program',
        resourceId: program.id,
        afterState: program,
      });
      return program;
    });
  }

  async updateProgram(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.internshipProgram.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Internship programme not found');
      const data: Prisma.InternshipProgramUpdateInput = {};
      if (body.name !== undefined) data.name = asText(body.name);
      if (body.batchCode !== undefined) data.batchCode = asText(body.batchCode);
      if (body.departmentId !== undefined) data.departmentId = (body.departmentId) ?? null;
      if (body.description !== undefined) data.description = (body.description) ?? null;
      if (body.roles !== undefined) data.roles = body.roles as Prisma.InputJsonValue;
      if (body.openings !== undefined) data.openings = Number(body.openings);
      if (body.startDate !== undefined) data.startDate = parseDateOnly(asText(body.startDate));
      if (body.endDate !== undefined) data.endDate = parseDateOnly(asText(body.endDate));
      if (body.durationWeeks !== undefined) data.durationWeeks = body.durationWeeks === null ? null : Number(body.durationWeeks);
      if (body.trainingSchedule !== undefined) data.trainingSchedule = body.trainingSchedule as Prisma.InputJsonValue;
      if (body.evaluationCriteria !== undefined) data.evaluationCriteria = body.evaluationCriteria as Prisma.InputJsonValue;
      if (body.completionRequirements !== undefined) data.completionRequirements = body.completionRequirements as Prisma.InputJsonValue;
      if (body.certificateEligibility !== undefined) data.certificateEligibility = body.certificateEligibility as Prisma.InputJsonValue;
      if (body.status !== undefined) data.status = asText(body.status);
      if (body.archived === true) data.archivedAt = new Date();
      const updated = await tx.internshipProgram.update({ where: { id }, data });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.internship_program.updated',
        resourceType: 'internship_program',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async listInterns(auth: AuthContext, query: { search?: string; status?: InternStatus; programId?: string; page: number; pageSize: number }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.InternWhereInput = {
        ...scopedInternWhere(auth, organizationId),
        archivedAt: null,
        ...(query.status ? { status: query.status } : {}),
        ...(query.programId ? { programId: query.programId } : {}),
        ...(query.search
          ? {
              OR: [
                { firstName: { contains: query.search, mode: 'insensitive' } },
                { lastName: { contains: query.search, mode: 'insensitive' } },
                { email: { contains: query.search, mode: 'insensitive' } },
                { internCode: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      };
      const [items, total] = await Promise.all([
        tx.intern.findMany({
          where,
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
          include: { program: { select: { id: true, name: true, batchCode: true } } },
          ...pagination(query),
        }),
        tx.intern.count({ where }),
      ]);
      return { items, total, page: query.page, pageSize: query.pageSize };
    });
  }

  async getIntern(auth: AuthContext, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const intern = await requireIntern(tx, organizationId, id, auth);
      const [program, progress, reports, evaluations, certificates] = await Promise.all([
        intern.programId ? tx.internshipProgram.findFirst({ where: { id: intern.programId, organizationId } }) : Promise.resolve(null),
        tx.trainingProgress.findMany({ where: { organizationId, internId: id }, include: { module: true } }),
        tx.internWeeklyReport.findMany({ where: { organizationId, internId: id }, orderBy: { weekStart: 'desc' } }),
        tx.internEvaluation.findMany({ where: { organizationId, internId: id }, orderBy: { createdAt: 'desc' } }),
        tx.certificate.findMany({ where: { organizationId, internId: id }, orderBy: { issuedAt: 'desc' } }),
      ]);
      return { ...intern, program, progress, reports, evaluations, certificates };
    });
  }

  async createIntern(auth: AuthContext, meta: RequestMeta | undefined, body: InternInput) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      if (body.programId) {
        const program = await tx.internshipProgram.findFirst({ where: { id: body.programId, organizationId }, select: { id: true } });
        if (!program) throw new NotFoundError('Internship programme not found');
      }
      if (body.email) {
        const duplicate = await tx.intern.findFirst({ where: { organizationId, email: body.email, archivedAt: null }, select: { id: true } });
        if (duplicate) throw new ConflictError('An intern with this email already exists');
      }
      const internCode = await nextHrCode(tx, organizationId, 'intern');
      const created = await tx.intern.create({
        data: {
          organizationId,
          internCode,
          userId: body.userId ?? null,
          programId: body.programId ?? null,
          firstName: body.firstName,
          lastName: body.lastName,
          email: body.email ?? null,
          phone: body.phone ?? null,
          college: body.college ?? null,
          course: body.course ?? null,
          specialization: body.specialization ?? null,
          internshipRole: body.internshipRole ?? null,
          departmentId: body.departmentId ?? null,
          teamId: body.teamId ?? null,
          mentorId: body.mentorId ?? null,
          managerId: body.managerId ?? null,
          startDate: parseOptionalDate(body.startDate),
          endDate: parseOptionalDate(body.endDate),
          status: body.status ?? 'applied',
          profilePhotoUrl: body.profilePhotoUrl ?? null,
          createdBy: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.intern.created',
        resourceType: 'intern',
        resourceId: created.id,
        afterState: created,
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'hr.intern.created',
        aggregateType: 'intern',
        aggregateId: created.id,
        payload: { internId: created.id, internCode },
      });
      return created;
    });
  }

  async updateIntern(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Partial<InternInput>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await requireIntern(tx, organizationId, id, auth);
      if (!canManageInterns(auth)) throw new ForbiddenError('You cannot edit intern records');
      const data: Prisma.InternUncheckedUpdateInput = {};
      if (body.userId !== undefined) data.userId = body.userId;
      if (body.programId !== undefined) data.programId = body.programId;
      if (body.firstName !== undefined) data.firstName = body.firstName;
      if (body.lastName !== undefined) data.lastName = body.lastName;
      if (body.email !== undefined) data.email = body.email;
      if (body.phone !== undefined) data.phone = body.phone;
      if (body.college !== undefined) data.college = body.college;
      if (body.course !== undefined) data.course = body.course;
      if (body.specialization !== undefined) data.specialization = body.specialization;
      if (body.internshipRole !== undefined) data.internshipRole = body.internshipRole;
      if (body.departmentId !== undefined) data.departmentId = body.departmentId;
      if (body.teamId !== undefined) data.teamId = body.teamId;
      if (body.mentorId !== undefined) data.mentorId = body.mentorId;
      if (body.managerId !== undefined) data.managerId = body.managerId;
      if (body.startDate !== undefined) data.startDate = parseOptionalDate(body.startDate);
      if (body.endDate !== undefined) data.endDate = parseOptionalDate(body.endDate);
      if (body.profilePhotoUrl !== undefined) data.profilePhotoUrl = body.profilePhotoUrl;
      if (body.status !== undefined && body.status !== existing.status && !canTransitionIntern(existing.status, body.status)) {
        throw new ConflictError(`Cannot move intern from ${existing.status} to ${body.status}`);
      }
      if (body.status !== undefined) data.status = body.status;
      const updated = await tx.intern.update({ where: { id }, data });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.intern.updated',
        resourceType: 'intern',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async transitionIntern(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    body: { status: InternStatus; terminationReason?: string | null; completionDate?: string | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await requireIntern(tx, organizationId, id, auth);
      const to = body.status;
      if (existing.status === body.status) return existing;
      if (!canTransitionIntern(existing.status, to)) {
        throw new ConflictError(
          `Cannot move intern from ${existing.status} to ${to}. Allowed: ${allowedInternTransitions(existing.status).join(', ') || 'none'}`,
        );
      }
      if (to === 'terminated' && !body.terminationReason?.trim()) {
        throw new ValidationError('A termination reason is required');
      }
      const updated = await tx.intern.update({
        where: { id },
        data: {
          status: body.status,
          ...(to === 'completed' ? { completionDate: parseOptionalDate(body.completionDate) ?? new Date() } : {}),
          ...(to === 'terminated' ? { terminationReason: body.terminationReason?.trim() ?? null, endDate: existing.endDate ?? new Date() } : {}),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.intern.status_changed',
        resourceType: 'intern',
        resourceId: id,
        beforeState: { status: existing.status },
        afterState: { status: updated.status },
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'hr.intern.status_changed',
        aggregateType: 'intern',
        aggregateId: id,
        payload: { internId: id, from: existing.status, to: updated.status },
      });
      return updated;
    });
  }

  async listModules(auth: AuthContext, query: { programId?: string }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.trainingModule.findMany({
        where: {
          organizationId,
          ...(query.programId ? { OR: [{ programId: query.programId }, { programId: null }] } : {}),
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
    );
  }

  async createModule(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: { programId?: string | null; title: string; description?: string | null; resourceUrl?: string | null; sortOrder?: number; isRequired?: boolean },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const module = await tx.trainingModule.create({
        data: {
          organizationId,
          programId: body.programId ?? null,
          title: body.title,
          description: body.description ?? null,
          resourceUrl: body.resourceUrl ?? null,
          sortOrder: body.sortOrder ?? 0,
          isRequired: body.isRequired ?? true,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.training_module.created',
        resourceType: 'training_module',
        resourceId: module.id,
      });
      return module;
    });
  }

  async updateModule(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.trainingModule.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Training module not found');
      const updated = await tx.trainingModule.update({
        where: { id },
        data: {
          title: body.title === undefined ? undefined : asText(body.title),
          description: body.description === undefined ? undefined : ((body.description as string | null) ?? null),
          resourceUrl: body.resourceUrl === undefined ? undefined : ((body.resourceUrl as string | null) ?? null),
          sortOrder: body.sortOrder === undefined ? undefined : Number(body.sortOrder),
          isRequired: body.isRequired === undefined ? undefined : Boolean(body.isRequired),
          programId: body.programId === undefined ? undefined : ((body.programId as string | null) ?? null),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.training_module.updated',
        resourceType: 'training_module',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async upsertTrainingProgress(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    internId: string,
    body: { moduleId: string; status: TrainingStatus; feedback?: string | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const intern = await requireIntern(tx, organizationId, internId, auth);
      const module = await tx.trainingModule.findFirst({ where: { id: body.moduleId, organizationId } });
      if (!module) throw new NotFoundError('Training module not found');
      const now = new Date();
      const existing = await tx.trainingProgress.findFirst({ where: { organizationId, internId, moduleId: body.moduleId } });
      const data = {
        status: body.status,
        feedback: body.feedback === undefined ? existing?.feedback ?? null : body.feedback,
        ...(body.status !== 'not_started' && !existing?.startedAt ? { startedAt: now } : {}),
        ...(body.status === 'completed' ? { completedAt: existing?.completedAt ?? now } : {}),
        ...(body.status !== 'completed' ? { completedAt: null } : {}),
      };
      const progress = existing
        ? await tx.trainingProgress.update({ where: { id: existing.id }, data })
        : await tx.trainingProgress.create({ data: { organizationId, internId, moduleId: body.moduleId, ...data } });
      if (body.status === 'completed' && existing?.status !== 'completed') {
        await dispatchWorkflowEvents(tx, organizationId, [
          { eventType: 'intern.progress_submitted', aggregateType: 'intern', aggregateId: internId, payload: { internId, moduleId: body.moduleId } },
        ]);
        await emitOutboxEvent(tx, {
          organizationId,
          eventType: 'hr.training.completed',
          aggregateType: 'training_progress',
          aggregateId: progress.id,
          payload: { internId, moduleId: body.moduleId, internName: `${intern.firstName} ${intern.lastName}` },
        });
      }
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.training_progress.updated',
        resourceType: 'training_progress',
        resourceId: progress.id,
        afterState: progress,
      });
      return progress;
    });
  }

  async upsertWeeklyReport(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    internId: string,
    body: { weekStart: string; weekEnd: string; summary: string; blockers?: string | null; hoursWorked?: number | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      await requireIntern(tx, organizationId, internId, auth);
      const weekStart = parseDateOnly(body.weekStart);
      const weekEnd = parseDateOnly(body.weekEnd);
      if (weekEnd.getTime() < weekStart.getTime()) throw new ValidationError('Week end must be on or after week start');
      const existing = await tx.internWeeklyReport.findFirst({ where: { organizationId, internId, weekStart } });
      const report = existing
        ? await tx.internWeeklyReport.update({
            where: { id: existing.id },
            data: {
              weekEnd,
              summary: body.summary,
              blockers: body.blockers === undefined ? existing.blockers : body.blockers,
              hoursWorked: body.hoursWorked === undefined ? existing.hoursWorked : body.hoursWorked,
              status: 'submitted',
            },
          })
        : await tx.internWeeklyReport.create({
            data: {
              organizationId,
              internId,
              weekStart,
              weekEnd,
              summary: body.summary,
              blockers: body.blockers ?? null,
              hoursWorked: body.hoursWorked ?? null,
              status: 'submitted',
            },
          });
      await dispatchWorkflowEvents(tx, organizationId, [
        { eventType: 'intern.progress_submitted', aggregateType: 'intern', aggregateId: internId, payload: { internId, reportId: report.id } },
      ]);
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.weekly_report.submitted',
        resourceType: 'intern_weekly_report',
        resourceId: report.id,
      });
      return report;
    });
  }

  async reviewWeeklyReport(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    reportId: string,
    body: { mentorFeedback: string },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const report = await tx.internWeeklyReport.findFirst({ where: { id: reportId, organizationId } });
      if (!report) throw new NotFoundError('Weekly report not found');
      const updated = await tx.internWeeklyReport.update({
        where: { id: reportId },
        data: { mentorFeedback: body.mentorFeedback, reviewedBy: auth.user.id, reviewedAt: new Date(), status: 'reviewed' },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.weekly_report.reviewed',
        resourceType: 'intern_weekly_report',
        resourceId: reportId,
        afterState: updated,
      });
      return updated;
    });
  }

  async createEvaluation(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    internId: string,
    body: {
      evaluationType: 'mentor' | 'final';
      scores: Record<string, number>;
      strengths?: string | null;
      improvements?: string | null;
      comments?: string | null;
    },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const intern = await requireIntern(tx, organizationId, internId, auth);
      const program = intern.programId
        ? await tx.internshipProgram.findFirst({ where: { id: intern.programId, organizationId } })
        : null;
      const criteria = parseCriteria(program?.evaluationCriteria);
      let overallScore: number;
      if (criteria.length > 0) {
        overallScore = computeWeightedScore(body.scores, criteria).overall;
      } else {
        const values = Object.values(body.scores).filter((value) => Number.isFinite(value));
        overallScore = values.length > 0 ? Math.round((values.reduce((sum, value) => sum + Math.min(Math.max(value, 0), 5), 0) / values.length) * 100) / 100 : 0;
      }
      const evaluation = await tx.internEvaluation.create({
        data: {
          organizationId,
          internId,
          evaluationType: body.evaluationType,
          scores: body.scores,
          overallScore,
          strengths: body.strengths ?? null,
          improvements: body.improvements ?? null,
          comments: body.comments ?? null,
          status: 'submitted',
          evaluatorId: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.intern_evaluation.created',
        resourceType: 'intern_evaluation',
        resourceId: evaluation.id,
        afterState: evaluation,
      });
      return evaluation;
    });
  }

  async certificateEligibility(auth: AuthContext, internId: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      await requireIntern(tx, organizationId, internId, auth);
      return this.evaluateEligibility(tx, organizationId, internId);
    });
  }

  private async evaluateEligibility(tx: TenantTransaction, organizationId: string, internId: string) {
    const intern = await tx.intern.findFirst({ where: { id: internId, organizationId } });
    if (!intern) throw new NotFoundError('Intern not found');
    const settings = await ensureHrSettings(tx, organizationId);
    const program = intern.programId
      ? await tx.internshipProgram.findFirst({ where: { id: intern.programId, organizationId } })
      : null;
    const rules = (program?.certificateEligibility ?? {}) as Record<string, unknown>;
    const modules = await tx.trainingModule.findMany({
      where: { organizationId, isRequired: true, AND: [{ OR: [{ programId: intern.programId ?? undefined }, { programId: null }] }] },
      select: { id: true },
    });
    const completedModules = await tx.trainingProgress.count({
      where: { organizationId, internId, status: 'completed', moduleId: { in: modules.map((module) => module.id) } },
    });
    const finalEvaluation = await tx.internEvaluation.findFirst({
      where: { organizationId, internId, evaluationType: 'final', status: 'submitted' },
      orderBy: { createdAt: 'desc' },
    });
    const minimumFinalScore = Number(rules.minimumFinalScore ?? rules.minScore ?? 0);
    const now = new Date();
    const result = evaluateCertificateEligibility({
      internStatus: intern.status,
      trainingModulesTotal: modules.length,
      trainingModulesCompleted: completedModules,
      hasFinalEvaluation: Boolean(finalEvaluation),
      finalScore: finalEvaluation?.overallScore === null || finalEvaluation?.overallScore === undefined ? null : Number(finalEvaluation.overallScore),
      minimumFinalScore: Number.isFinite(minimumFinalScore) ? minimumFinalScore : 0,
      requireFinalEvaluation: rules.requireFinalEvaluation === undefined ? settings.requireFinalEvaluationForCertificate : Boolean(rules.requireFinalEvaluation),
      requireTrainingCompletion:
        rules.requireTrainingCompletion === undefined ? settings.requireTrainingCompletionForCertificate : Boolean(rules.requireTrainingCompletion),
      endDatePassed: !intern.endDate || intern.endDate.getTime() <= now.getTime(),
      requireEndDatePassed: Boolean(rules.requireEndDatePassed ?? false),
    });
    return { ...result, internStatus: intern.status };
  }

  async listCertificateTemplates(auth: AuthContext) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.certificateTemplate.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' } }),
    );
  }

  async createCertificateTemplate(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: { name: string; type: CertificateType; bodyTemplate: string; signatoryName?: string | null; signatoryTitle?: string | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const template = await tx.certificateTemplate.create({
        data: {
          organizationId,
          name: body.name,
          type: body.type,
          bodyTemplate: body.bodyTemplate,
          signatoryName: body.signatoryName ?? null,
          signatoryTitle: body.signatoryTitle ?? null,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.certificate_template.created',
        resourceType: 'certificate_template',
        resourceId: template.id,
      });
      return template;
    });
  }

  async listCertificates(auth: AuthContext, query: { internId?: string; status?: 'issued' | 'revoked' }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.CertificateWhereInput = { organizationId };
      if (query.internId) where.internId = query.internId;
      if (query.status) where.status = query.status;
      if (!canManageInterns(auth)) {
        const intern = await tx.intern.findFirst({ where: { organizationId, userId: auth.user.id }, select: { id: true } });
        where.internId = intern?.id ?? '__none__';
      }
      return tx.certificate.findMany({ where, orderBy: { issuedAt: 'desc' }, take: 200 });
    });
  }

  async issueCertificate(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: { internId: string; certificateType?: CertificateType; templateId?: string | null; documentFileId?: string | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const eligibility = await this.evaluateEligibility(tx, organizationId, body.internId);
      if (!eligibility.eligible) {
        throw new ConflictError(`Intern is not eligible for a certificate: ${eligibility.reasons.join('; ')}`);
      }
      const intern = await tx.intern.findFirst({ where: { id: body.internId, organizationId } });
      if (!intern) throw new NotFoundError('Intern not found');
      const program = intern.programId
        ? await tx.internshipProgram.findFirst({ where: { id: intern.programId, organizationId } })
        : null;
      const organization = await tx.organization.findFirst({ where: { id: organizationId }, select: { name: true } });
      const certificateType: CertificateType = body.certificateType ?? (program?.certificateEligibility as Record<string, unknown> | null)?.certificateType as CertificateType ?? 'completion_certificate';
      const certificateNumber = await nextHrCode(tx, organizationId, 'certificate');
      const verificationCode = randomBytes(16).toString('hex');
      const issuedAt = new Date();
      const snapshot = {
        organizationName: organization?.name ?? null,
        internName: `${intern.firstName} ${intern.lastName}`.trim(),
        internCode: intern.internCode,
        programme: program?.name ?? null,
        batchCode: program?.batchCode ?? null,
        role: intern.internshipRole,
        startDate: intern.startDate ? intern.startDate.toISOString().slice(0, 10) : null,
        endDate: intern.endDate ? intern.endDate.toISOString().slice(0, 10) : null,
        completionDate: intern.completionDate ? intern.completionDate.toISOString().slice(0, 10) : null,
        certificateType,
        certificateNumber,
        issuedAt: issuedAt.toISOString(),
      };
      const certificate = await tx.certificate.create({
        data: {
          organizationId,
          internId: intern.id,
          templateId: body.templateId ?? null,
          certificateType,
          certificateNumber,
          verificationCode,
          snapshot: snapshot,
          documentFileId: body.documentFileId ?? null,
          issuedBy: auth.user.id,
          issuedAt,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.certificate.issued',
        resourceType: 'certificate',
        resourceId: certificate.id,
        afterState: { certificateNumber, internId: intern.id },
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'hr.certificate.issued',
        aggregateType: 'certificate',
        aggregateId: certificate.id,
        payload: { certificateId: certificate.id, certificateNumber, internId: intern.id },
      });
      return certificate;
    });
  }

  async revokeCertificate(auth: AuthContext, meta: RequestMeta | undefined, id: string, reason: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.certificate.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Certificate not found');
      if (existing.status === 'revoked') throw new ConflictError('Certificate is already revoked');
      const updated = await tx.certificate.update({
        where: { id },
        data: { status: 'revoked', revokedBy: auth.user.id, revokedAt: new Date(), revocationReason: reason },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.certificate.revoked',
        resourceType: 'certificate',
        resourceId: id,
        beforeState: { status: existing.status },
        afterState: { status: updated.status, reason },
      });
      return updated;
    });
  }

  async verifyCertificate(verificationCode: string) {
    const certificate = await this.db.certificate.findFirst({
      where: { verificationCode },
      select: { status: true, certificateNumber: true, certificateType: true, issuedAt: true, revokedAt: true, snapshot: true },
    });
    if (!certificate) return { valid: false as const };
    return {
      valid: certificate.status === 'issued',
      status: certificate.status,
      certificateNumber: certificate.certificateNumber,
      certificateType: certificate.certificateType,
      issuedAt: certificate.issuedAt,
      revokedAt: certificate.revokedAt,
      snapshot: certificate.snapshot,
    };
  }
}
