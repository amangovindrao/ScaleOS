import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma, withPlatformAccess, withTenant } from '@scaleos/database';
import type {
  DatabaseClient,
  EmploymentType,
  InterviewStatus,
  OfferStatus,
  RecruitmentStage,
  WorkMode,
} from '@scaleos/database';
import { ConflictError, NotFoundError, ValidationError } from '@scaleos/shared';
import { FEATURES } from '@scaleos/types';
import { AuditService } from '../audit/audit.service';
import { FeatureService } from '../features/feature.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';
import {
  asText,
  auditResource,
  emitOutboxEvent,
  nextHrCode,
  pagination,
  parseOptionalDate,
  withHrTenant,
} from './hr-shared';
import { allowedCandidateTransitions, canTransitionCandidate } from './hr-logic';

function hashKey(rawKey: string): string {
  return createHash('sha256').update(rawKey).digest('hex');
}

@Injectable()
export class RecruitmentService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
    private readonly audit: AuditService,
    private readonly features: FeatureService,
  ) {}

  async listOpenings(auth: AuthContext, query: { status?: string; search?: string }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.jobOpening.findMany({
        where: {
          organizationId,
          ...(query.status ? { status: query.status } : {}),
          ...(query.search ? { title: { contains: query.search, mode: 'insensitive' } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        include: { _count: { select: { candidates: true } } },
      }),
    );
  }

  async createOpening(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const opening = await tx.jobOpening.create({
        data: {
          organizationId,
          title: asText(body.title),
          description: (body.description as string | null | undefined) ?? null,
          departmentId: (body.departmentId as string | null | undefined) ?? null,
          hiringManagerId: (body.hiringManagerId as string | null | undefined) ?? null,
          employmentType: (body.employmentType as EmploymentType | undefined) ?? 'full_time',
          workMode: (body.workMode as WorkMode | undefined) ?? 'office',
          location: (body.location as string | null | undefined) ?? null,
          requiredSkills: (body.requiredSkills as string[] | undefined) ?? [],
          openingsCount: Number(body.openingsCount ?? 1),
          salaryRange: body.salaryRange === undefined || body.salaryRange === null ? undefined : (body.salaryRange as Prisma.InputJsonValue),
          status: asText(body.status ?? 'draft'),
          applicationDeadline: parseOptionalDate(body.applicationDeadline as string | null | undefined),
          formConfig: (body.formConfig ?? {}),
          createdBy: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.job_opening.created',
        resourceType: 'job_opening',
        resourceId: opening.id,
        afterState: opening,
      });
      return opening;
    });
  }

  async updateOpening(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.jobOpening.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Job opening not found');
      const data: Prisma.JobOpeningUpdateInput = {};
      if (body.title !== undefined) data.title = asText(body.title);
      if (body.description !== undefined) data.description = (body.description) ?? null;
      if (body.departmentId !== undefined) data.departmentId = (body.departmentId) ?? null;
      if (body.hiringManagerId !== undefined) data.hiringManagerId = (body.hiringManagerId) ?? null;
      if (body.employmentType !== undefined) data.employmentType = body.employmentType as EmploymentType;
      if (body.workMode !== undefined) data.workMode = body.workMode as WorkMode;
      if (body.location !== undefined) data.location = (body.location) ?? null;
      if (body.requiredSkills !== undefined) data.requiredSkills = body.requiredSkills as string[];
      if (body.openingsCount !== undefined) data.openingsCount = Number(body.openingsCount);
      if (body.salaryRange !== undefined) data.salaryRange = body.salaryRange === null ? Prisma.JsonNull : (body.salaryRange);
      if (body.status !== undefined) data.status = asText(body.status);
      if (body.applicationDeadline !== undefined) data.applicationDeadline = parseOptionalDate(body.applicationDeadline as string | null);
      if (body.formConfig !== undefined) data.formConfig = body.formConfig as Prisma.InputJsonValue;
      const updated = await tx.jobOpening.update({ where: { id }, data });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.job_opening.updated',
        resourceType: 'job_opening',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async listCandidates(
    auth: AuthContext,
    query: { jobOpeningId?: string; stage?: RecruitmentStage; search?: string; page: number; pageSize: number },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.CandidateWhereInput = {
        organizationId,
        ...(query.jobOpeningId ? { jobOpeningId: query.jobOpeningId } : {}),
        ...(query.stage ? { stage: query.stage } : {}),
        ...(query.search
          ? {
              OR: [
                { firstName: { contains: query.search, mode: 'insensitive' } },
                { lastName: { contains: query.search, mode: 'insensitive' } },
                { email: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      };
      const [items, total] = await Promise.all([
        tx.candidate.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: { jobOpening: { select: { id: true, title: true } } },
          ...pagination(query),
        }),
        tx.candidate.count({ where }),
      ]);
      return { items, total, page: query.page, pageSize: query.pageSize };
    });
  }

  async getCandidate(auth: AuthContext, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const candidate = await tx.candidate.findFirst({
        where: { id, organizationId },
        include: {
          jobOpening: true,
          stageHistory: { orderBy: { createdAt: 'desc' } },
          interviews: { orderBy: { scheduledAt: 'desc' } },
          offers: { orderBy: { createdAt: 'desc' } },
        },
      });
      if (!candidate) throw new NotFoundError('Candidate not found');
      return { ...candidate, allowedTransitions: allowedCandidateTransitions(candidate.stage) };
    });
  }

  async createCandidate(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const jobOpeningId = asText(body.jobOpeningId);
      const opening = await tx.jobOpening.findFirst({ where: { id: jobOpeningId, organizationId }, select: { id: true } });
      if (!opening) throw new NotFoundError('Job opening not found');
      const candidate = await tx.candidate.create({
        data: {
          organizationId,
          jobOpeningId,
          firstName: asText(body.firstName),
          lastName: asText(body.lastName),
          email: asText(body.email),
          phone: (body.phone as string | null | undefined) ?? null,
          location: (body.location as string | null | undefined) ?? null,
          resumeFileId: (body.resumeFileId as string | null | undefined) ?? null,
          source: asText(body.source ?? 'manual'),
          currentCompany: (body.currentCompany as string | null | undefined) ?? null,
          experienceYears: body.experienceYears === undefined || body.experienceYears === null ? null : Number(body.experienceYears),
          skills: (body.skills as string[] | undefined) ?? [],
          notes: (body.notes as string | null | undefined) ?? null,
          stage: 'application_received',
          consentGivenAt: body.consentGivenAt ? new Date(asText(body.consentGivenAt)) : null,
          createdBy: auth.user.id,
        },
      });
      await tx.candidateStageHistory.create({
        data: {
          organizationId,
          candidateId: candidate.id,
          fromStage: null,
          toStage: 'application_received',
          notes: 'Candidate created',
          actorUserId: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.candidate.created',
        resourceType: 'candidate',
        resourceId: candidate.id,
        afterState: candidate,
      });
      return candidate;
    });
  }

  async updateCandidate(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.candidate.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Candidate not found');
      const rating = body.rating === undefined || body.rating === null ? undefined : Number(body.rating);
      if (rating !== undefined && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
        throw new ValidationError('Rating must be an integer between 1 and 5');
      }
      const updated = await tx.candidate.update({
        where: { id },
        data: {
          firstName: body.firstName === undefined ? undefined : asText(body.firstName),
          lastName: body.lastName === undefined ? undefined : asText(body.lastName),
          email: body.email === undefined ? undefined : asText(body.email),
          phone: body.phone === undefined ? undefined : ((body.phone as string | null) ?? null),
          location: body.location === undefined ? undefined : ((body.location as string | null) ?? null),
          resumeFileId: body.resumeFileId === undefined ? undefined : ((body.resumeFileId as string | null) ?? null),
          currentCompany: body.currentCompany === undefined ? undefined : ((body.currentCompany as string | null) ?? null),
          experienceYears: body.experienceYears === undefined ? undefined : (body.experienceYears === null ? null : Number(body.experienceYears)),
          skills: body.skills === undefined ? undefined : (body.skills as string[]),
          notes: body.notes === undefined ? undefined : ((body.notes as string | null) ?? null),
          rating: rating === undefined ? undefined : rating,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.candidate.updated',
        resourceType: 'candidate',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async transitionStage(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    body: { stage: RecruitmentStage; notes?: string | null; rejectionReason?: string | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.candidate.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Candidate not found');
      if (existing.stage === body.stage) return existing;
      if (!canTransitionCandidate(existing.stage, body.stage)) {
        throw new ConflictError(
          `Cannot move candidate from ${existing.stage} to ${body.stage}. Allowed: ${allowedCandidateTransitions(existing.stage).join(', ') || 'none'}`,
        );
      }
      if (body.stage === 'rejected' && !body.rejectionReason?.trim()) {
        throw new ValidationError('A rejection reason is required');
      }
      let hiredEmployeeId = existing.hiredEmployeeId;
      if (body.stage === 'joined' && !hiredEmployeeId) {
        const opening = await tx.jobOpening.findFirst({ where: { id: existing.jobOpeningId, organizationId } });
        const employeeCode = await nextHrCode(tx, organizationId, 'employee');
        const employee = await tx.employee.create({
          data: {
            organizationId,
            employeeCode,
            firstName: existing.firstName,
            lastName: existing.lastName,
            email: existing.email,
            phone: existing.phone,
            designation: opening?.title ?? null,
            departmentId: opening?.departmentId ?? null,
            managerId: opening?.hiringManagerId ?? null,
            employmentType: opening?.employmentType ?? 'full_time',
            status: 'onboarding',
            joinDate: new Date(),
            workLocation: opening?.location ?? null,
            workMode: opening?.workMode ?? 'office',
            skills: existing.skills,
            createdBy: auth.user.id,
          },
        });
        await tx.employmentHistory.create({
          data: {
            organizationId,
            employeeId: employee.id,
            changeType: 'hired',
            effectiveDate: employee.joinDate,
            newValue: { employeeCode, candidateId: existing.id },
            actorUserId: auth.user.id,
          },
        });
        hiredEmployeeId = employee.id;
      }
      const updated = await tx.candidate.update({
        where: { id },
        data: {
          stage: body.stage,
          rejectionReason: body.stage === 'rejected' ? body.rejectionReason?.trim() ?? null : existing.rejectionReason,
          hiredEmployeeId,
        },
      });
      await tx.candidateStageHistory.create({
        data: {
          organizationId,
          candidateId: id,
          fromStage: existing.stage,
          toStage: body.stage,
          notes: body.notes ?? (body.stage === 'rejected' ? body.rejectionReason ?? null : null),
          actorUserId: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.candidate.stage_changed',
        resourceType: 'candidate',
        resourceId: id,
        beforeState: { stage: existing.stage },
        afterState: { stage: updated.stage, hiredEmployeeId },
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'hr.candidate.stage_changed',
        aggregateType: 'candidate',
        aggregateId: id,
        payload: { candidateId: id, from: existing.stage, to: updated.stage },
      });
      return updated;
    });
  }

  async listInterviewTemplates(auth: AuthContext) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.interviewTemplate.findMany({ where: { organizationId, isActive: true }, orderBy: { name: 'asc' } }),
    );
  }

  async createInterviewTemplate(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const template = await tx.interviewTemplate.create({
        data: {
          organizationId,
          name: asText(body.name),
          roleCategory: (body.roleCategory as string | null | undefined) ?? null,
          criteria: (body.criteria ?? []),
          questions: (body.questions ?? []),
          isActive: body.isActive === undefined ? true : Boolean(body.isActive),
          createdBy: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.interview_template.created',
        resourceType: 'interview_template',
        resourceId: template.id,
      });
      return template;
    });
  }

  async updateInterviewTemplate(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.interviewTemplate.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Interview template not found');
      const updated = await tx.interviewTemplate.update({
        where: { id },
        data: {
          name: body.name === undefined ? undefined : asText(body.name),
          roleCategory: body.roleCategory === undefined ? undefined : ((body.roleCategory as string | null) ?? null),
          criteria: body.criteria === undefined ? undefined : (body.criteria as Prisma.InputJsonValue),
          questions: body.questions === undefined ? undefined : (body.questions as Prisma.InputJsonValue),
          isActive: body.isActive === undefined ? undefined : Boolean(body.isActive),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.interview_template.updated',
        resourceType: 'interview_template',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async listInterviews(auth: AuthContext, query: { candidateId?: string; status?: InterviewStatus; interviewerId?: string }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.interview.findMany({
        where: {
          organizationId,
          ...(query.candidateId ? { candidateId: query.candidateId } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(query.interviewerId ? { interviewerId: query.interviewerId } : {}),
        },
        orderBy: { scheduledAt: 'desc' },
        include: { candidate: { select: { id: true, firstName: true, lastName: true, email: true } } },
        take: 200,
      }),
    );
  }

  async scheduleInterview(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: {
      candidateId: string;
      templateId?: string | null;
      interviewerId: string;
      scheduledAt: string;
      durationMinutes?: number;
      mode?: string;
      meetingLink?: string | null;
    },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const candidate = await tx.candidate.findFirst({ where: { id: body.candidateId, organizationId } });
      if (!candidate) throw new NotFoundError('Candidate not found');
      if (body.templateId) {
        const template = await tx.interviewTemplate.findFirst({ where: { id: body.templateId, organizationId }, select: { id: true } });
        if (!template) throw new NotFoundError('Interview template not found');
      }
      const scheduledAt = new Date(body.scheduledAt);
      if (Number.isNaN(scheduledAt.getTime())) throw new ValidationError('Invalid scheduled date');
      const interview = await tx.interview.create({
        data: {
          organizationId,
          candidateId: body.candidateId,
          templateId: body.templateId ?? null,
          interviewerId: body.interviewerId,
          scheduledAt,
          durationMinutes: body.durationMinutes ?? 45,
          mode: body.mode ?? 'video',
          meetingLink: body.meetingLink ?? null,
          status: 'scheduled',
        },
      });
      if (candidate.stage !== 'interview_scheduled' && canTransitionCandidate(candidate.stage, 'interview_scheduled')) {
        await tx.candidate.update({ where: { id: candidate.id }, data: { stage: 'interview_scheduled' } });
        await tx.candidateStageHistory.create({
          data: {
            organizationId,
            candidateId: candidate.id,
            fromStage: candidate.stage,
            toStage: 'interview_scheduled',
            notes: `Interview scheduled for ${scheduledAt.toISOString()}`,
            actorUserId: auth.user.id,
          },
        });
      }
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.interview.scheduled',
        resourceType: 'interview',
        resourceId: interview.id,
        afterState: interview,
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'hr.interview.scheduled',
        aggregateType: 'interview',
        aggregateId: interview.id,
        payload: { interviewId: interview.id, candidateId: candidate.id, interviewerId: body.interviewerId, scheduledAt: scheduledAt.toISOString() },
      });
      return interview;
    });
  }

  async completeInterview(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    body: { status: InterviewStatus; feedback?: unknown; score?: number | null; recommendation?: string | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.interview.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Interview not found');
      if (existing.status !== 'scheduled') throw new ConflictError('Interview has already been completed');
      const updated = await tx.interview.update({
        where: { id },
        data: {
          status: body.status,
          feedback: body.feedback === undefined || body.feedback === null ? Prisma.JsonNull : (body.feedback as Prisma.InputJsonValue),
          score: body.score === undefined ? existing.score : body.score,
          recommendation: body.recommendation === undefined ? existing.recommendation : body.recommendation,
        },
      });
      if (body.status === 'completed' && existing.candidateId) {
        const candidate = await tx.candidate.findFirst({ where: { id: existing.candidateId, organizationId } });
        if (candidate && candidate.stage === 'interview_scheduled') {
          await tx.candidate.update({ where: { id: candidate.id }, data: { stage: 'interviewed' } });
          await tx.candidateStageHistory.create({
            data: {
              organizationId,
              candidateId: candidate.id,
              fromStage: candidate.stage,
              toStage: 'interviewed',
              notes: 'Interview completed',
              actorUserId: auth.user.id,
            },
          });
        }
      }
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.interview.completed',
        resourceType: 'interview',
        resourceId: id,
        beforeState: { status: existing.status },
        afterState: { status: updated.status },
      });
      return updated;
    });
  }

  async listOffers(auth: AuthContext, query: { candidateId?: string; status?: OfferStatus }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.offer.findMany({
        where: {
          organizationId,
          ...(query.candidateId ? { candidateId: query.candidateId } : {}),
          ...(query.status ? { status: query.status } : {}),
        },
        orderBy: { createdAt: 'desc' },
        include: { candidate: { select: { id: true, firstName: true, lastName: true, email: true, stage: true } } },
        take: 200,
      }),
    );
  }

  async createOffer(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const candidateId = asText(body.candidateId);
      const candidate = await tx.candidate.findFirst({ where: { id: candidateId, organizationId } });
      if (!candidate) throw new NotFoundError('Candidate not found');
      const offer = await tx.offer.create({
        data: {
          organizationId,
          candidateId,
          position: asText(body.position),
          employmentType: (body.employmentType as EmploymentType | undefined) ?? 'full_time',
          compensation: (body.compensation ?? {}),
          startDate: parseOptionalDate(body.startDate as string | null | undefined),
          status: 'draft',
          documentFileId: (body.documentFileId as string | null | undefined) ?? null,
          notes: (body.notes as string | null | undefined) ?? null,
          createdBy: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.offer.created',
        resourceType: 'offer',
        resourceId: offer.id,
        afterState: offer,
      });
      return offer;
    });
  }

  async updateOffer(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.offer.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Offer not found');
      const targetStatus = body.status as OfferStatus | undefined;
      const allowedFromDraft: OfferStatus[] = ['draft', 'sent', 'withdrawn'];
      if (targetStatus && targetStatus !== existing.status) {
        const transitions: Record<OfferStatus, OfferStatus[]> = {
          draft: ['sent', 'withdrawn', 'expired'],
          sent: ['accepted', 'declined', 'expired', 'withdrawn'],
          accepted: [],
          declined: ['sent'],
          expired: ['sent'],
          withdrawn: [],
        };
        if (!transitions[existing.status].includes(targetStatus)) {
          throw new ConflictError(`Cannot move offer from ${existing.status} to ${targetStatus}`);
        }
      }
      const now = new Date();
      const updated = await tx.offer.update({
        where: { id },
        data: {
          position: body.position === undefined ? undefined : asText(body.position),
          employmentType: body.employmentType === undefined ? undefined : (body.employmentType as EmploymentType),
          compensation: body.compensation === undefined ? undefined : (body.compensation as Prisma.InputJsonValue),
          startDate: body.startDate === undefined ? undefined : parseOptionalDate(body.startDate as string | null),
          documentFileId: body.documentFileId === undefined ? undefined : ((body.documentFileId as string | null) ?? null),
          notes: body.notes === undefined ? undefined : ((body.notes as string | null) ?? null),
          status: targetStatus ?? undefined,
          ...(targetStatus === 'sent' ? { sentAt: existing.sentAt ?? now } : {}),
          ...(targetStatus === 'accepted' || targetStatus === 'declined' ? { respondedAt: now } : {}),
        },
      });
      if (existing.status === 'draft' && targetStatus && allowedFromDraft.includes(targetStatus) && targetStatus === 'sent') {
        await this.moveCandidateStage(tx, auth, organizationId, existing.candidateId, 'offer_sent', 'Offer sent');
      }
      if (targetStatus === 'accepted' || targetStatus === 'declined') {
        await this.moveCandidateStage(
          tx,
          auth,
          organizationId,
          existing.candidateId,
          targetStatus === 'accepted' ? 'offer_accepted' : 'offer_declined',
          `Offer ${targetStatus}`,
        );
      }
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.offer.updated',
        resourceType: 'offer',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  private async moveCandidateStage(
    tx: Prisma.TransactionClient,
    auth: AuthContext,
    organizationId: string,
    candidateId: string,
    toStage: RecruitmentStage,
    notes: string,
  ) {
    const candidate = await tx.candidate.findFirst({ where: { id: candidateId, organizationId } });
    if (!candidate || candidate.stage === toStage) return;
    if (!canTransitionCandidate(candidate.stage, toStage)) return;
    await tx.candidate.update({ where: { id: candidateId }, data: { stage: toStage } });
    await tx.candidateStageHistory.create({
      data: { organizationId, candidateId, fromStage: candidate.stage, toStage, notes, actorUserId: auth.user.id },
    });
  }

  async listPortalKeys(auth: AuthContext) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.careerPortalKey.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true, keyPrefix: true, isActive: true, lastUsedAt: true, revokedAt: true, createdAt: true },
      }),
    );
  }

  async createPortalKey(auth: AuthContext, meta: RequestMeta | undefined, body: { name: string }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const rawKey = `cpk_${randomBytes(24).toString('hex')}`;
      const keyHash = hashKey(rawKey);
      const keyPrefix = rawKey.slice(0, 12);
      const record = await tx.careerPortalKey.create({
        data: { organizationId, name: body.name, keyPrefix, keyHash, isActive: true, createdBy: auth.user.id },
        select: { id: true, name: true, keyPrefix: true, isActive: true, createdAt: true },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.career_portal_key.created',
        resourceType: 'career_portal_key',
        resourceId: record.id,
      });
      return { ...record, key: rawKey };
    });
  }

  async revokePortalKey(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.careerPortalKey.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Career portal key not found');
      const updated = await tx.careerPortalKey.update({
        where: { id },
        data: { isActive: false, revokedAt: new Date() },
        select: { id: true, name: true, keyPrefix: true, isActive: true, revokedAt: true },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.career_portal_key.revoked',
        resourceType: 'career_portal_key',
        resourceId: id,
      });
      return updated;
    });
  }

  private async resolvePortalKey(rawKey: string): Promise<{ organizationId: string; keyId: string } | null> {
    if (!rawKey) return null;
    const keyHash = hashKey(rawKey);
    const resolved = await withPlatformAccess(this.platform, async (tx) => {
      const key = await tx.careerPortalKey.findFirst({ where: { keyHash, isActive: true, revokedAt: null } });
      if (!key) return null;
      const org = await tx.organization.findFirst({
        where: { id: key.organizationId, status: 'active', deletedAt: null },
        select: { id: true },
      });
      if (!org) return null;
      await tx.careerPortalKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
      return { organizationId: key.organizationId, keyId: key.id };
    });
    // Public routes skip the guard's feature check, so apply it here.
    if (!resolved) return null;
    const feature = await this.features.resolve(resolved.organizationId, FEATURES.hrFullSuite);
    return feature.enabled ? resolved : null;
  }

  async portalListJobs(rawKey: string) {
    const resolved = await this.resolvePortalKey(rawKey);
    if (!resolved) return null;
    return withTenant(this.db, resolved.organizationId, async (tx) => {
      const organization = await tx.organization.findFirst({
        where: { id: resolved.organizationId },
        select: { name: true, logoUrl: true },
      });
      const jobs = await tx.jobOpening.findMany({
        where: {
          organizationId: resolved.organizationId,
          status: 'open',
          OR: [{ applicationDeadline: null }, { applicationDeadline: { gte: new Date() } }],
        },
        select: {
          id: true,
          title: true,
          description: true,
          employmentType: true,
          workMode: true,
          location: true,
          requiredSkills: true,
          openingsCount: true,
          applicationDeadline: true,
          formConfig: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      return { organization, jobs };
    });
  }

  async portalApply(
    rawKey: string,
    jobOpeningId: string,
    body: {
      firstName: string;
      lastName: string;
      email: string;
      phone?: string | null;
      location?: string | null;
      resumeFileId?: string | null;
      currentCompany?: string | null;
      experienceYears?: number | null;
      skills?: string[];
      notes?: string | null;
      consent: boolean;
    },
  ) {
    const resolved = await this.resolvePortalKey(rawKey);
    if (!resolved) return null;
    if (!body.consent) throw new ValidationError('Consent to store application data is required');
    return withTenant(this.db, resolved.organizationId, async (tx) => {
      const opening = await tx.jobOpening.findFirst({
        where: { id: jobOpeningId, organizationId: resolved.organizationId, status: 'open' },
      });
      if (!opening) throw new NotFoundError('Job opening not found');
      const candidate = await tx.candidate.create({
        data: {
          organizationId: resolved.organizationId,
          jobOpeningId,
          firstName: body.firstName,
          lastName: body.lastName,
          email: body.email,
          phone: body.phone ?? null,
          location: body.location ?? null,
          resumeFileId: body.resumeFileId ?? null,
          source: 'career_portal',
          currentCompany: body.currentCompany ?? null,
          experienceYears: body.experienceYears ?? null,
          skills: body.skills ?? [],
          notes: body.notes ?? null,
          stage: 'application_received',
          consentGivenAt: new Date(),
          createdBy: null,
        },
        select: { id: true, stage: true, createdAt: true },
      });
      await tx.candidateStageHistory.create({
        data: {
          organizationId: resolved.organizationId,
          candidateId: candidate.id,
          fromStage: null,
          toStage: 'application_received',
          notes: 'Application submitted through career portal',
          actorUserId: null,
        },
      });
      await emitOutboxEvent(tx, {
        organizationId: resolved.organizationId,
        eventType: 'hr.candidate.created',
        aggregateType: 'candidate',
        aggregateId: candidate.id,
        payload: { candidateId: candidate.id, jobOpeningId, source: 'career_portal' },
      });
      return candidate;
    });
  }
}
