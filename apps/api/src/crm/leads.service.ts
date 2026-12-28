import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type {
  DatabaseClient,
  Lead,
  LeadActivity,
  LeadPriority,
  LeadCustomField,
  PipelineStage,
  Prisma,
  ProspectStage,
  TenantTransaction,
} from '@scaleon/database';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@scaleon/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  assertActiveMember,
  assertDepartmentExists,
  resolveDepartmentNames,
  resolveUserNames,
} from './crm-lookups';
import {
  MAX_ATTACHMENT_BYTES,
  assertLeadAccess,
  canAssignLeads,
  canManageLeads,
  canSeeBudget,
  cleanTags,
  emitOutboxEvent,
  ensureDefaultPipelineStages,
  hasPermission,
  leadVisibilityWhere,
  normalizeDomain,
  normalizeEmail,
  normalizePhone,
  paginated,
  parsePagination,
  recordActivity,
  recordAudit,
  requireOrganizationId,
  serializeBudget,
  withCrmTenant,
} from './crm-shared';
import {
  validateCustomFieldPayload,
  type FieldValidationIssue,
} from './custom-fields.service';
import { findLeadDuplicates, listDuplicateGroups } from './duplicates';
import { PipelineService } from './pipeline.service';

export interface LeadInput {
  name: string;
  companyName?: string | null;
  contactPerson?: string | null;
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  website?: string | null;
  industry?: string | null;
  businessLocation?: string | null;
  companySize?: string | null;
  socialProfiles?: Record<string, string>;
  requiredServices?: string[];
  estimatedBudget?: number | string | null;
  budgetCurrency?: string | null;
  source?: string;
  sourceDetail?: string | null;
  discoveryNotes?: string | null;
  ownerUserId?: string | null;
  departmentId?: string | null;
  assignedToUserId?: string | null;
  priority?: LeadPriority;
  stageId?: string;
  prospectingStage?: ProspectStage;
  notes?: string | null;
  tags?: string[];
  customFields?: Record<string, unknown>;
  lastContactedAt?: string | null;
  nextFollowUpAt?: string | null;
}

export type LeadUpdateInput = Partial<LeadInput>;

export interface LeadListQuery {
  search?: string;
  stageId?: string;
  stageKey?: string;
  priority?: LeadPriority;
  source?: string;
  assignedToUserId?: string;
  ownerUserId?: string;
  departmentId?: string;
  tag?: string;
  industry?: string;
  prospectingStage?: ProspectStage;
  createdFrom?: string;
  createdTo?: string;
  nextFollowUpFrom?: string;
  nextFollowUpTo?: string;
  archived?: 'exclude' | 'include' | 'only';
  merged?: 'exclude' | 'include' | 'only';
  view?: 'all' | 'mine' | 'unassigned';
  sort?: 'createdAt' | 'updatedAt' | 'name' | 'companyName' | 'priority' | 'nextFollowUpAt' | 'lastContactedAt';
  order?: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export interface ActivityEntryInput {
  type: 'note' | 'internal_comment' | 'follow_up' | 'proposal' | 'phone_call' | 'email' | 'whatsapp' | 'meeting' | 'ai_summary';
  title?: string;
  description?: string | null;
  occurredAt?: string | null;
  outcome?: string | null;
  channel?: 'phone' | 'email' | 'whatsapp' | 'meeting' | 'other' | null;
}

const ATTACHMENT_TYPES = new Map<string, string>([
  ['application/pdf', '.pdf'],
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
  ['text/plain', '.txt'],
  ['text/csv', '.csv'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx'],
  ['application/vnd.ms-excel', '.xls'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  ['application/msword', '.doc'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', '.pptx'],
  ['application/vnd.ms-powerpoint', '.ppt'],
  ['application/zip', '.zip'],
]);

const CONTACT_ACTIVITY_TYPES = new Set(['phone_call', 'email', 'whatsapp', 'meeting', 'proposal']);

function hasKey<T extends object>(input: T, key: keyof T): boolean {
  return Object.prototype.hasOwnProperty.call(input, key);
}

function parseOptionalDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError('Invalid date', [{ path: 'date', message: 'Date value is not valid' }]);
  }
  return date;
}

function serializeLeadRecord(
  lead: Lead & { stage?: PipelineStage | null },
  budgetAllowed: boolean,
) {
  const { estimatedBudget, budgetCurrency, ...rest } = lead;
  return {
    ...rest,
    ...serializeBudget(estimatedBudget, budgetAllowed),
    budgetCurrency: budgetAllowed ? budgetCurrency : null,
    stage: lead.stage ?? null,
  };
}

@Injectable()
export class LeadsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
    private readonly pipeline: PipelineService,
  ) {}

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  buildWhere(auth: AuthContext, organizationId: string, query: LeadListQuery): Prisma.LeadWhereInput {
    const and: Prisma.LeadWhereInput[] = [leadVisibilityWhere(auth)];
    if (query.archived !== 'include' && query.archived !== 'only') {
      and.push({ archivedAt: null });
    }
    if (query.archived === 'only') {
      and.push({ archivedAt: { not: null } });
    }
    if (query.merged !== 'include' && query.merged !== 'only') {
      and.push({ mergedIntoId: null });
    }
    if (query.merged === 'only') {
      and.push({ mergedIntoId: { not: null } });
    }
    if (query.search) {
      const term = query.search.trim();
      and.push({
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { companyName: { contains: term, mode: 'insensitive' } },
          { contactPerson: { contains: term, mode: 'insensitive' } },
          { email: { contains: term, mode: 'insensitive' } },
          { phone: { contains: term, mode: 'insensitive' } },
          { whatsapp: { contains: term, mode: 'insensitive' } },
          { website: { contains: term, mode: 'insensitive' } },
          { industry: { contains: term, mode: 'insensitive' } },
          { businessLocation: { contains: term, mode: 'insensitive' } },
          { tags: { has: term } },
        ],
      });
    }
    if (query.stageId) and.push({ stageId: query.stageId });
    if (query.stageKey) and.push({ stage: { key: query.stageKey } });
    if (query.priority) and.push({ priority: query.priority });
    if (query.source) and.push({ source: query.source });
    if (query.assignedToUserId) and.push({ assignedToUserId: query.assignedToUserId });
    if (query.ownerUserId) and.push({ ownerUserId: query.ownerUserId });
    if (query.departmentId) and.push({ departmentId: query.departmentId });
    if (query.tag) and.push({ tags: { has: query.tag } });
    if (query.industry) and.push({ industry: query.industry });
    if (query.prospectingStage) and.push({ prospectingStage: query.prospectingStage });
    if (query.createdFrom) {
      const from = new Date(query.createdFrom);
      if (!Number.isNaN(from.getTime())) and.push({ createdAt: { gte: from } });
    }
    if (query.createdTo) {
      const to = new Date(query.createdTo);
      if (!Number.isNaN(to.getTime())) and.push({ createdAt: { lte: to } });
    }
    if (query.nextFollowUpFrom || query.nextFollowUpTo) {
      const range: Prisma.DateTimeNullableFilter = {};
      if (query.nextFollowUpFrom && !Number.isNaN(new Date(query.nextFollowUpFrom).getTime())) {
        range.gte = new Date(query.nextFollowUpFrom);
      }
      if (query.nextFollowUpTo && !Number.isNaN(new Date(query.nextFollowUpTo).getTime())) {
        range.lte = new Date(query.nextFollowUpTo);
      }
      and.push({ nextFollowUpAt: range });
    }
    if (query.view === 'mine') {
      and.push({
        OR: [
          { assignedToUserId: auth.user.id },
          { ownerUserId: auth.user.id },
          { createdBy: auth.user.id },
        ],
      });
    }
    if (query.view === 'unassigned') {
      and.push({ assignedToUserId: null });
    }
    return { organizationId, deletedAt: null, AND: and };
  }

  private orderBy(query: LeadListQuery): Prisma.LeadOrderByWithRelationInput[] {
    const order = query.order ?? 'desc';
    switch (query.sort) {
      case 'name':
        return [{ name: order }, { id: 'desc' }];
      case 'companyName':
        return [{ companyName: order }, { id: 'desc' }];
      case 'priority':
        return [{ priority: order }, { id: 'desc' }];
      case 'nextFollowUpAt':
        return [{ nextFollowUpAt: order }, { id: 'desc' }];
      case 'lastContactedAt':
        return [{ lastContactedAt: order }, { id: 'desc' }];
      case 'updatedAt':
        return [{ updatedAt: order }, { id: 'desc' }];
      default:
        return [{ createdAt: order }, { id: 'desc' }];
    }
  }

  async list(auth: AuthContext, query: LeadListQuery) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const where = this.buildWhere(auth, organizationId, query);
      const { skip, take } = parsePagination(query.page, query.pageSize);
      const budgetAllowed = canSeeBudget(auth);
      const [total, leads] = await Promise.all([
        tx.lead.count({ where }),
        tx.lead.findMany({
          where,
          skip,
          take,
          orderBy: this.orderBy(query),
          include: {
            stage: true,
          },
        }),
      ]);
      const actorNames = await resolveUserNames(tx, [
        ...leads.map((lead) => lead.assignedToUserId),
        ...leads.map((lead) => lead.ownerUserId),
      ]);
      const departmentNames = await resolveDepartmentNames(
        tx,
        leads.map((lead) => lead.departmentId),
      );
      return paginated(
        leads.map((lead) => ({
          ...serializeLeadRecord(lead, budgetAllowed),
          assignedToName: lead.assignedToUserId ? actorNames.get(lead.assignedToUserId) ?? null : null,
          ownerName: lead.ownerUserId ? actorNames.get(lead.ownerUserId) ?? null : null,
          departmentName: lead.departmentId ? departmentNames.get(lead.departmentId) ?? null : null,
        })),
        total,
        query.page,
        query.pageSize,
      );
    });
  }

  async getOne(auth: AuthContext, leadId: string, options: { includeDetail?: boolean } = {}) {
    const includeDetail = options.includeDetail ?? true;
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const lead = await tx.lead.findFirst({
        where: { id: leadId, organizationId, deletedAt: null },
        include: { stage: true },
      });
      if (!lead) throw new NotFoundError('Lead not found');
      assertLeadAccess(auth, lead);
      const budgetAllowed = canSeeBudget(auth);
      const base = serializeLeadRecord(lead, budgetAllowed);
      if (!includeDetail) {
        return { ...base, duplicates: [] };
      }
      const mergedLeads = await tx.lead.findMany({
        where: { organizationId, mergedIntoId: lead.id, deletedAt: null },
        select: { id: true, name: true, companyName: true, mergedAt: true, archivedAt: true },
      });
      const timelineLeadIds = [lead.id, ...mergedLeads.map((item) => item.id)];
      const [activities, followUps, outreach, attachments, stageHistory, duplicates] = await Promise.all([
        tx.leadActivity.findMany({
          where: { organizationId, leadId: { in: timelineLeadIds } },
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          take: 200,
        }),
        tx.followUp.findMany({
          where: { organizationId, leadId: lead.id },
          orderBy: [{ status: 'asc' }, { dueAt: 'asc' }],
        }),
        tx.outreach.findMany({
          where: { organizationId, leadId: lead.id },
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          take: 100,
        }),
        tx.leadAttachment.findMany({
          where: { organizationId, leadId: lead.id },
          orderBy: { createdAt: 'desc' },
        }),
        tx.leadStageHistory.findMany({
          where: { organizationId, leadId: { in: timelineLeadIds } },
          orderBy: [{ changedAt: 'desc' }],
          take: 100,
        }),
        findLeadDuplicates(tx, organizationId, lead, lead.id),
      ]);
      const actorIds = [
        ...activities.map((item) => item.actorUserId),
        ...followUps.map((item) => item.assignedUserId),
        ...followUps.map((item) => item.completedBy),
        ...outreach.map((item) => item.actorUserId),
        ...outreach.map((item) => item.assignedUserId),
        ...stageHistory.map((item) => item.changedBy),
        ...attachments.map((item) => item.uploadedBy),
        lead.assignedToUserId,
        lead.ownerUserId,
      ];
      const userNames = await resolveUserNames(tx, actorIds);
      const departmentNames = await resolveDepartmentNames(tx, [lead.departmentId]);
      const leadNames = new Map<string, string>([
        [lead.id, lead.name],
        ...mergedLeads.map((item) => [item.id, item.name] as [string, string]),
      ]);
      const stages = await tx.pipelineStage.findMany({ where: { organizationId } });
      const stageNames = new Map(stages.map((stage) => [stage.id, stage.name]));
      return {
        ...base,
        assignedToName: lead.assignedToUserId ? userNames.get(lead.assignedToUserId) ?? null : null,
        ownerName: lead.ownerUserId ? userNames.get(lead.ownerUserId) ?? null : null,
        departmentName: lead.departmentId ? departmentNames.get(lead.departmentId) ?? null : null,
        mergedLeads,
        activities: activities.map((activity) => ({
          ...activity,
          actorName: activity.actorUserId ? userNames.get(activity.actorUserId) ?? null : null,
          leadName: leadNames.get(activity.leadId) ?? null,
        })),
        followUps: followUps.map((followUp) => ({
          ...followUp,
          assignedToName: userNames.get(followUp.assignedUserId) ?? null,
          completedByName: followUp.completedBy ? userNames.get(followUp.completedBy) ?? null : null,
        })),
        outreach: outreach.map((item) => ({
          ...item,
          actorName: item.actorUserId ? userNames.get(item.actorUserId) ?? null : null,
          assignedToName: item.assignedUserId ? userNames.get(item.assignedUserId) ?? null : null,
        })),
        attachments: attachments.map((item) => ({
          ...item,
          uploadedByName: item.uploadedBy ? userNames.get(item.uploadedBy) ?? null : null,
        })),
        stageHistory: stageHistory.map((item) => ({
          ...item,
          fromStageName: item.fromStageId ? stageNames.get(item.fromStageId) ?? null : null,
          toStageName: stageNames.get(item.toStageId) ?? null,
          changedByName: item.changedBy ? userNames.get(item.changedBy) ?? null : null,
        })),
        duplicates,
      };
    });
  }

  async checkDuplicates(
    auth: AuthContext,
    probe: {
      email?: string | null;
      phone?: string | null;
      whatsapp?: string | null;
      website?: string | null;
      companyName?: string | null;
      excludeLeadId?: string;
    },
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const matches = await findLeadDuplicates(tx, organizationId, probe, probe.excludeLeadId);
      return { duplicates: matches };
    });
  }

  async duplicateGroups(auth: AuthContext) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const groups = await listDuplicateGroups(tx, organizationId);
      return { groups };
    });
  }

  // -------------------------------------------------------------------------
  // Create / update / archive
  // -------------------------------------------------------------------------

  private async stageForCreate(
    tx: TenantTransaction,
    organizationId: string,
    stageId?: string,
  ): Promise<PipelineStage> {
    await ensureDefaultPipelineStages(tx, organizationId);
    if (stageId) {
      const stage = await tx.pipelineStage.findFirst({
        where: { id: stageId, organizationId, isActive: true },
      });
      if (!stage) throw new ValidationError('Pipeline stage not found or inactive', [{ path: 'stageId', message: 'Unknown stage' }]);
      return stage;
    }
    const first = await tx.pipelineStage.findFirst({
      where: { organizationId, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (!first) throw new ConflictError('No active pipeline stages exist');
    return first;
  }

  private budgetData(
    auth: AuthContext,
    input: { estimatedBudget?: number | string | null; budgetCurrency?: string | null },
  ): { estimatedBudget?: Prisma.Decimal | number | null; budgetCurrency?: string | null } {
    const data: { estimatedBudget?: Prisma.Decimal | number | null; budgetCurrency?: string | null } = {};
    const touchesBudget = hasKey(input, 'estimatedBudget') || hasKey(input, 'budgetCurrency');
    if (!touchesBudget) return data;
    if (!canSeeBudget(auth)) {
      const hasValue = input.estimatedBudget !== null && input.estimatedBudget !== undefined && input.estimatedBudget !== '';
      if (hasValue) {
        throw new ForbiddenError('You do not have permission to set or change the estimated budget');
      }
      return data;
    }
    if (hasKey(input, 'estimatedBudget')) {
      if (input.estimatedBudget === null || input.estimatedBudget === '' || input.estimatedBudget === undefined) {
        data.estimatedBudget = null;
      } else {
        const value = Number(input.estimatedBudget);
        if (!Number.isFinite(value) || value < 0) {
          throw new ValidationError('Estimated budget must be a positive number', [
            { path: 'estimatedBudget', message: 'Enter a non-negative number' },
          ]);
        }
        data.estimatedBudget = value;
      }
    }
    if (hasKey(input, 'budgetCurrency')) {
      const currency = input.budgetCurrency?.trim().toUpperCase();
      if (currency && !/^[A-Z]{3}$/.test(currency)) {
        throw new ValidationError('Budget currency must be a 3-letter ISO code', [
          { path: 'budgetCurrency', message: 'Use a 3-letter currency code such as USD or INR' },
        ]);
      }
      data.budgetCurrency = currency || null;
    }
    return data;
  }

  private async validateAssignees(
    tx: TenantTransaction,
    organizationId: string,
    input: { assignedToUserId?: string | null; ownerUserId?: string | null; departmentId?: string | null },
  ): Promise<void> {
    if (input.assignedToUserId) await assertActiveMember(tx, organizationId, input.assignedToUserId, 'assigned user');
    if (input.ownerUserId) await assertActiveMember(tx, organizationId, input.ownerUserId, 'owner');
    if (input.departmentId) await assertDepartmentExists(tx, organizationId, input.departmentId);
  }

  async create(auth: AuthContext, meta: RequestMeta | undefined, input: LeadInput) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const stage = await this.stageForCreate(tx, organizationId, input.stageId);
      await this.validateAssignees(tx, organizationId, input);
      if (input.assignedToUserId && input.assignedToUserId !== auth.user.id && !canAssignLeads(auth)) {
        throw new ForbiddenError('You can only assign leads to yourself');
      }
      const { values: customFields, issues } = await validateCustomFieldPayload(
        tx,
        organizationId,
        input.customFields,
        { partial: false },
      );
      if (issues.length > 0) throw new ValidationError('Custom field validation failed', issues);
      const budget = this.budgetData(auth, input);
      const now = new Date();
      const prospectStage = input.prospectingStage ?? 'discovered';
      const qualifiedAt =
        stage.key === 'qualified' || prospectStage === 'qualified' ? now : null;

      const lead = await tx.lead.create({
        data: {
          organizationId,
          name: input.name.trim(),
          companyName: input.companyName?.trim() || null,
          contactPerson: input.contactPerson?.trim() || null,
          email: input.email?.trim() || null,
          emailNormalized: normalizeEmail(input.email),
          phone: input.phone?.trim() || null,
          phoneNormalized: normalizePhone(input.phone),
          whatsapp: input.whatsapp?.trim() || null,
          whatsappNormalized: normalizePhone(input.whatsapp),
          website: input.website?.trim() || null,
          domain: normalizeDomain(input.website),
          industry: input.industry?.trim() || null,
          businessLocation: input.businessLocation?.trim() || null,
          companySize: input.companySize?.trim() || null,
          socialProfiles: input.socialProfiles ?? {},
          requiredServices: (input.requiredServices ?? []).map((tag) => tag.trim()).filter(Boolean),
          ...budget,
          source: input.source?.trim() || 'manual',
          sourceDetail: input.sourceDetail?.trim() || null,
          discoveryNotes: input.discoveryNotes?.trim() || null,
          discoveredBy: auth.user.id,
          ownerUserId: input.ownerUserId ?? null,
          departmentId: input.departmentId ?? null,
          assignedToUserId: input.assignedToUserId ?? null,
          priority: input.priority ?? 'medium',
          stageId: stage.id,
          prospectingStage: prospectStage,
          qualifiedAt,
          lastContactedAt: parseOptionalDate(input.lastContactedAt) ?? null,
          nextFollowUpAt: parseOptionalDate(input.nextFollowUpAt) ?? null,
          notes: input.notes?.trim() || null,
          tags: cleanTags(input.tags),
          customFields: customFields as Prisma.InputJsonValue,
          createdBy: auth.user.id,
        },
      });
      const duplicates = await findLeadDuplicates(tx, organizationId, lead, lead.id);
      if (duplicates.length > 0) {
        await recordActivity(tx, {
          organizationId,
          leadId: lead.id,
          type: 'lead_created',
          title: `Lead created — possible duplicate of ${duplicates.length} existing lead(s)`,
          actorUserId: auth.user.id,
          metadata: { duplicateLeadIds: duplicates.map((match) => match.leadId), reasons: duplicates.map((match) => match.reasons) },
        });
      } else {
        await recordActivity(tx, {
          organizationId,
          leadId: lead.id,
          type: 'lead_created',
          title: 'Lead created',
          description: input.sourceDetail?.trim() || null,
          actorUserId: auth.user.id,
          metadata: { source: lead.source, discoveryNotes: lead.discoveryNotes },
        });
      }
      if (lead.assignedToUserId) {
        await recordActivity(tx, {
          organizationId,
          leadId: lead.id,
          type: 'assignment_change',
          title: 'Lead assigned',
          actorUserId: auth.user.id,
          metadata: { assignedToUserId: lead.assignedToUserId },
        });
      }
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'crm.lead.created',
        aggregateType: 'lead',
        aggregateId: lead.id,
        payload: { leadId: lead.id, stageId: lead.stageId, source: lead.source, createdBy: auth.user.id },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.lead.created',
        resourceType: 'lead',
        resourceId: lead.id,
        afterState: { ...lead, estimatedBudget: lead.estimatedBudget ? String(lead.estimatedBudget) : null },
      });
      return {
        ...serializeLeadRecord({ ...lead, stage }, canSeeBudget(auth)),
        duplicates,
      };
    });
  }

  async update(auth: AuthContext, meta: RequestMeta | undefined, leadId: string, input: LeadUpdateInput) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.lead.findFirst({
        where: { id: leadId, organizationId, deletedAt: null },
        include: { stage: true },
      });
      if (!existing) throw new NotFoundError('Lead not found');
      assertLeadAccess(auth, existing);
      if (existing.mergedIntoId) {
        throw new ConflictError('This lead was merged into another lead and can no longer be edited');
      }
      await this.validateAssignees(tx, organizationId, input);

      if (
        hasKey(input, 'assignedToUserId') &&
        input.assignedToUserId !== existing.assignedToUserId &&
        input.assignedToUserId &&
        input.assignedToUserId !== auth.user.id &&
        !canAssignLeads(auth)
      ) {
        throw new ForbiddenError('You do not have permission to assign leads to other users');
      }

      const data: Prisma.LeadUncheckedUpdateInput = {};
      const changedFields: string[] = [];
      const setText = (
        field: keyof LeadUpdateInput,
        column: keyof Prisma.LeadUncheckedUpdateInput,
        trim = true,
      ) => {
        if (!hasKey(input, field)) return;
        const raw = input[field];
        const value = typeof raw === 'string' ? (trim ? raw.trim() : raw) : raw;
        const next = value === '' || value === undefined ? null : value;
        (data as Record<string, unknown>)[column] = next;
        changedFields.push(String(field));
      };

      if (hasKey(input, 'name')) {
        const name = input.name?.trim();
        if (!name) throw new ValidationError('Lead name is required', [{ path: 'name', message: 'Name is required' }]);
        data.name = name;
        changedFields.push('name');
      }
      setText('companyName', 'companyName');
      setText('contactPerson', 'contactPerson');
      setText('industry', 'industry');
      setText('businessLocation', 'businessLocation');
      setText('companySize', 'companySize');
      setText('source', 'source');
      setText('sourceDetail', 'sourceDetail');
      setText('discoveryNotes', 'discoveryNotes');
      setText('notes', 'notes');
      setText('ownerUserId', 'ownerUserId');
      setText('departmentId', 'departmentId');
      setText('assignedToUserId', 'assignedToUserId');
      setText('priority', 'priority');
      setText('prospectingStage', 'prospectingStage');

      const budget = this.budgetData(auth, input);
      if (Object.keys(budget).length > 0) {
        Object.assign(data, budget);
        changedFields.push('estimatedBudget');
      }

      if (hasKey(input, 'email')) {
        data.email = input.email?.trim() || null;
        data.emailNormalized = normalizeEmail(input.email);
        changedFields.push('email');
      }
      if (hasKey(input, 'phone')) {
        data.phone = input.phone?.trim() || null;
        data.phoneNormalized = normalizePhone(input.phone);
        changedFields.push('phone');
      }
      if (hasKey(input, 'whatsapp')) {
        data.whatsapp = input.whatsapp?.trim() || null;
        data.whatsappNormalized = normalizePhone(input.whatsapp);
        changedFields.push('whatsapp');
      }
      if (hasKey(input, 'website')) {
        data.website = input.website?.trim() || null;
        data.domain = normalizeDomain(input.website);
        changedFields.push('website');
      }
      if (hasKey(input, 'website')) {
        changedFields.push('website');
      }
      if (hasKey(input, 'socialProfiles')) {
        data.socialProfiles = input.socialProfiles ?? {};
        changedFields.push('socialProfiles');
      }
      if (hasKey(input, 'requiredServices')) {
        data.requiredServices = (input.requiredServices ?? []).map((item) => item.trim()).filter(Boolean);
        changedFields.push('requiredServices');
      }
      if (hasKey(input, 'tags')) {
        data.tags = cleanTags(input.tags);
        changedFields.push('tags');
      }
      if (hasKey(input, 'lastContactedAt')) {
        data.lastContactedAt = parseOptionalDate(input.lastContactedAt) ?? null;
        changedFields.push('lastContactedAt');
      }
      if (hasKey(input, 'nextFollowUpAt')) {
        data.nextFollowUpAt = parseOptionalDate(input.nextFollowUpAt) ?? null;
        changedFields.push('nextFollowUpAt');
      }
      if (hasKey(input, 'customFields')) {
        const existingCustom = (existing.customFields ?? {}) as Record<string, unknown>;
        const { values, issues } = await validateCustomFieldPayload(
          tx,
          organizationId,
          input.customFields,
          { partial: true, existing: existingCustom },
        );
        if (issues.length > 0) throw new ValidationError('Custom field validation failed', issues);
        data.customFields = values as Prisma.InputJsonValue;
        changedFields.push('customFields');
      }

      if (data.prospectingStage && data.prospectingStage !== existing.prospectingStage) {
        if (data.prospectingStage === 'qualified' && !existing.qualifiedAt) {
          data.qualifiedAt = new Date();
        }
        await recordActivity(tx, {
          organizationId,
          leadId: existing.id,
          type: 'prospecting_stage_change',
          title: `Prospecting stage changed from ${existing.prospectingStage} to ${typeof data.prospectingStage === 'string' ? data.prospectingStage : ''}`,
          actorUserId: auth.user.id,
          metadata: { from: existing.prospectingStage, to: data.prospectingStage },
        });
      }

      if (hasKey(input, 'stageId') && input.stageId && input.stageId !== existing.stageId) {
        const target = await tx.pipelineStage.findFirst({
          where: { id: input.stageId, organizationId, isActive: true },
        });
        if (!target) throw new ValidationError('Pipeline stage not found or inactive', [{ path: 'stageId', message: 'Unknown stage' }]);
        const transition = await this.transitionWithAudit(tx, auth, existing, target, { source: 'lead_update' });
        changedFields.push('stageId');
        if (transition.changed) {
          await recordAudit(this.audit, tx, auth, meta, {
            action: 'crm.lead.stage_changed',
            resourceType: 'lead',
            resourceId: existing.id,
            beforeState: { stageId: existing.stageId },
            afterState: { stageId: target.id, stageName: target.name },
          });
        }
      }

      if (Object.keys(data).length > 0) {
        await tx.lead.update({ where: { id: existing.id }, data });
      }

      if (
        hasKey(input, 'assignedToUserId') &&
        input.assignedToUserId !== existing.assignedToUserId
      ) {
        await recordActivity(tx, {
          organizationId,
          leadId: existing.id,
          type: 'assignment_change',
          title: input.assignedToUserId ? 'Lead assignment changed' : 'Lead unassigned',
          actorUserId: auth.user.id,
          metadata: {
            previousAssignedToUserId: existing.assignedToUserId,
            assignedToUserId: input.assignedToUserId ?? null,
          },
        });
      }

      const nonTracked = changedFields.filter(
        (field) => !['stageId', 'assignedToUserId', 'customFields'].includes(field),
      );
      if (nonTracked.length > 0) {
        await recordActivity(tx, {
          organizationId,
          leadId: existing.id,
          type: 'lead_updated',
          title: `Lead updated (${[...new Set(nonTracked)].join(', ')})`,
          actorUserId: auth.user.id,
          metadata: { fields: [...new Set(changedFields)] },
        });
      }

      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'crm.lead.updated',
        aggregateType: 'lead',
        aggregateId: existing.id,
        payload: { leadId: existing.id, fields: [...new Set(changedFields)], updatedBy: auth.user.id },
      });

      const updated = await tx.lead.findUniqueOrThrow({
        where: { id: existing.id },
        include: { stage: true },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.lead.updated',
        resourceType: 'lead',
        resourceId: updated.id,
        beforeState: { ...existing, estimatedBudget: existing.estimatedBudget ? String(existing.estimatedBudget) : null },
        afterState: { ...updated, estimatedBudget: updated.estimatedBudget ? String(updated.estimatedBudget) : null },
      });
      const duplicates = await findLeadDuplicates(tx, organizationId, updated, updated.id);
      return { ...serializeLeadRecord(updated, canSeeBudget(auth)), duplicates };
    });
  }

  private async transitionWithAudit(
    tx: TenantTransaction,
    auth: AuthContext,
    lead: Lead,
    target: PipelineStage,
    options: { note?: string | null; source?: string; skipConversionCheck?: boolean } = {},
  ) {
    return this.pipeline.transitionLead(tx, auth, lead, target, options);
  }

  async moveStage(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    leadId: string,
    stageId: string,
    note?: string | null,
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const lead = await tx.lead.findFirst({ where: { id: leadId, organizationId, deletedAt: null } });
      if (!lead) throw new NotFoundError('Lead not found');
      assertLeadAccess(auth, lead);
      if (lead.mergedIntoId) throw new ConflictError('Merged leads cannot change stage');
      await ensureDefaultPipelineStages(tx, organizationId);
      const stage = await tx.pipelineStage.findFirst({
        where: { id: stageId, organizationId, isActive: true },
      });
      if (!stage) throw new ValidationError('Pipeline stage not found or inactive', [{ path: 'stageId', message: 'Unknown stage' }]);
      const result = await this.transitionWithAudit(tx, auth, lead, stage, {
        note: note?.trim() || null,
        source: 'kanban',
      });
      if (result.changed) {
        await recordAudit(this.audit, tx, auth, meta, {
          action: 'crm.lead.stage_changed',
          resourceType: 'lead',
          resourceId: lead.id,
          beforeState: { stageId: lead.stageId },
          afterState: { stageId: stage.id, stageName: stage.name, note: note ?? null },
        });
      }
      const updated = await tx.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { stage: true } });
      return { ...serializeLeadRecord(updated, canSeeBudget(auth)), changed: result.changed };
    });
  }

  async assign(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    leadId: string,
    input: { assignedToUserId?: string | null; ownerUserId?: string | null; departmentId?: string | null },
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const lead = await tx.lead.findFirst({ where: { id: leadId, organizationId, deletedAt: null } });
      if (!lead) throw new NotFoundError('Lead not found');
      assertLeadAccess(auth, lead);
      if (lead.mergedIntoId) throw new ConflictError('Merged leads cannot be reassigned');
      await this.validateAssignees(tx, organizationId, input);
      const reassignsOther =
        (hasKey(input, 'assignedToUserId') &&
          input.assignedToUserId !== lead.assignedToUserId &&
          input.assignedToUserId &&
          input.assignedToUserId !== auth.user.id) ||
        (hasKey(input, 'ownerUserId') &&
          input.ownerUserId !== lead.ownerUserId &&
          input.ownerUserId &&
          input.ownerUserId !== auth.user.id);
      if (reassignsOther && !canAssignLeads(auth)) {
        throw new ForbiddenError('You do not have permission to assign leads to other users');
      }
      const updated = await tx.lead.update({
        where: { id: lead.id },
        data: {
          ...(hasKey(input, 'assignedToUserId') ? { assignedToUserId: input.assignedToUserId ?? null } : {}),
          ...(hasKey(input, 'ownerUserId') ? { ownerUserId: input.ownerUserId ?? null } : {}),
          ...(hasKey(input, 'departmentId') ? { departmentId: input.departmentId ?? null } : {}),
        },
        include: { stage: true },
      });
      await recordActivity(tx, {
        organizationId,
        leadId: lead.id,
        type: 'assignment_change',
        title: 'Lead assignment updated',
        actorUserId: auth.user.id,
        metadata: {
          previousAssignedToUserId: lead.assignedToUserId,
          assignedToUserId: updated.assignedToUserId,
          previousOwnerUserId: lead.ownerUserId,
          ownerUserId: updated.ownerUserId,
          previousDepartmentId: lead.departmentId,
          departmentId: updated.departmentId,
        },
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'crm.lead.assigned',
        aggregateType: 'lead',
        aggregateId: lead.id,
        payload: {
          leadId: lead.id,
          assignedToUserId: updated.assignedToUserId,
          ownerUserId: updated.ownerUserId,
          departmentId: updated.departmentId,
          assignedBy: auth.user.id,
        },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.lead.assigned',
        resourceType: 'lead',
        resourceId: lead.id,
        beforeState: {
          assignedToUserId: lead.assignedToUserId,
          ownerUserId: lead.ownerUserId,
          departmentId: lead.departmentId,
        },
        afterState: {
          assignedToUserId: updated.assignedToUserId,
          ownerUserId: updated.ownerUserId,
          departmentId: updated.departmentId,
        },
      });
      return serializeLeadRecord(updated, canSeeBudget(auth));
    });
  }

  async archive(auth: AuthContext, meta: RequestMeta | undefined, leadId: string, archive: boolean) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const lead = await tx.lead.findFirst({ where: { id: leadId, organizationId, deletedAt: null } });
      if (!lead) throw new NotFoundError('Lead not found');
      assertLeadAccess(auth, lead);
      if (archive && lead.archivedAt) {
        return serializeLeadRecord({ ...lead }, canSeeBudget(auth));
      }
      if (!archive && !lead.archivedAt) {
        return serializeLeadRecord({ ...lead }, canSeeBudget(auth));
      }
      const updated = await tx.lead.update({
        where: { id: lead.id },
        data: archive
          ? { archivedAt: new Date(), archivedBy: auth.user.id, nextFollowUpAt: null }
          : { archivedAt: null, archivedBy: null },
        include: { stage: true },
      });
      if (archive) {
        await tx.followUp.updateMany({
          where: { organizationId, leadId: lead.id, status: 'pending' },
          data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: 'Lead archived' },
        });
      }
      await recordActivity(tx, {
        organizationId,
        leadId: lead.id,
        type: 'lead_updated',
        title: archive ? 'Lead archived' : 'Lead restored',
        actorUserId: auth.user.id,
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: archive ? 'crm.lead.archived' : 'crm.lead.restored',
        resourceType: 'lead',
        resourceId: lead.id,
      });
      return serializeLeadRecord(updated, canSeeBudget(auth));
    });
  }

  async restore(auth: AuthContext, meta: RequestMeta | undefined, leadId: string) {
    return this.archive(auth, meta, leadId, false);
  }

  // -------------------------------------------------------------------------
  // Bulk operations
  // -------------------------------------------------------------------------

  async bulk(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: {
      ids: string[];
      action: 'assign' | 'stage' | 'priority' | 'archive' | 'restore' | 'tag' | 'untag' | 'department';
      assignedToUserId?: string | null;
      ownerUserId?: string | null;
      departmentId?: string | null;
      stageId?: string;
      priority?: LeadPriority;
      tags?: string[];
      note?: string | null;
    },
  ) {
    const ids = [...new Set(input.ids)];
    if (ids.length === 0) throw new ValidationError('Select at least one lead', [{ path: 'ids', message: 'Required' }]);
    if (ids.length > 200) throw new ValidationError('A maximum of 200 leads can be updated at once', [{ path: 'ids', message: 'Too many leads' }]);
    if (input.action === 'assign' || input.action === 'department') {
      if (!canAssignLeads(auth)) throw new ForbiddenError('You do not have permission to reassign leads');
    }
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const visibility = leadVisibilityWhere(auth);
      const leads = await tx.lead.findMany({
        where: { organizationId, id: { in: ids }, deletedAt: null, AND: [visibility] },
        include: { stage: true },
      });
      const accessible = new Map(leads.map((lead) => [lead.id, lead]));
      const errors: Array<{ leadId: string; message: string }> = [];
      for (const id of ids) {
        if (!accessible.has(id)) errors.push({ leadId: id, message: 'Lead not found or not accessible' });
      }
      let targetStage: PipelineStage | null = null;
      if (input.action === 'stage') {
        if (!input.stageId) throw new ValidationError('stageId is required', [{ path: 'stageId', message: 'Required' }]);
        await ensureDefaultPipelineStages(tx, organizationId);
        targetStage = await tx.pipelineStage.findFirst({
          where: { id: input.stageId, organizationId, isActive: true },
        });
        if (!targetStage) throw new ValidationError('Pipeline stage not found or inactive', [{ path: 'stageId', message: 'Unknown stage' }]);
      }
      if (input.action === 'assign') {
        if (input.assignedToUserId) await assertActiveMember(tx, organizationId, input.assignedToUserId);
        if (input.assignedToUserId && input.assignedToUserId !== auth.user.id && !canAssignLeads(auth)) {
          throw new ForbiddenError('You can only assign leads to yourself');
        }
        if (input.ownerUserId) await assertActiveMember(tx, organizationId, input.ownerUserId, 'owner');
      }
      if (input.action === 'department' && input.departmentId) {
        await assertDepartmentExists(tx, organizationId, input.departmentId);
      }

      let updatedCount = 0;
      for (const lead of leads) {
        if (lead.mergedIntoId && (input.action === 'stage' || input.action === 'assign')) {
          errors.push({ leadId: lead.id, message: 'Merged leads cannot change stage or assignment' });
          continue;
        }
        try {
          if (input.action === 'stage' && targetStage) {
            const result = await this.transitionWithAudit(tx, auth, lead, targetStage, {
              note: input.note?.trim() || null,
              source: 'bulk',
            });
            if (result.changed) updatedCount += 1;
          } else if (input.action === 'assign') {
            await tx.lead.update({
              where: { id: lead.id },
              data: {
                ...(hasKey(input, 'assignedToUserId') ? { assignedToUserId: input.assignedToUserId ?? null } : {}),
                ...(hasKey(input, 'ownerUserId') ? { ownerUserId: input.ownerUserId ?? null } : {}),
              },
            });
            await recordActivity(tx, {
              organizationId,
              leadId: lead.id,
              type: 'assignment_change',
              title: 'Lead assignment updated (bulk)',
              actorUserId: auth.user.id,
              metadata: {
                previousAssignedToUserId: lead.assignedToUserId,
                assignedToUserId: hasKey(input, 'assignedToUserId') ? input.assignedToUserId ?? null : lead.assignedToUserId,
              },
            });
            updatedCount += 1;
          } else if (input.action === 'department') {
            await tx.lead.update({
              where: { id: lead.id },
              data: { departmentId: input.departmentId ?? null },
            });
            await recordActivity(tx, {
              organizationId,
              leadId: lead.id,
              type: 'assignment_change',
              title: 'Department updated (bulk)',
              actorUserId: auth.user.id,
              metadata: { departmentId: input.departmentId ?? null },
            });
            updatedCount += 1;
          } else if (input.action === 'priority') {
            if (!input.priority) throw new ValidationError('priority is required', [{ path: 'priority', message: 'Required' }]);
            await tx.lead.update({ where: { id: lead.id }, data: { priority: input.priority } });
            await recordActivity(tx, {
              organizationId,
              leadId: lead.id,
              type: 'lead_updated',
              title: `Priority changed to ${input.priority} (bulk)`,
              actorUserId: auth.user.id,
            });
            updatedCount += 1;
          } else if (input.action === 'archive') {
            if (!lead.archivedAt) {
              await tx.lead.update({
                where: { id: lead.id },
                data: { archivedAt: new Date(), archivedBy: auth.user.id, nextFollowUpAt: null },
              });
              await tx.followUp.updateMany({
                where: { organizationId, leadId: lead.id, status: 'pending' },
                data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: 'Lead archived (bulk)' },
              });
              await recordActivity(tx, {
                organizationId,
                leadId: lead.id,
                type: 'lead_updated',
                title: 'Lead archived (bulk)',
                actorUserId: auth.user.id,
              });
              updatedCount += 1;
            }
          } else if (input.action === 'restore') {
            if (lead.archivedAt) {
              await tx.lead.update({
                where: { id: lead.id },
                data: { archivedAt: null, archivedBy: null },
              });
              await recordActivity(tx, {
                organizationId,
                leadId: lead.id,
                type: 'lead_updated',
                title: 'Lead restored (bulk)',
                actorUserId: auth.user.id,
              });
              updatedCount += 1;
            }
          } else if (input.action === 'tag' || input.action === 'untag') {
            const requested = cleanTags(input.tags);
            let nextTags = lead.tags;
            if (input.action === 'tag') {
              nextTags = cleanTags([...lead.tags, ...requested]);
            } else {
              const remove = new Set(requested.map((tag) => tag.toLowerCase()));
              nextTags = lead.tags.filter((tag) => !remove.has(tag.toLowerCase()));
            }
            await tx.lead.update({ where: { id: lead.id }, data: { tags: nextTags } });
            await recordActivity(tx, {
              organizationId,
              leadId: lead.id,
              type: 'lead_updated',
              title: input.action === 'tag' ? 'Tags added (bulk)' : 'Tags removed (bulk)',
              actorUserId: auth.user.id,
              metadata: { tags: requested },
            });
            updatedCount += 1;
          }
        } catch (error) {
          if (error instanceof AppError) {
            errors.push({ leadId: lead.id, message: error.message });
          } else {
            throw error;
          }
        }
      }
      await recordAudit(this.audit, tx, auth, meta, {
        action: `crm.lead.bulk_${input.action}`,
        resourceType: 'lead',
        metadata: { ids, updatedCount, errors },
      });
      return { updated: updatedCount, requested: ids.length, errors };
    });
  }

  // -------------------------------------------------------------------------
  // Merge duplicates
  // -------------------------------------------------------------------------

  async merge(auth: AuthContext, meta: RequestMeta | undefined, primaryId: string, duplicateIds: string[]) {
    const uniqueDuplicates = [...new Set(duplicateIds)].filter((id) => id !== primaryId);
    if (uniqueDuplicates.length === 0) {
      throw new ValidationError('Select at least one different lead to merge', [
        { path: 'duplicateIds', message: 'At least one duplicate is required' },
      ]);
    }
    if (uniqueDuplicates.length > 20) {
      throw new ValidationError('A maximum of 20 leads can be merged at once', [
        { path: 'duplicateIds', message: 'Too many duplicates' },
      ]);
    }
    const merged = await withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const primary = await tx.lead.findFirst({
        where: { id: primaryId, organizationId, deletedAt: null },
        include: { stage: true },
      });
      if (!primary) throw new NotFoundError('Primary lead not found');
      assertLeadAccess(auth, primary);
      if (primary.mergedIntoId) throw new ConflictError('Primary lead has already been merged elsewhere');
      if (primary.archivedAt) throw new ConflictError('Restore the primary lead before merging into it');

      const duplicates = await tx.lead.findMany({
        where: { id: { in: uniqueDuplicates }, organizationId, deletedAt: null },
        include: { stage: true },
      });
      if (duplicates.length !== uniqueDuplicates.length) {
        const found = new Set(duplicates.map((lead) => lead.id));
        const missing = uniqueDuplicates.filter((id) => !found.has(id));
        throw new ValidationError('One or more leads to merge were not found', missing.map((id) => ({ path: 'duplicateIds', message: `Lead ${id} not found` })));
      }
      for (const duplicate of duplicates) {
        assertLeadAccess(auth, duplicate);
        if (duplicate.mergedIntoId) throw new ConflictError('One of the selected leads has already been merged');
      }

      const now = new Date();
      const budgetAllowed = canSeeBudget(auth);
      const fill = <T>(current: T | null | undefined, incoming: T | null | undefined): T | null =>
        current !== null && current !== undefined && current !== '' ? current : incoming ?? null;

      let tags = [...primary.tags];
      let requiredServices = Array.isArray(primary.requiredServices)
        ? (primary.requiredServices as string[])
        : [];
      let socialProfiles = { ...((primary.socialProfiles as Record<string, string>) ?? {}) };
      let customFields = { ...((primary.customFields as Record<string, unknown>) ?? {}) };
      let notes = primary.notes ?? '';
      let email = primary.email;
      let emailNormalized = primary.emailNormalized;
      let phone = primary.phone;
      let phoneNormalized = primary.phoneNormalized;
      let whatsapp = primary.whatsapp;
      let whatsappNormalized = primary.whatsappNormalized;
      let website = primary.website;
      let domain = primary.domain;
      let contactPerson = primary.contactPerson;
      let companyName = primary.companyName;
      let industry = primary.industry;
      let businessLocation = primary.businessLocation;
      let companySize = primary.companySize;
      let estimatedBudget = primary.estimatedBudget;
      let budgetCurrency = primary.budgetCurrency;

      for (const duplicate of duplicates) {
        tags = cleanTags([...tags, ...duplicate.tags]);
        const dupServices = Array.isArray(duplicate.requiredServices)
          ? (duplicate.requiredServices as string[])
          : [];
        requiredServices = [...new Set([...requiredServices, ...dupServices])];
        socialProfiles = { ...((duplicate.socialProfiles as Record<string, string>) ?? {}), ...socialProfiles };
        const dupCustom = (duplicate.customFields as Record<string, unknown>) ?? {};
        customFields = { ...dupCustom, ...customFields };
        if (duplicate.notes) {
          notes = notes ? `${notes}\n\n[Merged from ${duplicate.name}]\n${duplicate.notes}` : duplicate.notes;
        }
        email = fill(email, duplicate.email);
        emailNormalized = normalizeEmail(email);
        phone = fill(phone, duplicate.phone);
        phoneNormalized = normalizePhone(phone);
        whatsapp = fill(whatsapp, duplicate.whatsapp);
        whatsappNormalized = normalizePhone(whatsapp);
        website = fill(website, duplicate.website);
        domain = normalizeDomain(website);
        contactPerson = fill(contactPerson, duplicate.contactPerson);
        companyName = fill(companyName, duplicate.companyName);
        industry = fill(industry, duplicate.industry);
        businessLocation = fill(businessLocation, duplicate.businessLocation);
        companySize = fill(companySize, duplicate.companySize);
        if (budgetAllowed && (estimatedBudget === null || estimatedBudget === undefined) && duplicate.estimatedBudget !== null) {
          estimatedBudget = duplicate.estimatedBudget;
          budgetCurrency = duplicate.budgetCurrency ?? budgetCurrency;
        }

        await tx.followUp.updateMany({
          where: { organizationId, leadId: duplicate.id },
          data: { leadId: primary.id },
        });
        await tx.outreach.updateMany({
          where: { organizationId, leadId: duplicate.id },
          data: { leadId: primary.id },
        });
        await tx.leadAttachment.updateMany({
          where: { organizationId, leadId: duplicate.id },
          data: { leadId: primary.id },
        });
        await tx.lead.update({
          where: { id: duplicate.id },
          data: {
            archivedAt: now,
            archivedBy: auth.user.id,
            mergedIntoId: primary.id,
            mergedAt: now,
            nextFollowUpAt: null,
          },
        });
      }

      const earliestPending = await tx.followUp.findFirst({
        where: { organizationId, leadId: primary.id, status: 'pending' },
        orderBy: { dueAt: 'asc' },
        select: { dueAt: true },
      });

      const updatedPrimary = await tx.lead.update({
        where: { id: primary.id },
        data: {
          tags,
          requiredServices,
          socialProfiles,
          customFields: customFields as Prisma.InputJsonValue,
          notes: notes || null,
          email,
          emailNormalized,
          phone,
          phoneNormalized,
          whatsapp,
          whatsappNormalized,
          website,
          domain,
          contactPerson,
          companyName,
          industry,
          businessLocation,
          companySize,
          ...(budgetAllowed ? { estimatedBudget, budgetCurrency } : {}),
          nextFollowUpAt: earliestPending?.dueAt ?? primary.nextFollowUpAt,
        },
        include: { stage: true },
      });

      await recordActivity(tx, {
        organizationId,
        leadId: primary.id,
        type: 'merge',
        title: `Merged ${duplicates.length} duplicate lead(s) into this lead`,
        actorUserId: auth.user.id,
        metadata: {
          primaryLeadId: primary.id,
          mergedLeads: duplicates.map((d) => ({ id: d.id, name: d.name, companyName: d.companyName })),
        },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.lead.merged',
        resourceType: 'lead',
        resourceId: primary.id,
        beforeState: { primaryId: primary.id },
        afterState: { primaryId: primary.id, mergedLeadIds: duplicates.map((d) => d.id) },
      });
      return updatedPrimary;
    });
    return this.getOne(auth, merged.id);
  }

  // -------------------------------------------------------------------------
  // Timeline activities
  // -------------------------------------------------------------------------

  async addActivity(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    leadId: string,
    input: ActivityEntryInput,
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const lead = await tx.lead.findFirst({ where: { id: leadId, organizationId, deletedAt: null } });
      if (!lead) throw new NotFoundError('Lead not found');
      assertLeadAccess(auth, lead);
      if (lead.mergedIntoId) throw new ConflictError('Merged leads cannot receive new activity');
      const occurredAt = parseOptionalDate(input.occurredAt) ?? new Date();
      const defaultTitle: Record<ActivityEntryInput['type'], string> = {
        note: 'Note added',
        internal_comment: 'Internal comment added',
        follow_up: 'Follow-up logged',
        proposal: 'Proposal activity',
        phone_call: 'Phone call logged',
        email: 'Email activity logged',
        whatsapp: 'WhatsApp activity logged',
        meeting: 'Meeting logged',
        ai_summary: 'AI-assisted summary',
      };
      const activity = await recordActivity(tx, {
        organizationId,
        leadId: lead.id,
        type: input.type,
        title: input.title?.trim() || defaultTitle[input.type],
        description: input.description?.trim() || null,
        actorUserId: auth.user.id,
        channel: input.channel ?? (input.type === 'email' ? 'email' : input.type === 'whatsapp' ? 'whatsapp' : input.type === 'phone_call' ? 'phone' : input.type === 'meeting' ? 'meeting' : null),
        outcome: input.outcome?.trim() || null,
        occurredAt,
      });
      if (CONTACT_ACTIVITY_TYPES.has(input.type)) {
        if (!lead.lastContactedAt || occurredAt > lead.lastContactedAt) {
          await tx.lead.update({
            where: { id: lead.id },
            data: { lastContactedAt: occurredAt },
          });
        }
      }
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'crm.lead.activity_logged',
        aggregateType: 'lead',
        aggregateId: lead.id,
        payload: { leadId: lead.id, activityId: activity.id, type: input.type },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.lead.activity_created',
        resourceType: 'lead_activity',
        resourceId: activity.id,
        afterState: { leadId: lead.id, type: input.type, title: input.title ?? null },
      });
      const created = await tx.leadActivity.findUniqueOrThrow({ where: { id: activity.id } });
      return created;
    });
  }

  async listActivities(
    auth: AuthContext,
    query: {
      leadId?: string;
      types?: string[];
      actorUserId?: string;
      channel?: string;
      search?: string;
      from?: string;
      to?: string;
      page: number;
      pageSize: number;
    },
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const visibility = leadVisibilityWhere(auth);
      const where: Prisma.LeadActivityWhereInput = {
        organizationId,
        AND: [
          { lead: { is: { organizationId, deletedAt: null, ...visibility } } },
          query.leadId ? { leadId: query.leadId } : {},
          query.types && query.types.length > 0 ? { type: { in: query.types as never[] } } : {},
          query.actorUserId ? { actorUserId: query.actorUserId } : {},
          query.channel ? { channel: query.channel as never } : {},
          query.search
            ? {
                OR: [
                  { title: { contains: query.search, mode: 'insensitive' } },
                  { description: { contains: query.search, mode: 'insensitive' } },
                  { lead: { is: { name: { contains: query.search, mode: 'insensitive' } } } },
                ],
              }
            : {},
          query.from && !Number.isNaN(new Date(query.from).getTime()) ? { occurredAt: { gte: new Date(query.from) } } : {},
          query.to && !Number.isNaN(new Date(query.to).getTime()) ? { occurredAt: { lte: new Date(query.to) } } : {},
        ],
      };
      const { skip, take } = parsePagination(query.page, query.pageSize);
      const [total, items] = await Promise.all([
        tx.leadActivity.count({ where }),
        tx.leadActivity.findMany({
          where,
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          skip,
          take,
          include: { lead: { select: { id: true, name: true, companyName: true } } },
        }),
      ]);
      const names = await resolveUserNames(tx, items.map((item) => item.actorUserId));
      return paginated(
        items.map((item) => ({
          ...item,
          leadName: item.lead?.name ?? null,
          lead: undefined,
          actorName: item.actorUserId ? names.get(item.actorUserId) ?? null : null,
        })),
        total,
        query.page,
        query.pageSize,
      );
    });
  }

  // -------------------------------------------------------------------------
  // Attachments (protected local storage)
  // -------------------------------------------------------------------------

  private uploadRoot(): string {
    return resolve(process.env.UPLOAD_DIR || join(process.cwd(), '.uploads'));
  }

  async uploadAttachment(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    leadId: string,
    input: { fileName: string; mimeType: string; contentBase64: string },
  ) {
    const cleanName = input.fileName.replace(/[\\/\p{Cc}]/gu, '_').trim().slice(0, 200);
    if (!cleanName) throw new ValidationError('fileName is required', [{ path: 'fileName', message: 'Required' }]);
    const mimeType = input.mimeType.trim().toLowerCase().split(';')[0]?.trim() ?? '';
    const extension = ATTACHMENT_TYPES.get(mimeType);
    if (!extension) {
      throw new ValidationError('Unsupported attachment type', [
        { path: 'mimeType', message: 'Allowed: PDF, images, text/CSV, Office documents and ZIP' },
      ]);
    }
    const base64 = input.contentBase64.replace(/^data:[^;]+;base64,/, '');
    let buffer: Buffer;
    try {
      buffer = Buffer.from(base64, 'base64');
    } catch {
      throw new ValidationError('Invalid file content', [{ path: 'contentBase64', message: 'Must be base64 encoded' }]);
    }
    if (buffer.length === 0) {
      throw new ValidationError('File is empty', [{ path: 'contentBase64', message: 'File is empty' }]);
    }
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      throw new ValidationError(`File exceeds the ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB limit`, [
        { path: 'contentBase64', message: 'File too large' },
      ]);
    }

    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const lead = await tx.lead.findFirst({ where: { id: leadId, organizationId, deletedAt: null } });
      if (!lead) throw new NotFoundError('Lead not found');
      assertLeadAccess(auth, lead);
      if (lead.mergedIntoId) throw new ConflictError('Merged leads cannot receive attachments');
      const storageKey = `${organizationId}/${randomUUID()}${extension}`;
      const target = join(this.uploadRoot(), storageKey);
      await mkdir(join(this.uploadRoot(), organizationId), { recursive: true });
      await writeFile(target, buffer);
      try {
        const attachment = await tx.leadAttachment.create({
          data: {
            organizationId,
            leadId: lead.id,
            fileName: cleanName,
            mimeType,
            sizeBytes: buffer.length,
            storageKey,
            uploadedBy: auth.user.id,
          },
        });
        const activity = await recordActivity(tx, {
          organizationId,
          leadId: lead.id,
          type: 'attachment',
          title: `Attachment uploaded: ${cleanName}`,
          actorUserId: auth.user.id,
          metadata: { attachmentId: attachment.id, fileName: cleanName, sizeBytes: buffer.length },
        });
        await tx.leadAttachment.update({ where: { id: attachment.id }, data: { activityId: activity.id } });
        await recordAudit(this.audit, tx, auth, meta, {
          action: 'crm.lead.attachment_uploaded',
          resourceType: 'lead_attachment',
          resourceId: attachment.id,
          metadata: { leadId: lead.id, fileName: cleanName, sizeBytes: buffer.length },
        });
        return { ...attachment, activityId: activity.id };
      } catch (error) {
        await unlink(target).catch(() => undefined);
        throw error;
      }
    });
  }

  async getAttachment(auth: AuthContext, attachmentId: string) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const attachment = await tx.leadAttachment.findFirst({
        where: { id: attachmentId, organizationId },
        include: { lead: { select: { assignedToUserId: true, ownerUserId: true, createdBy: true, discoveredBy: true } } },
      });
      if (!attachment) throw new NotFoundError('Attachment not found');
      assertLeadAccess(auth, attachment.lead);
      const filePath = join(this.uploadRoot(), attachment.storageKey);
      const content = await readFile(filePath).catch(() => null);
      if (!content) throw new NotFoundError('Attachment file is missing from storage');
      return { attachment, content };
    });
  }

  async deleteAttachment(auth: AuthContext, meta: RequestMeta | undefined, attachmentId: string) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const attachment = await tx.leadAttachment.findFirst({
        where: { id: attachmentId, organizationId },
        include: { lead: { select: { assignedToUserId: true, ownerUserId: true, createdBy: true, discoveredBy: true } } },
      });
      if (!attachment) throw new NotFoundError('Attachment not found');
      assertLeadAccess(auth, attachment.lead);
      if (attachment.uploadedBy !== auth.user.id && !canManageLeads(auth)) {
        throw new ForbiddenError('Only the uploader or a manager can delete this attachment');
      }
      await tx.leadAttachment.delete({ where: { id: attachment.id } });
      await unlink(join(this.uploadRoot(), attachment.storageKey)).catch(() => undefined);
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.lead.attachment_deleted',
        resourceType: 'lead_attachment',
        resourceId: attachment.id,
        beforeState: { leadId: attachment.leadId, fileName: attachment.fileName },
      });
      return { deleted: true };
    });
  }

  // -------------------------------------------------------------------------
  // Export
  // -------------------------------------------------------------------------

  async exportRows(auth: AuthContext, query: LeadListQuery): Promise<{
    headers: string[];
    rows: Array<Record<string, string | number | null>>;
  }> {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const where = this.buildWhere(auth, organizationId, query);
      const budgetAllowed = canSeeBudget(auth);
      const leads = await tx.lead.findMany({
        where,
        orderBy: this.orderBy(query),
        take: 5000,
        include: { stage: true },
      });
      const names = await resolveUserNames(tx, [
        ...leads.map((lead) => lead.assignedToUserId),
        ...leads.map((lead) => lead.ownerUserId),
      ]);
      const headers = [
        'id',
        'name',
        'companyName',
        'contactPerson',
        'email',
        'phone',
        'whatsapp',
        'website',
        'industry',
        'businessLocation',
        'companySize',
        'requiredServices',
        'source',
        'priority',
        'stage',
        'prospectingStage',
        'assignedTo',
        'owner',
        'statusCreatedAt',
        'lastContactedAt',
        'nextFollowUpAt',
        'tags',
        'notes',
        'archivedAt',
      ];
      if (budgetAllowed) {
        headers.push('estimatedBudget', 'budgetCurrency');
      }
      const rows = leads.map((lead) => {
        const row: Record<string, string | number | null> = {
          id: lead.id,
          name: lead.name,
          companyName: lead.companyName,
          contactPerson: lead.contactPerson,
          email: lead.email,
          phone: lead.phone,
          whatsapp: lead.whatsapp,
          website: lead.website,
          industry: lead.industry,
          businessLocation: lead.businessLocation,
          companySize: lead.companySize,
          requiredServices: (Array.isArray(lead.requiredServices) ? (lead.requiredServices as string[]) : []).join('; '),
          source: lead.source,
          priority: lead.priority,
          stage: lead.stage?.name ?? '',
          prospectingStage: lead.prospectingStage,
          assignedTo: lead.assignedToUserId ? names.get(lead.assignedToUserId) ?? '' : '',
          owner: lead.ownerUserId ? names.get(lead.ownerUserId) ?? '' : '',
          statusCreatedAt: lead.createdAt.toISOString(),
          lastContactedAt: lead.lastContactedAt ? lead.lastContactedAt.toISOString() : '',
          nextFollowUpAt: lead.nextFollowUpAt ? lead.nextFollowUpAt.toISOString() : '',
          tags: lead.tags.join('; '),
          notes: lead.notes,
          archivedAt: lead.archivedAt ? lead.archivedAt.toISOString() : '',
        };
        if (budgetAllowed) {
          row.estimatedBudget = lead.estimatedBudget !== null ? String(lead.estimatedBudget) : '';
          row.budgetCurrency = lead.budgetCurrency;
        }
        return row;
      });
      return { headers, rows };
    });
  }
}

export type { LeadActivity, LeadCustomField, FieldValidationIssue };
export { hasPermission, requireOrganizationId };
