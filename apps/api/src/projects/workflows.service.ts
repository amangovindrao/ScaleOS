import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient, Prisma, TenantTransaction } from '@scaleon/database';
import { ConflictError, ForbiddenError, NotFoundError } from '@scaleon/shared';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import { auditResource, emitOutboxEvent, withDeliveryTenant } from './projects-shared';
import { AuditService } from '../audit/audit.service';

export const WORKFLOW_EVENT_TYPES = [
  'project.created',
  'project.status_changed',
  'task.created',
  'task.assigned',
  'task.status_changed',
  'task.completed',
  'milestone.delayed',
  'deliverable.approved',
  'attendance.exception',
  'leave.requested',
  'leave.approved',
  'intern.progress_submitted',
  'certificate.requested',
] as const;

export const WORKFLOW_ACTION_TYPES = ['notify', 'mark_priority'] as const;

@Injectable()
export class WorkflowsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  listRules(auth: AuthContext) {
    return withDeliveryTenant(this.db, auth, (tx, organizationId) =>
      tx.workflowRule.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        include: { _count: { select: { runs: true } } },
      }),
    );
  }

  async createRule(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: {
      name: string;
      description?: string | null;
      eventType: string;
      conditions?: Record<string, unknown>;
      actionType: string;
      actionConfig?: Record<string, unknown>;
      isActive?: boolean;
    },
  ) {
    if (!auth.permissions.includes('automation.workflows.create')) {
      throw new ForbiddenError('You do not have permission to create workflow rules');
    }
    if (!(WORKFLOW_EVENT_TYPES as readonly string[]).includes(input.eventType)) {
      throw new ConflictError(`Unsupported workflow event type: ${input.eventType}`);
    }
    if (!(WORKFLOW_ACTION_TYPES as readonly string[]).includes(input.actionType)) {
      throw new ConflictError(`Unsupported workflow action type: ${input.actionType}`);
    }
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const rule = await tx.workflowRule.create({
        data: {
          organizationId,
          name: input.name.trim(),
          description: input.description ?? null,
          eventType: input.eventType,
          conditions: (input.conditions ?? {}) as Prisma.InputJsonValue,
          actionType: input.actionType,
          actionConfig: (input.actionConfig ?? {}) as Prisma.InputJsonValue,
          isActive: input.isActive ?? true,
          createdBy: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'workflow_rule.created',
        resourceType: 'workflow_rule',
        resourceId: rule.id,
        afterState: { eventType: rule.eventType, actionType: rule.actionType },
      });
      return rule;
    });
  }

  async toggleRule(auth: AuthContext, ruleId: string, isActive: boolean) {
    if (!auth.permissions.includes('automation.workflows.update')) {
      throw new ForbiddenError('You do not have permission to update workflow rules');
    }
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const rule = await tx.workflowRule.findFirst({ where: { id: ruleId, organizationId } });
      if (!rule) throw new NotFoundError('Workflow rule not found');
      return tx.workflowRule.update({ where: { id: ruleId }, data: { isActive } });
    });
  }

  listRuns(auth: AuthContext, ruleId?: string) {
    return withDeliveryTenant(this.db, auth, (tx, organizationId) =>
      tx.workflowRun.findMany({
        where: { organizationId, ...(ruleId ? { ruleId } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { rule: { select: { id: true, name: true, actionType: true } } },
      }),
    );
  }

  /**
   * Executes due pending runs with retry accounting. Each run is isolated so
   * one failing action never blocks the others.
   */
  async processPending(auth: AuthContext, limit = 25) {
    if (!auth.permissions.includes('automation.workflows.manage')) {
      throw new ForbiddenError('You do not have permission to process workflow runs');
    }
    return withDeliveryTenant(this.db, auth, async (tx, organizationId) => {
      const runs = await tx.workflowRun.findMany({
        where: { organizationId, status: 'pending', scheduledAt: { lte: new Date() } },
        orderBy: { scheduledAt: 'asc' },
        take: Math.min(Math.max(limit, 1), 100),
        include: { rule: true },
      });
      let succeeded = 0;
      let failed = 0;
      for (const run of runs) {
        const startedAt = new Date();
        try {
          const result = await this.executeAction(tx, organizationId, run.rule.actionType, run.rule.actionConfig, {
            eventType: run.eventType,
            entityType: run.entityType,
            entityId: run.entityId,
            ruleId: run.ruleId,
            runId: run.id,
          });
          await tx.workflowRun.update({
            where: { id: run.id },
            data: {
              status: 'success',
              attempts: run.attempts + 1,
              startedAt,
              finishedAt: new Date(),
              result: result as Prisma.InputJsonValue,
              lastError: null,
            },
          });
          succeeded += 1;
        } catch (error) {
          const attempts = run.attempts + 1;
          const exhausted = attempts >= run.maxAttempts;
          const backoffMinutes = Math.min(60, 2 ** attempts);
          await tx.workflowRun.update({
            where: { id: run.id },
            data: {
              status: exhausted ? 'failed' : 'pending',
              attempts,
              startedAt,
              finishedAt: new Date(),
              lastError: error instanceof Error ? error.message : 'Unknown workflow error',
              ...(exhausted ? {} : { scheduledAt: new Date(Date.now() + backoffMinutes * 60_000) }),
            },
          });
          failed += 1;
        }
      }
      return { processed: runs.length, succeeded, failed };
    });
  }

  private async executeAction(
    tx: TenantTransaction,
    organizationId: string,
    actionType: string,
    config: Prisma.JsonValue,
    context: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (actionType === 'notify') {
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'workflow.notification',
        aggregateType: 'workflow_run',
        aggregateId: String(context.runId),
        payload: { ...context, config },
      });
      return { notified: true };
    }
    if (actionType === 'mark_priority') {
      const taskId = typeof context.entityId === 'string' && context.entityType === 'task' ? context.entityId : null;
      if (!taskId) return { skipped: true, reason: 'Entity is not a task' };
      const priority =
        typeof config === 'object' && config !== null && !Array.isArray(config) && typeof config.priority === 'string'
          ? config.priority
          : 'high';
      await tx.task.updateMany({
        where: { id: taskId, organizationId },
        data: { priority: priority as 'low' | 'medium' | 'high' | 'urgent' },
      });
      return { updatedTaskId: taskId, priority };
    }
    throw new Error(`Unsupported workflow action type: ${actionType}`);
  }
}
