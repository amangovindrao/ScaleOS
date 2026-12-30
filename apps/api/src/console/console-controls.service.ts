import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type TenantTransaction } from '@scaleos/database';
import {
  ConflictError,
  NotFoundError,
  PreconditionFailedError,
  ValidationError,
} from '@scaleos/shared';
import { FEATURE_CATALOG } from '@scaleos/types';
import { resolveFeature } from '../features/feature.service';
import { ConsoleDatabase, lockFor } from './console-db';
import type { OwnerContext, OwnerRequestMeta } from './console.types';
import { OwnerAuditService } from './owner-audit.service';

export interface Actor {
  owner: OwnerContext;
  meta: OwnerRequestMeta;
}

export interface FeatureSetting {
  enabled?: boolean;
  limitValue?: number | null;
  reason?: string;
}

export interface WorkspaceQuery {
  q?: string;
  status?: 'pending' | 'active' | 'suspended' | 'archived';
  page: number;
  pageSize: number;
}

interface FeatureRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  category: string;
  kind: string;
  defaultEnabled: boolean;
  globalEnabled: boolean;
  globalChangedAt: Date | null;
  globalChangeReason: string | null;
}

interface WorkspaceRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  workspaceType: string;
  createdAt: Date;
}

interface SubscriptionRow {
  id: string;
  organizationId: string;
  planId: string;
  status: string;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
}

interface Setting {
  enabled: boolean;
  limitValue: number | null;
}

/** Only catalogue keys are enforced by the API; older keys left in the table are ignored. */
const KNOWN_KEYS = FEATURE_CATALOG.map((feature) => feature.key as string);

/** Same statuses FeatureService honours when it resolves a workspace's plan. */
const LIVE_SUBSCRIPTION = Prisma.sql`status IN ('trialing', 'active', 'past_due')`;

const FEATURE_COLUMNS = Prisma.sql`id::text AS id, key, name, description, category, kind,
  default_enabled AS "defaultEnabled", global_enabled AS "globalEnabled",
  global_changed_at AS "globalChangedAt", global_change_reason AS "globalChangeReason"`;

const WORKSPACE_COLUMNS = Prisma.sql`id::text AS id, name, slug, status::text AS status,
  workspace_type::text AS "workspaceType", created_at AS "createdAt"`;

const SUBSCRIPTION_COLUMNS = Prisma.sql`id::text AS id, organization_id::text AS "organizationId",
  plan_id::text AS "planId", status::text AS status, trial_ends_at AS "trialEndsAt",
  current_period_end AS "currentPeriodEnd"`;

function invalid(path: string, message: string): ValidationError {
  return new ValidationError(message, [{ path, message }]);
}

/**
 * Flags take `enabled`. Limits take `limitValue` (null = unlimited) and stay enabled, because a
 * disabled limit is not enforced at all.
 */
function settingFor(feature: FeatureRow, input: FeatureSetting): Setting {
  if (feature.kind === 'limit') {
    if (input.limitValue === undefined) {
      throw invalid('limitValue', 'Enter a limit, or null for unlimited.');
    }
    if (input.enabled === false) {
      throw invalid('enabled', 'A limit cannot be switched off. Set it to unlimited instead.');
    }
    return { enabled: true, limitValue: input.limitValue };
  }
  if (input.enabled === undefined) throw invalid('enabled', 'Choose on or off.');
  if (input.limitValue !== undefined && input.limitValue !== null) {
    throw invalid('limitValue', 'Only limits accept a limit value.');
  }
  return { enabled: input.enabled, limitValue: null };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Feature, plan and workspace controls. Raw SQL names only the columns granted to the console
 * login. Every change and its owner audit event share one transaction.
 */
@Injectable()
export class ConsoleControlsService {
  constructor(
    @Inject(ConsoleDatabase) private readonly db: ConsoleDatabase,
    @Inject(OwnerAuditService) private readonly audit: OwnerAuditService,
  ) {}

  // ---------------------------------------------------------------- global features

  async listFeatures() {
    return { items: await this.db.run((tx) => this.catalog(tx)) };
  }

  async setGlobalFeature(actor: Actor, key: string, input: { enabled: boolean; reason: string }) {
    return this.db.run(async (tx) => {
      const feature = await this.feature(tx, key, true);
      const [updated] = await tx.$queryRaw<FeatureRow[]>`
        UPDATE features
        SET global_enabled = ${input.enabled}, global_changed_at = now(),
            global_change_reason = ${input.reason}, updated_at = now()
        WHERE id = ${feature.id}::uuid
        RETURNING ${FEATURE_COLUMNS}`;
      await this.record(tx, actor, 'feature.global_changed', 'feature', key, {
        before: feature.globalEnabled,
        after: input.enabled,
        reason: input.reason,
      });
      return { feature: updated };
    });
  }

  // ---------------------------------------------------------------- plans

  async listPlans() {
    return this.db.run(async (tx) => {
      const catalog = await this.catalog(tx);
      const plans = await tx.plan.findMany({
        orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
        select: {
          id: true,
          key: true,
          name: true,
          description: true,
          priceMonthly: true,
          currency: true,
          isActive: true,
          trialDays: true,
          audience: true,
          planFeatures: { select: { featureId: true, enabled: true, limitValue: true } },
        },
      });
      const counts = await tx.$queryRaw<Array<{ planId: string; count: number }>>`
        SELECT plan_id::text AS "planId", count(DISTINCT organization_id)::int AS count
        FROM organization_subscriptions WHERE ${LIVE_SUBSCRIPTION} GROUP BY plan_id`;
      const countByPlan = new Map(counts.map((row) => [row.planId, row.count]));
      return {
        items: plans.map(({ planFeatures, priceMonthly, ...plan }) => {
          const byFeature = new Map(planFeatures.map((row) => [row.featureId, row]));
          return {
            ...plan,
            priceMonthly: priceMonthly.toString(),
            workspaces: countByPlan.get(plan.id) ?? 0,
            features: catalog.map((feature) => {
              const row = byFeature.get(feature.id);
              return {
                key: feature.key,
                name: feature.name,
                category: feature.category,
                kind: feature.kind,
                globalEnabled: feature.globalEnabled,
                configured: Boolean(row),
                enabled: row?.enabled ?? feature.defaultEnabled,
                limitValue: row?.limitValue ?? null,
              };
            }),
          };
        }),
      };
    });
  }

  async setPlanFeature(actor: Actor, planId: string, key: string, input: FeatureSetting) {
    return this.db.run(async (tx) => {
      const plan = await tx.plan.findUnique({ where: { id: planId }, select: { key: true } });
      if (!plan) throw new NotFoundError('Plan not found');
      const feature = await this.feature(tx, key);
      const next = settingFor(feature, input);
      const [before] = await tx.$queryRaw<Setting[]>`
        SELECT enabled, limit_value AS "limitValue" FROM plan_features
        WHERE plan_id = ${planId}::uuid AND feature_id = ${feature.id}::uuid FOR UPDATE`;
      if (!before) {
        throw new PreconditionFailedError(
          'This plan has no entry for that feature. Run the database seed to add missing entries.',
        );
      }
      await tx.$executeRaw`
        UPDATE plan_features SET enabled = ${next.enabled}, limit_value = ${next.limitValue}::int
        WHERE plan_id = ${planId}::uuid AND feature_id = ${feature.id}::uuid`;
      await this.record(tx, actor, 'plan.feature_changed', 'plan', plan.key, {
        feature: key,
        before,
        after: next,
        reason: input.reason ?? null,
      });
      return { planId, key, ...next };
    });
  }

  // ---------------------------------------------------------------- workspaces

  async listWorkspaces(query: WorkspaceQuery) {
    const filters: Prisma.Sql[] = [Prisma.sql`deleted_at IS NULL`];
    if (query.status) filters.push(Prisma.sql`status::text = ${query.status}`);
    if (query.q) {
      const pattern = `%${escapeLike(query.q)}%`;
      filters.push(Prisma.sql`(name ILIKE ${pattern} OR slug ILIKE ${pattern})`);
    }
    const where = Prisma.join(filters, ' AND ');
    return this.db.run(async (tx) => {
      const [total] = await tx.$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int AS count FROM organizations WHERE ${where}`;
      const rows = await tx.$queryRaw<WorkspaceRow[]>`
        SELECT ${WORKSPACE_COLUMNS} FROM organizations WHERE ${where}
        ORDER BY created_at DESC, id DESC
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`;
      const ids = rows.map((row) => row.id);
      const subscriptions = ids.length
        ? await tx.$queryRaw<SubscriptionRow[]>`
            SELECT DISTINCT ON (organization_id) ${SUBSCRIPTION_COLUMNS}
            FROM organization_subscriptions
            WHERE organization_id = ANY(${ids}::uuid[]) AND ${LIVE_SUBSCRIPTION}
            ORDER BY organization_id, created_at DESC`
        : [];
      const seats = ids.length
        ? await tx.$queryRaw<Array<{ organizationId: string; count: number }>>`
            SELECT organization_id::text AS "organizationId", count(*)::int AS count
            FROM organization_memberships
            WHERE organization_id = ANY(${ids}::uuid[]) AND status = 'active'
              AND member_type = 'internal' AND deleted_at IS NULL
            GROUP BY organization_id`
        : [];
      const plans = await tx.plan.findMany({ select: { id: true, key: true, name: true } });
      const planById = new Map(plans.map((plan) => [plan.id, plan]));
      const subByOrg = new Map(subscriptions.map((row) => [row.organizationId, row]));
      const seatsByOrg = new Map(seats.map((row) => [row.organizationId, row.count]));
      return {
        items: rows.map((row) => {
          const subscription = subByOrg.get(row.id);
          return {
            ...row,
            plan: subscription ? (planById.get(subscription.planId) ?? null) : null,
            subscriptionStatus: subscription?.status ?? null,
            activeMembers: seatsByOrg.get(row.id) ?? 0,
          };
        }),
        total: total?.count ?? 0,
        page: query.page,
        pageSize: query.pageSize,
      };
    });
  }

  async getWorkspace(id: string) {
    return this.db.run(async (tx) => {
      const workspace = await this.workspace(tx, id);
      const subscription = await this.liveSubscription(tx, id);
      const plan = subscription
        ? await tx.plan.findUnique({
            where: { id: subscription.planId },
            select: { id: true, key: true, name: true },
          })
        : null;
      const [usage] = await tx.$queryRaw<
        Array<{ activeMembers: number; activeProjects: number; activeClients: number }>
      >`
        SELECT
          (SELECT count(*)::int FROM organization_memberships WHERE organization_id = ${id}::uuid
            AND status = 'active' AND member_type = 'internal' AND deleted_at IS NULL) AS "activeMembers",
          (SELECT count(*)::int FROM projects WHERE organization_id = ${id}::uuid
            AND archived_at IS NULL) AS "activeProjects",
          (SELECT count(*)::int FROM clients WHERE organization_id = ${id}::uuid
            AND archived_at IS NULL AND deleted_at IS NULL) AS "activeClients"`;
      const catalog = await this.catalog(tx);
      const planRows = subscription
        ? await tx.planFeature.findMany({
            where: { planId: subscription.planId },
            select: { featureId: true, enabled: true, limitValue: true },
          })
        : [];
      const overrides = await tx.organizationFeatureEntitlement.findMany({
        where: { organizationId: id, source: 'override' },
        select: { featureId: true, enabled: true, limitValue: true, expiresAt: true },
      });
      const planByFeature = new Map(planRows.map(({ featureId, ...row }) => [featureId, row]));
      const overrideByFeature = new Map(overrides.map(({ featureId, ...row }) => [featureId, row]));
      const now = new Date();
      return {
        workspace,
        subscription: subscription
          ? {
              status: subscription.status,
              trialEndsAt: subscription.trialEndsAt,
              currentPeriodEnd: subscription.currentPeriodEnd,
              plan,
            }
          : null,
        usage,
        features: catalog.map((feature) => {
          const planSetting = planByFeature.get(feature.id);
          const override = overrideByFeature.get(feature.id);
          return {
            key: feature.key,
            name: feature.name,
            category: feature.category,
            kind: feature.kind,
            effective: resolveFeature(feature, planSetting, override, now),
            plan: planSetting ?? null,
            override: override
              ? { ...override, expired: Boolean(override.expiresAt && override.expiresAt <= now) }
              : null,
          };
        }),
      };
    });
  }

  async setOverride(
    actor: Actor,
    id: string,
    key: string,
    input: FeatureSetting & { expiresAt?: string | null },
  ) {
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw invalid('expiresAt', 'The expiry must be in the future.');
    }
    return this.changeWorkspace(id, async (tx) => {
      const feature = await this.feature(tx, key);
      const next = settingFor(feature, input);
      const where = { organizationId_featureId: { organizationId: id, featureId: feature.id } };
      const before = await tx.organizationFeatureEntitlement.findUnique({
        where,
        select: { enabled: true, limitValue: true, expiresAt: true, source: true },
      });
      const data = { ...next, expiresAt, source: 'override' as const };
      await tx.organizationFeatureEntitlement.upsert({
        where,
        create: { organizationId: id, featureId: feature.id, ...data },
        update: data,
        select: { id: true },
      });
      await this.record(tx, actor, 'workspace.override_set', 'workspace', id, {
        feature: key,
        before,
        after: { ...next, expiresAt },
        reason: input.reason ?? null,
      });
      return { key, ...next, expiresAt };
    });
  }

  async removeOverride(actor: Actor, id: string, key: string) {
    return this.changeWorkspace(id, async (tx) => {
      const feature = await this.feature(tx, key);
      const where = { organizationId: id, featureId: feature.id, source: 'override' as const };
      const before = await tx.organizationFeatureEntitlement.findFirst({
        where,
        select: { enabled: true, limitValue: true, expiresAt: true },
      });
      if (!before) throw new NotFoundError('This workspace has no override for that feature');
      await tx.organizationFeatureEntitlement.deleteMany({ where });
      await this.record(tx, actor, 'workspace.override_removed', 'workspace', id, {
        feature: key,
        before,
      });
      return { key, removed: true };
    });
  }

  async assignPlan(actor: Actor, id: string, input: { planId: string; reason?: string }) {
    return this.changeWorkspace(id, async (tx) => {
      const plan = await tx.plan.findUnique({
        where: { id: input.planId },
        select: { id: true, key: true, isActive: true },
      });
      if (!plan || !plan.isActive) throw invalid('planId', 'Choose an active plan.');
      const subscription = await this.liveSubscription(tx, id);
      if (!subscription) {
        throw new PreconditionFailedError('This workspace has no live subscription to change.');
      }
      if (subscription.planId === plan.id) {
        throw new ConflictError('This workspace is already on that plan.');
      }
      const previous = await tx.plan.findUnique({
        where: { id: subscription.planId },
        select: { key: true },
      });
      await tx.$executeRaw`
        UPDATE organization_subscriptions SET plan_id = ${plan.id}::uuid, updated_at = now()
        WHERE id = ${subscription.id}::uuid`;
      await this.customerAudit(tx, id, {
        action: 'platform.subscription.updated',
        resourceType: 'organization_subscription',
        resourceId: subscription.id,
        before: { planId: subscription.planId, status: subscription.status },
        after: { planId: plan.id, status: subscription.status },
        reason: 'platform_plan_change',
      });
      await this.record(tx, actor, 'workspace.plan_changed', 'workspace', id, {
        before: previous?.key ?? subscription.planId,
        after: plan.key,
        reason: input.reason ?? null,
      });
      return { id, planId: plan.id, planKey: plan.key };
    });
  }

  async setSuspended(actor: Actor, id: string, suspend: boolean, reason: string) {
    const from = suspend ? 'active' : 'suspended';
    const to = suspend ? 'suspended' : 'active';
    return this.changeWorkspace(id, async (tx, workspace) => {
      if (workspace.status !== from) {
        throw new ConflictError(
          suspend
            ? 'Only an active workspace can be suspended.'
            : 'Only a suspended workspace can be restored.',
        );
      }
      await tx.$executeRaw`
        UPDATE organizations SET status = ${to}::organization_status, updated_at = now()
        WHERE id = ${id}::uuid`;
      // The customer sees the change; the owner's note, IP and browser stay in the owner log.
      await this.customerAudit(tx, id, {
        action: suspend ? 'platform.organization.suspended' : 'platform.organization.activated',
        resourceType: 'organization',
        resourceId: id,
        before: { status: from },
        after: { status: to },
        reason: suspend ? 'platform_suspension' : 'platform_activation',
      });
      await this.record(
        tx,
        actor,
        suspend ? 'workspace.suspended' : 'workspace.restored',
        'workspace',
        id,
        { before: from, after: to, reason },
      );
      return { id, status: to };
    });
  }

  async analytics() {
    return this.db.run(async (tx) => {
      const [totals] = await tx.$queryRaw<
        Array<{
          users: number;
          workspaces: number;
          activeWorkspaces: number;
          suspendedWorkspaces: number;
          members: number;
        }>
      >`
        SELECT
          (SELECT count(*)::int FROM users WHERE deleted_at IS NULL) AS users,
          (SELECT count(*)::int FROM organizations WHERE deleted_at IS NULL) AS workspaces,
          (SELECT count(*)::int FROM organizations WHERE deleted_at IS NULL AND status = 'active') AS "activeWorkspaces",
          (SELECT count(*)::int FROM organizations WHERE deleted_at IS NULL AND status = 'suspended') AS "suspendedWorkspaces",
          (SELECT count(*)::int FROM organization_memberships WHERE status = 'active' AND deleted_at IS NULL) AS members`;
      const signups = await tx.$queryRaw<Array<{ day: string; count: number }>>`
        SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::int AS count
        FROM users
        WHERE deleted_at IS NULL AND created_at >= now() - interval '30 days'
        GROUP BY 1
        ORDER BY 1`;
      return { ...totals, signups };
    });
  }

  async listAccounts(query: { q?: string; page: number; pageSize: number }) {
    return this.db.run(async (tx) => {
      const pattern = query.q ? `%${escapeLike(query.q)}%` : null;
      const [total] = pattern
        ? await tx.$queryRaw<Array<{ count: number }>>`
            SELECT count(*)::int AS count FROM users
            WHERE deleted_at IS NULL AND email ILIKE ${pattern}`
        : await tx.$queryRaw<Array<{ count: number }>>`
            SELECT count(*)::int AS count FROM users WHERE deleted_at IS NULL`;
      const rows = pattern
        ? await tx.$queryRaw<
            Array<{
              id: string;
              email: string;
              status: string;
              createdAt: Date;
              lastLoginAt: Date | null;
              firstName: string | null;
              lastName: string | null;
            }>
          >`
            SELECT u.id::text AS id, u.email, u.status::text AS status, u.created_at AS "createdAt",
              u.last_login_at AS "lastLoginAt", p.first_name AS "firstName", p.last_name AS "lastName"
            FROM users u
            LEFT JOIN user_profiles p ON p.user_id = u.id
            WHERE u.deleted_at IS NULL AND u.email ILIKE ${pattern}
            ORDER BY u.created_at DESC
            LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`
        : await tx.$queryRaw<
            Array<{
              id: string;
              email: string;
              status: string;
              createdAt: Date;
              lastLoginAt: Date | null;
              firstName: string | null;
              lastName: string | null;
            }>
          >`
            SELECT u.id::text AS id, u.email, u.status::text AS status, u.created_at AS "createdAt",
              u.last_login_at AS "lastLoginAt", p.first_name AS "firstName", p.last_name AS "lastName"
            FROM users u
            LEFT JOIN user_profiles p ON p.user_id = u.id
            WHERE u.deleted_at IS NULL
            ORDER BY u.created_at DESC
            LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`;
      return { items: rows, total: total?.count ?? 0, page: query.page, pageSize: query.pageSize };
    });
  }

  async setAccountStatus(
    actor: Actor,
    id: string,
    status: 'active' | 'suspended',
    reason: string,
  ) {
    return this.db.run(async (tx) => {
      const [user] = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT id::text AS id, status::text AS status FROM users
        WHERE id = ${id}::uuid AND deleted_at IS NULL`;
      if (!user) throw new NotFoundError();
      await tx.$executeRaw`
        UPDATE users SET status = ${status}::user_status, updated_at = now()
        WHERE id = ${id}::uuid`;
      await this.record(tx, actor, status === 'suspended' ? 'account.suspended' : 'account.restored', 'user', id, {
        before: user.status,
        after: status,
        reason,
      });
      return { id, status };
    });
  }

  // ---------------------------------------------------------------- internals

  private changeWorkspace<T>(
    id: string,
    fn: (tx: TenantTransaction, workspace: WorkspaceRow) => Promise<T>,
  ): Promise<T> {
    return this.db.run(async (tx) => {
      await lockFor(tx, `owner_console:workspace:${id.toLowerCase()}`);
      return fn(tx, await this.workspace(tx, id, true));
    });
  }

  private catalog(tx: TenantTransaction): Promise<FeatureRow[]> {
    return tx.$queryRaw<FeatureRow[]>`
      SELECT ${FEATURE_COLUMNS} FROM features WHERE key = ANY(${KNOWN_KEYS}::text[])
      ORDER BY kind, category, key`;
  }

  private async feature(tx: TenantTransaction, key: string, lock = false): Promise<FeatureRow> {
    if (!KNOWN_KEYS.includes(key)) throw new NotFoundError('Feature not found');
    const [feature] = await tx.$queryRaw<FeatureRow[]>`
      SELECT ${FEATURE_COLUMNS} FROM features WHERE key = ${key}
      ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
    if (!feature) throw new NotFoundError('Feature not found');
    return feature;
  }

  private async workspace(tx: TenantTransaction, id: string, lock = false): Promise<WorkspaceRow> {
    const [row] = await tx.$queryRaw<WorkspaceRow[]>`
      SELECT ${WORKSPACE_COLUMNS} FROM organizations
      WHERE id = ${id}::uuid AND deleted_at IS NULL ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`;
    if (!row) throw new NotFoundError('Workspace not found');
    return row;
  }

  private async liveSubscription(
    tx: TenantTransaction,
    id: string,
  ): Promise<SubscriptionRow | undefined> {
    const [row] = await tx.$queryRaw<SubscriptionRow[]>`
      SELECT ${SUBSCRIPTION_COLUMNS} FROM organization_subscriptions
      WHERE organization_id = ${id}::uuid AND ${LIVE_SUBSCRIPTION}
      ORDER BY created_at DESC LIMIT 1`;
    return row;
  }

  /** The console login may only INSERT into audit_events, so there is no RETURNING clause. */
  private async customerAudit(
    tx: TenantTransaction,
    organizationId: string,
    event: {
      action: string;
      resourceType: string;
      resourceId: string;
      before: Record<string, string>;
      after: Record<string, string>;
      reason: string;
    },
  ): Promise<void> {
    const metadata = { privilege: 'platform', reason: event.reason };
    await tx.$executeRaw`
      INSERT INTO audit_events
        (id, organization_id, actor_type, action, resource_type, resource_id, before_state, after_state, metadata)
      VALUES (${randomUUID()}::uuid, ${organizationId}::uuid, 'platform_admin'::actor_type,
        ${event.action}, ${event.resourceType}, ${event.resourceId},
        ${JSON.stringify(event.before)}::jsonb, ${JSON.stringify(event.after)}::jsonb,
        ${JSON.stringify(metadata)}::jsonb)`;
  }

  private record(
    tx: TenantTransaction,
    actor: Actor,
    action: string,
    targetType: string,
    targetId: string,
    details: Record<string, unknown>,
  ): Promise<string> {
    return this.audit.record(
      {
        ownerId: actor.owner.ownerId,
        action,
        targetType,
        targetId,
        details,
        ip: actor.meta.ip,
        userAgent: actor.meta.userAgent,
      },
      tx,
    );
  }
}
