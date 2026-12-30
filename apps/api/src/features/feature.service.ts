import { Inject, Injectable } from '@nestjs/common';
import { withTenant, type DatabaseClient, type TenantTransaction } from '@scaleos/database';
import { FeatureNotEntitledError, LimitReachedError } from '@scaleos/shared';
import { DB_CLIENT } from '../database/database.service';

export interface ResolvedFeature {
  key: string;
  kind: 'flag' | 'limit';
  enabled: boolean;
  /** null = unlimited (limits only). */
  limit: number | null;
  /** Which setting decided the result. */
  source: 'global_off' | 'workspace' | 'plan' | 'default';
}

interface CatalogRow {
  id: string;
  key: string;
  kind: string;
  defaultEnabled: boolean;
  globalEnabled: boolean;
}

/**
 * Pure resolution, in the order from dual_panel_plan_v2.md section 12:
 * global off > workspace override > plan > feature default.
 */
export function resolveFeature(
  feature: CatalogRow,
  plan: { enabled: boolean; limitValue: number | null } | undefined,
  override: { enabled: boolean; limitValue: number | null; expiresAt: Date | null } | undefined,
  now: Date,
): ResolvedFeature {
  const kind = feature.kind === 'limit' ? 'limit' : 'flag';
  if (!feature.globalEnabled)
    return {
      key: feature.key,
      kind,
      enabled: false,
      limit: kind === 'limit' ? 0 : null,
      source: 'global_off',
    };
  if (override && (!override.expiresAt || override.expiresAt > now)) {
    return {
      key: feature.key,
      kind,
      enabled: override.enabled,
      limit: override.limitValue,
      source: 'workspace',
    };
  }
  if (plan)
    return {
      key: feature.key,
      kind,
      enabled: plan.enabled,
      limit: plan.limitValue,
      source: 'plan',
    };
  return {
    key: feature.key,
    kind,
    enabled: feature.defaultEnabled,
    limit: null,
    source: 'default',
  };
}

const DEFAULT_TTL_MS = 10_000;

/**
 * Evaluates features for a workspace. Results are cached briefly per process
 * (FEATURE_CACHE_TTL_MS, default 10 s), so a change in the Owner Console takes effect within that time.
 */
@Injectable()
export class FeatureService {
  private readonly cache = new Map<
    string,
    { at: number; features: Map<string, ResolvedFeature> }
  >();
  private readonly ttlMs: number;

  constructor(@Inject(DB_CLIENT) private readonly db: DatabaseClient) {
    const configured = Number(process.env.FEATURE_CACHE_TTL_MS);
    this.ttlMs = Number.isFinite(configured) && configured >= 0 ? configured : DEFAULT_TTL_MS;
  }

  invalidate(organizationId?: string): void {
    if (organizationId) this.cache.delete(organizationId);
    else this.cache.clear();
  }

  async resolveAll(organizationId: string): Promise<Map<string, ResolvedFeature>> {
    const cached = this.cache.get(organizationId);
    if (cached && Date.now() - cached.at < this.ttlMs) return cached.features;
    const features = await withTenant(this.db, organizationId, (tx) =>
      this.load(tx, organizationId),
    );
    if (this.ttlMs > 0) this.cache.set(organizationId, { at: Date.now(), features });
    return features;
  }

  async resolve(organizationId: string, key: string): Promise<ResolvedFeature> {
    const all = await this.resolveAll(organizationId);
    return all.get(key) ?? { key, kind: 'flag', enabled: false, limit: null, source: 'default' };
  }

  /** Throws FEATURE_NOT_ENTITLED unless every key is enabled. Unknown keys are treated as off. */
  async assertEnabled(organizationId: string, keys: readonly string[]): Promise<void> {
    const all = await this.resolveAll(organizationId);
    for (const key of keys) {
      if (!all.get(key)?.enabled) throw new FeatureNotEntitledError(featureMessage(all.get(key)));
    }
  }

  /** Throws LIMIT_REACHED when adding `adding` more would exceed the limit. */
  async assertWithinLimit(
    organizationId: string,
    key: string,
    currentCount: number,
    adding = 1,
  ): Promise<void> {
    const resolved = await this.resolve(organizationId, key);
    if (resolved.kind !== 'limit' || resolved.limit === null) return;
    if (!resolved.enabled && resolved.source !== 'global_off') return;
    if (currentCount + adding > resolved.limit)
      throw new LimitReachedError(limitMessage(key, resolved.limit));
  }

  private async load(
    tx: TenantTransaction,
    organizationId: string,
  ): Promise<Map<string, ResolvedFeature>> {
    const [catalog, subscription, overrides] = await Promise.all([
      tx.feature.findMany({
        select: { id: true, key: true, kind: true, defaultEnabled: true, globalEnabled: true },
      }),
      tx.organizationSubscription.findFirst({
        where: { organizationId, status: { in: ['trialing', 'active', 'past_due'] } },
        orderBy: { createdAt: 'desc' },
        select: { planId: true },
      }),
      tx.organizationFeatureEntitlement.findMany({
        where: { organizationId, source: 'override' },
        select: { featureId: true, enabled: true, limitValue: true, expiresAt: true },
      }),
    ]);
    const planRows = subscription
      ? await tx.planFeature.findMany({
          where: { planId: subscription.planId },
          select: { featureId: true, enabled: true, limitValue: true },
        })
      : [];
    const planByFeature = new Map(planRows.map((row) => [row.featureId, row]));
    const overrideByFeature = new Map(overrides.map((row) => [row.featureId, row]));
    const now = new Date();
    const result = new Map<string, ResolvedFeature>();
    for (const feature of catalog) {
      result.set(
        feature.key,
        resolveFeature(
          feature,
          planByFeature.get(feature.id),
          overrideByFeature.get(feature.id),
          now,
        ),
      );
    }
    return result;
  }
}

function featureMessage(feature: ResolvedFeature | undefined): string {
  if (feature?.source === 'global_off') return 'This feature is temporarily unavailable.';
  return 'This feature is not included in your current plan.';
}

const LIMIT_LABELS: Record<string, string> = {
  'limit.seats': 'team members',
  'limit.active_clients': 'active clients',
  'limit.active_projects': 'active projects',
  'limit.storage_mb': 'MB of storage',
  'limit.ai_requests_monthly': 'AI requests this month',
  'limit.brad_requests_monthly': 'Brad requests this month',
};

function limitMessage(key: string, limit: number): string {
  return `Your plan allows ${limit} ${LIMIT_LABELS[key] ?? 'items'}. Upgrade or archive something to continue.`;
}
