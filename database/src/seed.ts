import {
  PLATFORM_ROLE_TEMPLATES,
  PERMISSIONS,
  expandRoleTemplate,
  type PermissionDefinition,
  type RoleTemplate,
} from '@scaleon/permissions';
import type { DatabaseClient } from './client';
import { FEATURE_CATALOG } from '@scaleon/types';
import { PLAN_CATALOG } from './plan-catalog';
import { SystemCatalog, type FeatureSeed } from './system-catalog';
import { asPlatformClient, withPlatformAccess, type TenantTransaction } from './tenant';

export interface SeedSummary {
  permissions: number;
  platformRoles: number;
  rolePermissions: number;
  features: number;
  plans: number;
  platformSettings: number;
}

export interface SeedOptions {
  permissions?: readonly PermissionDefinition[];
  platformRoles?: readonly RoleTemplate[];
  features?: readonly FeatureSeed[];
}

async function seedPermissions(
  tx: TenantTransaction,
  permissions: readonly PermissionDefinition[],
): Promise<Map<string, string>> {
  const idByKey = new Map<string, string>();
  for (const permission of permissions) {
    const data = {
      scope: permission.scope,
      domain: permission.domain,
      resource: permission.resource,
      action: permission.action,
      description: permission.description,
    };
    const row = await tx.permission.upsert({
      where: { key: permission.key },
      create: { key: permission.key, ...data },
      update: data,
      select: { id: true, key: true },
    });
    idByKey.set(row.key, row.id);
  }
  return idByKey;
}

async function seedPlatformRole(
  tx: TenantTransaction,
  template: RoleTemplate,
  permissionIds: ReadonlyMap<string, string>,
): Promise<number> {
  const existing = await tx.role.findFirst({
    where: {
      organizationId: null,
      scope: 'platform',
      key: template.key,
      deletedAt: null,
    },
    select: { id: true },
  });

  const roleData = {
    scope: template.scope,
    key: template.key,
    name: template.name,
    description: template.description,
    isSystem: true,
    isAssignable: true,
  };

  const role = existing
    ? await tx.role.update({ where: { id: existing.id }, data: roleData, select: { id: true } })
    : await tx.role.create({ data: { organizationId: null, ...roleData }, select: { id: true } });

  const desiredKeys = expandRoleTemplate(template);
  const desiredIds: string[] = [];
  for (const key of desiredKeys) {
    const permissionId = permissionIds.get(key);
    if (permissionId) {
      desiredIds.push(permissionId);
    }
  }

  await tx.rolePermission.deleteMany({
    where: { roleId: role.id, permissionId: { notIn: desiredIds } },
  });

  for (const permissionId of desiredIds) {
    await tx.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: role.id, permissionId } },
      create: { roleId: role.id, permissionId, organizationId: null },
      update: {},
    });
  }

  return desiredIds.length;
}

/**
 * Creates catalogue features and plans that are missing. Never overwrites a plan's feature settings
 * or a feature's global switch, because the Owner Console manages those after the first seed.
 */
async function seedFeaturesAndPlan(
  tx: TenantTransaction,
  features: readonly FeatureSeed[],
): Promise<{ features: number; plans: number }> {
  const featureIdByKey = new Map<string, string>();
  const catalog: Array<FeatureSeed & { kind: 'flag' | 'limit' }> = [
    ...features.map((feature) => ({ ...feature, kind: 'flag' as const })),
    ...FEATURE_CATALOG.map((feature) => ({
      key: feature.key,
      name: feature.name,
      description: feature.description,
      category: feature.category,
      defaultEnabled: false,
      kind: feature.kind,
    })),
  ];
  for (const feature of catalog) {
    const data = { name: feature.name, description: feature.description, category: feature.category, kind: feature.kind };
    const row = await tx.feature.upsert({
      where: { key: feature.key },
      create: { key: feature.key, ...data, defaultEnabled: feature.defaultEnabled },
      update: data,
      select: { id: true, key: true },
    });
    featureIdByKey.set(row.key, row.id);
  }

  for (const planSeed of PLAN_CATALOG) {
    const plan = await tx.plan.upsert({
      where: { key: planSeed.key },
      create: {
        key: planSeed.key,
        name: planSeed.name,
        description: planSeed.description,
        priceMonthly: planSeed.priceMonthly,
        currency: planSeed.currency,
        trialDays: planSeed.trialDays,
        sortOrder: planSeed.sortOrder,
        audience: planSeed.audience,
        isActive: planSeed.isActive,
      },
      update: { name: planSeed.name, description: planSeed.description, audience: planSeed.audience, isActive: planSeed.isActive },
      select: { id: true },
    });
    const existing = new Set(
      (await tx.planFeature.findMany({ where: { planId: plan.id }, select: { featureId: true } })).map((row) => row.featureId),
    );
    for (const planFeature of planSeed.features) {
      const featureId = featureIdByKey.get(planFeature.key);
      if (!featureId) throw new Error(`Plan ${planSeed.key} references unknown feature: ${planFeature.key}`);
      if (existing.has(featureId)) continue;
      await tx.planFeature.create({
        data: { planId: plan.id, featureId, enabled: planFeature.enabled, limitValue: planFeature.limitValue },
      });
    }
  }

  return { features: featureIdByKey.size, plans: PLAN_CATALOG.length };
}
async function seedPlatformSettings(tx: TenantTransaction): Promise<number> {
  for (const setting of SystemCatalog.platformSettings) {
    await tx.platformSetting.upsert({
      where: { key: setting.key },
      create: { key: setting.key, value: setting.value, description: setting.description },
      update: { value: setting.value, description: setting.description },
    });
  }
  return SystemCatalog.platformSettings.length;
}

/**
 * Idempotently seeds the global catalog: permissions, platform role templates,
 * features, the default plan and platform settings. Safe to run repeatedly.
 */
export async function seedDatabase(
  client: DatabaseClient,
  options: SeedOptions = {},
): Promise<SeedSummary> {
  const permissions = options.permissions ?? PERMISSIONS;
  const platformRoles = options.platformRoles ?? PLATFORM_ROLE_TEMPLATES;
  const features = options.features ?? SystemCatalog.features;

  // Seeds run as the owner login, which the migration makes a member of scaleon_rls_bypass.
  return withPlatformAccess(asPlatformClient(client), async (tx) => {
    const permissionIds = await seedPermissions(tx, permissions);

    let rolePermissions = 0;
    for (const template of platformRoles) {
      rolePermissions += await seedPlatformRole(tx, template, permissionIds);
    }

    const { features: featureCount, plans } = await seedFeaturesAndPlan(tx, features);
    const platformSettings = await seedPlatformSettings(tx);

    return {
      permissions: permissionIds.size,
      platformRoles: platformRoles.length,
      rolePermissions,
      features: featureCount,
      plans,
      platformSettings,
    };
  });
}
