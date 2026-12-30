import { Inject, Injectable } from '@nestjs/common';
import { withTenant, type DatabaseClient, type Lead, type PipelineStage, type TenantTransaction } from '@scaleos/database';
import { AppError, ConflictError, NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  canSeeBudget,
  emitOutboxEvent,
  ensureDefaultPipelineStages,
  leadVisibilityWhere,
  paginated,
  parsePagination,
  recordActivity,
  recordAudit,
  requireOrganizationId,
  serializeBudget,
  withCrmTenant,
} from './crm-shared';

export interface TransitionOptions {
  note?: string | null;
  source?: string;
  actorUserId?: string;
  skipConversionCheck?: boolean;
}

export interface StageInput {
  name: string;
  description?: string | null;
  color?: string | null;
  sortOrder?: number;
  isWon?: boolean;
  isLost?: boolean;
  isActive?: boolean;
}

function slugifyStageKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'stage';
}

@Injectable()
export class PipelineService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async listStages(auth: AuthContext) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      await ensureDefaultPipelineStages(tx, organizationId);
      return tx.pipelineStage.findMany({
        where: { organizationId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    });
  }

  async createStage(auth: AuthContext, meta: RequestMeta | undefined, input: StageInput) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      await ensureDefaultPipelineStages(tx, organizationId);
      const baseKey = slugifyStageKey(input.name);
      let key = baseKey;
      for (let suffix = 2; ; suffix += 1) {
        const existing = await tx.pipelineStage.findUnique({
          where: { organizationId_key: { organizationId, key } },
          select: { id: true },
        });
        if (!existing) break;
        key = `${baseKey}_${suffix}`;
      }
      const last = await tx.pipelineStage.findFirst({
        where: { organizationId },
        orderBy: { sortOrder: 'desc' },
        select: { sortOrder: true },
      });
      const stage = await tx.pipelineStage.create({
        data: {
          organizationId,
          key,
          name: input.name.trim(),
          description: input.description?.trim() || null,
          color: input.color?.trim() || null,
          sortOrder: input.sortOrder ?? (last?.sortOrder ?? 0) + 10,
          isWon: Boolean(input.isWon),
          isLost: Boolean(input.isLost) && !input.isWon,
          isSystem: false,
        },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.pipeline_stage.created',
        resourceType: 'pipeline_stage',
        resourceId: stage.id,
        afterState: stage,
      });
      return stage;
    });
  }

  async updateStage(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    stageId: string,
    input: Partial<StageInput>,
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const stage = await tx.pipelineStage.findFirst({ where: { id: stageId, organizationId } });
      if (!stage) throw new NotFoundError('Pipeline stage not found');
      if (stage.isSystem && (input.isWon !== undefined || input.isLost !== undefined)) {
        throw new ValidationError('Won/lost flags on default stages cannot be changed');
      }
      const updated = await tx.pipelineStage.update({
        where: { id: stage.id },
        data: {
          name: input.name?.trim() ?? stage.name,
          description: input.description === undefined ? stage.description : input.description?.trim() || null,
          color: input.color === undefined ? stage.color : input.color?.trim() || null,
          sortOrder: input.sortOrder ?? stage.sortOrder,
          isWon: input.isWon ?? stage.isWon,
          isLost: input.isWon ? false : (input.isLost ?? stage.isLost),
          isActive: input.isActive ?? stage.isActive,
        },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.pipeline_stage.updated',
        resourceType: 'pipeline_stage',
        resourceId: stage.id,
        beforeState: stage,
        afterState: updated,
      });
      return updated;
    });
  }

  async reorderStages(auth: AuthContext, meta: RequestMeta | undefined, stageIds: string[]) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const stages = await tx.pipelineStage.findMany({ where: { organizationId } });
      const byId = new Map(stages.map((stage) => [stage.id, stage]));
      for (const id of stageIds) {
        if (!byId.has(id)) throw new ValidationError('One or more stages do not belong to this organization');
      }
      for (let index = 0; index < stageIds.length; index += 1) {
        const id = stageIds[index];
        if (!id) continue;
        await tx.pipelineStage.update({ where: { id }, data: { sortOrder: (index + 1) * 10 } });
      }
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.pipeline_stage.reordered',
        resourceType: 'pipeline_stage',
        afterState: { stageIds },
      });
      return tx.pipelineStage.findMany({
        where: { organizationId },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    });
  }

  async deactivateStage(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    stageId: string,
    reassignToStageId?: string,
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const stage = await tx.pipelineStage.findFirst({ where: { id: stageId, organizationId } });
      if (!stage) throw new NotFoundError('Pipeline stage not found');
      const activeStages = await tx.pipelineStage.count({
        where: { organizationId, isActive: true, id: { not: stage.id } },
      });
      const leadsInStage = await tx.lead.findMany({
        where: { organizationId, stageId: stage.id, deletedAt: null },
        select: {
          id: true,
          assignedToUserId: true,
          ownerUserId: true,
          createdBy: true,
          discoveredBy: true,
          qualifiedAt: true,
          convertedAt: true,
          convertedBy: true,
          stageId: true,
        },
      });
      if (activeStages === 0) {
        throw new ConflictError('At least one active pipeline stage is required');
      }
      if (leadsInStage.length > 0) {
        if (!reassignToStageId) {
          throw new ConflictError(
            `Stage "${stage.name}" still has ${leadsInStage.length} lead(s). Provide reassignToStageId to move them first.`,
          );
        }
        const target = await tx.pipelineStage.findFirst({
          where: { id: reassignToStageId, organizationId, isActive: true },
        });
        if (!target || target.id === stage.id) {
          throw new ValidationError('reassignToStageId must reference another active stage in this organization');
        }
        for (const lead of leadsInStage) {
          const fresh = await tx.lead.findUniqueOrThrow({ where: { id: lead.id } });
          await this.transitionLead(tx, auth, fresh, target, {
            source: 'stage_deactivation',
            note: `Stage "${stage.name}" was deactivated`,
            skipConversionCheck: true,
          });
        }
      }
      const updated = await tx.pipelineStage.update({
        where: { id: stage.id },
        data: { isActive: false },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'crm.pipeline_stage.deactivated',
        resourceType: 'pipeline_stage',
        resourceId: stage.id,
        beforeState: stage,
        afterState: updated,
      });
      return updated;
    });
  }

  /**
   * Moves a lead to a new stage inside the caller's transaction. Records stage
   * history, a timeline activity, an outbox event (for workflows) and enforces
   * the documented conversion requirements before a lead can enter a won stage.
   */
  async transitionLead(
    tx: TenantTransaction,
    auth: AuthContext,
    lead: Lead,
    targetStage: PipelineStage,
    options: TransitionOptions = {},
  ): Promise<{ lead: Lead; changed: boolean; stage: PipelineStage }> {
    if (lead.stageId === targetStage.id) {
      return { lead, changed: false, stage: targetStage };
    }
    const fromStage = await tx.pipelineStage.findUnique({ where: { id: lead.stageId } });
    const actorUserId = options.actorUserId ?? auth.user.id;

    if (targetStage.isWon && !options.skipConversionCheck) {
      const problems: Array<{ path: string; message: string }> = [];
      if (!lead.qualifiedAt) {
        problems.push({
          path: 'qualifiedAt',
          message: 'Lead must be qualified before it can be marked as won',
        });
      }
      const outreachCount = await tx.outreach.count({
        where: { organizationId: lead.organizationId, leadId: lead.id },
      });
      if (outreachCount === 0) {
        problems.push({
          path: 'outreach',
          message: 'At least one outreach attempt must be recorded before the lead can be marked as won',
        });
      }
      if (problems.length > 0) {
        throw new AppError(
          'PRECONDITION_FAILED',
          422,
          'Lead does not meet the conversion requirements',
          { details: problems },
        );
      }
    }

    const now = new Date();
    let qualifiedAt = lead.qualifiedAt;
    if (!qualifiedAt && (targetStage.key === 'qualified' || targetStage.isWon)) {
      qualifiedAt = now;
    }
    let convertedAt = lead.convertedAt;
    let convertedBy = lead.convertedBy;
    if (targetStage.isWon) {
      convertedAt = convertedAt ?? now;
      convertedBy = convertedBy ?? actorUserId;
    } else if (fromStage?.isWon) {
      convertedAt = null;
      convertedBy = null;
    }

    const updated = await tx.lead.update({
      where: { id: lead.id },
      data: {
        stageId: targetStage.id,
        qualifiedAt,
        convertedAt,
        convertedBy,
      },
    });

    await tx.leadStageHistory.create({
      data: {
        organizationId: lead.organizationId,
        leadId: lead.id,
        fromStageId: lead.stageId,
        toStageId: targetStage.id,
        changedBy: actorUserId,
        note: options.note ?? null,
        source: options.source ?? 'manual',
      },
    });

    await recordActivity(tx, {
      organizationId: lead.organizationId,
      leadId: lead.id,
      type: 'status_change',
      title: `Stage changed from ${fromStage?.name ?? 'Unknown'} to ${targetStage.name}`,
      description: options.note ?? null,
      actorUserId,
      metadata: {
        fromStageId: lead.stageId,
        fromStageName: fromStage?.name ?? null,
        toStageId: targetStage.id,
        toStageName: targetStage.name,
        source: options.source ?? 'manual',
      },
    });

    await emitOutboxEvent(tx, {
      organizationId: lead.organizationId,
      eventType: 'crm.lead.stage_changed',
      aggregateType: 'lead',
      aggregateId: lead.id,
      payload: {
        leadId: lead.id,
        fromStageId: lead.stageId,
        toStageId: targetStage.id,
        changedBy: actorUserId,
        source: options.source ?? 'manual',
      },
    });

    return { lead: updated, changed: true, stage: targetStage };
  }

  async board(
    auth: AuthContext,
    query: {
      search?: string;
      assignedToUserId?: string;
      departmentId?: string;
      priority?: string;
      perStageLimit?: number;
    },
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      await ensureDefaultPipelineStages(tx, organizationId);
      const stages = await tx.pipelineStage.findMany({
        where: { organizationId, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      const visibility = leadVisibilityWhere(auth);
      const budgetAllowed = canSeeBudget(auth);
      const perStage = Math.min(Math.max(query.perStageLimit ?? 50, 1), 100);
      const baseWhere = {
        organizationId,
        deletedAt: null,
        archivedAt: null,
        mergedIntoId: null,
        AND: [
          visibility,
          query.assignedToUserId ? { assignedToUserId: query.assignedToUserId } : {},
          query.departmentId ? { departmentId: query.departmentId } : {},
          query.priority ? { priority: query.priority as Lead['priority'] } : {},
          query.search
            ? {
                OR: [
                  { name: { contains: query.search, mode: 'insensitive' as const } },
                  { companyName: { contains: query.search, mode: 'insensitive' as const } },
                  { email: { contains: query.search, mode: 'insensitive' as const } },
                  { phone: { contains: query.search, mode: 'insensitive' as const } },
                ],
              }
            : {},
        ],
      };
      const counts = await tx.lead.groupBy({
        by: ['stageId'],
        where: baseWhere,
        _count: { _all: true },
      });
      const countMap = new Map(counts.map((row) => [row.stageId, row._count._all]));
      const columns = [];
      for (const stage of stages) {
        const leads = await tx.lead.findMany({
          where: { ...baseWhere, stageId: stage.id },
          orderBy: [{ updatedAt: 'desc' }],
          take: perStage,
          select: {
            id: true,
            name: true,
            companyName: true,
            contactPerson: true,
            email: true,
            phone: true,
            priority: true,
            source: true,
            assignedToUserId: true,
            ownerUserId: true,
            estimatedBudget: true,
            budgetCurrency: true,
            nextFollowUpAt: true,
            lastContactedAt: true,
            tags: true,
            updatedAt: true,
            createdAt: true,
            stageId: true,
            prospectingStage: true,
          },
        });
        columns.push({
          stage,
          total: countMap.get(stage.id) ?? 0,
          leads: leads.map((lead) => {
            const { estimatedBudget, budgetCurrency, ...rest } = lead;
            return {
              ...rest,
              ...serializeBudget(estimatedBudget, budgetAllowed),
              budgetCurrency: budgetAllowed ? budgetCurrency : null,
            };
          }),
        });
      }
      return { columns };
    });
  }

  async listLeadsPage(
    auth: AuthContext,
    query: { page: number; pageSize: number },
  ) {
    return withCrmTenant(this.db, auth, async (tx, organizationId) => {
      const { skip, take } = parsePagination(query.page, query.pageSize);
      const where = { organizationId, deletedAt: null, AND: [leadVisibilityWhere(auth)] };
      const [total, items] = await Promise.all([
        tx.lead.count({ where }),
        tx.lead.findMany({ where, skip, take, orderBy: { createdAt: 'desc' } }),
      ]);
      return paginated(items, total, query.page, query.pageSize);
    });
  }
}

export function requireStage(stage: PipelineStage | null | undefined): PipelineStage {
  if (!stage) throw new NotFoundError('Pipeline stage not found');
  return stage;
}

export function resolveOrganizationId(auth: AuthContext): string {
  return requireOrganizationId(auth);
}

export async function runInTenant<T>(
  db: DatabaseClient,
  organizationId: string,
  fn: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  return withTenant(db, organizationId, fn);
}
