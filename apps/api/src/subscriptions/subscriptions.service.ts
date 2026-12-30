import { Inject, Injectable } from '@nestjs/common';
import { withPlatformAccess, withTenant, type DatabaseClient, type TenantTransaction } from '@scaleos/database';
import { ForbiddenError, NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import { FeatureService } from '../features/feature.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface EntitlementView {
  key: string;
  name: string;
  category: string;
  enabled: boolean;
  limitValue: number | null;
  source: string;
}

function organizationOf(auth: AuthContext): string {
  if (!auth.organizationId) throw new ForbiddenError('An active organization is required for this action');
  return auth.organizationId;
}

@Injectable()
export class SubscriptionsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
    private readonly audit: AuditService,
    private readonly features: FeatureService,
  ) {}

  private async loadSubscription(tx: TenantTransaction, organizationId: string) {
    return tx.organizationSubscription.findFirst({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      include: { plan: true },
    });
  }

  private async loadEntitlements(tx: TenantTransaction, organizationId: string, planId: string | null): Promise<EntitlementView[]> {
    const map = new Map<string, EntitlementView>();
    if (planId) {
      const planFeatures = await tx.planFeature.findMany({
        where: { planId },
        include: { feature: true },
      });
      for (const row of planFeatures) {
        map.set(row.feature.key, {
          key: row.feature.key,
          name: row.feature.name,
          category: row.feature.category,
          enabled: row.enabled,
          limitValue: row.limitValue,
          source: 'plan',
        });
      }
    }
    const now = new Date();
    const overrides = await tx.organizationFeatureEntitlement.findMany({
      where: {
        organizationId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      include: { feature: true },
    });
    for (const row of overrides) {
      map.set(row.feature.key, {
        key: row.feature.key,
        name: row.feature.name,
        category: row.feature.category,
        enabled: row.enabled,
        limitValue: row.limitValue,
        source: row.source,
      });
    }
    return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
  }

  async getCurrentSubscription(auth: AuthContext) {
    const organizationId = organizationOf(auth);
    return withTenant(this.db, organizationId, async (tx) => {
      const subscription = await this.loadSubscription(tx, organizationId);
      const entitlements = await this.loadEntitlements(tx, organizationId, subscription?.planId ?? null);
      return {
        subscription: subscription
          ? {
              id: subscription.id,
              status: subscription.status,
              trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
              currentPeriodStart: subscription.currentPeriodStart?.toISOString() ?? null,
              currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
              cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
              providerRef: subscription.providerRef,
              plan: {
                id: subscription.plan.id,
                key: subscription.plan.key,
                name: subscription.plan.name,
                description: subscription.plan.description,
                priceMonthly: subscription.plan.priceMonthly.toString(),
                currency: subscription.plan.currency,
                trialDays: subscription.plan.trialDays,
              },
            }
          : null,
        entitlements,
      };
    });
  }

  async getCurrentEntitlements(auth: AuthContext): Promise<{ entitlements: EntitlementView[] }> {
    // Same decision the API enforces (FeatureService), so the UI hides exactly what is blocked.
    const organizationId = organizationOf(auth);
    const [resolved, catalog] = await Promise.all([
      this.features.resolveAll(organizationId),
      withTenant(this.db, organizationId, (tx) => tx.feature.findMany({ select: { key: true, name: true, category: true } })),
    ]);
    const entitlements: EntitlementView[] = catalog
      .map((feature) => {
        const decision = resolved.get(feature.key);
        return {
          key: feature.key,
          name: feature.name,
          category: feature.category,
          enabled: decision?.enabled ?? false,
          limitValue: decision?.limit ?? null,
          source: decision?.source ?? 'default',
        };
      })
      .sort((a, b) => a.key.localeCompare(b.key));
    return { entitlements };
  }

  async listPlans() {
    return withPlatformAccess(this.platform, async (tx) => {
      const plans = await tx.plan.findMany({
        orderBy: [{ sortOrder: 'asc' }, { priceMonthly: 'asc' }],
        include: { planFeatures: { include: { feature: true } } },
      });
      return {
        plans: plans.map((plan) => ({
          id: plan.id,
          key: plan.key,
          name: plan.name,
          description: plan.description,
          priceMonthly: plan.priceMonthly.toString(),
          currency: plan.currency,
          isActive: plan.isActive,
          trialDays: plan.trialDays,
          sortOrder: plan.sortOrder,
          features: plan.planFeatures.map((row) => ({
            key: row.feature.key,
            name: row.feature.name,
            enabled: row.enabled,
            limitValue: row.limitValue,
          })),
        })),
      };
    });
  }

  async listSubscriptions(query: { page: number; pageSize: number; status?: string }) {
    return withPlatformAccess(this.platform, async (tx) => {
      const where = query.status
        ? { status: query.status as 'trialing' | 'active' | 'past_due' | 'cancelled' | 'suspended' }
        : {};
      const [rows, total] = await Promise.all([
        tx.organizationSubscription.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: { plan: { select: { key: true, name: true } } },
        }),
        tx.organizationSubscription.count({ where }),
      ]);
      const orgIds = [...new Set(rows.map((row) => row.organizationId))];
      const orgs = orgIds.length
        ? await tx.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true, slug: true } })
        : [];
      const orgMap = new Map(orgs.map((org) => [org.id, org]));
      return {
        items: rows.map((row) => ({
          id: row.id,
          organizationId: row.organizationId,
          organizationName: orgMap.get(row.organizationId)?.name ?? null,
          organizationSlug: orgMap.get(row.organizationId)?.slug ?? null,
          status: row.status,
          trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
          currentPeriodStart: row.currentPeriodStart?.toISOString() ?? null,
          currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
          planKey: row.plan.key,
          planName: row.plan.name,
          createdAt: row.createdAt.toISOString(),
        })),
        total,
        page: query.page,
        pageSize: query.pageSize,
      };
    });
  }

  async updateOrganizationSubscription(
    auth: AuthContext,
    organizationId: string,
    input: {
      planId: string;
      status?: 'trialing' | 'active' | 'past_due' | 'cancelled' | 'suspended';
      trialEndsAt?: string | null;
      currentPeriodStart?: string | null;
      currentPeriodEnd?: string | null;
      providerRef?: string | null;
    },
    meta: RequestMeta,
  ) {
    if (!UUID_PATTERN.test(organizationId)) throw new NotFoundError('Organization not found');
    return withPlatformAccess(this.platform, async (tx) => {
      const organization = await tx.organization.findFirst({ where: { id: organizationId, deletedAt: null }, select: { id: true } });
      if (!organization) throw new NotFoundError('Organization not found');
      const plan = await tx.plan.findUnique({ where: { id: input.planId } });
      if (!plan || !plan.isActive) {
        throw new ValidationError('Plan not found', [{ path: 'planId', message: 'Choose an active plan' }]);
      }
      const existing = await this.loadSubscription(tx, organizationId);
      const now = new Date();
      const trialEndsAt =
        input.trialEndsAt !== undefined
          ? input.trialEndsAt ? new Date(input.trialEndsAt) : null
          : existing?.trialEndsAt ?? (plan.trialDays > 0 ? new Date(now.getTime() + plan.trialDays * 86_400_000) : null);
      const data = {
        planId: plan.id,
        status: input.status ?? existing?.status ?? (plan.trialDays > 0 ? ('trialing' as const) : ('active' as const)),
        trialEndsAt,
        ...(input.currentPeriodStart !== undefined
          ? { currentPeriodStart: input.currentPeriodStart ? new Date(input.currentPeriodStart) : null }
          : {}),
        ...(input.currentPeriodEnd !== undefined
          ? { currentPeriodEnd: input.currentPeriodEnd ? new Date(input.currentPeriodEnd) : null }
          : {}),
        ...(input.providerRef !== undefined ? { providerRef: input.providerRef } : {}),
      };
      const saved = existing
        ? await tx.organizationSubscription.update({ where: { id: existing.id }, data })
        : await tx.organizationSubscription.create({ data: { organizationId, ...data } });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'platform_admin',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'platform.subscription.updated',
        resourceType: 'organization_subscription',
        resourceId: saved.id,
        beforeState: existing ? { planId: existing.planId, status: existing.status, trialEndsAt: existing.trialEndsAt?.toISOString() ?? null } : null,
        afterState: { planId: saved.planId, status: saved.status, trialEndsAt: saved.trialEndsAt?.toISOString() ?? null },
      });
      return {
        subscription: {
          id: saved.id,
          organizationId,
          planId: saved.planId,
          status: saved.status,
          trialEndsAt: saved.trialEndsAt?.toISOString() ?? null,
          currentPeriodStart: saved.currentPeriodStart?.toISOString() ?? null,
          currentPeriodEnd: saved.currentPeriodEnd?.toISOString() ?? null,
          providerRef: saved.providerRef,
        },
      };
    });
  }
}
