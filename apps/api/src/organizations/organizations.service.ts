import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { withPlatformAccess, withTenant, type DatabaseClient, STARTING_PLAN_BY_WORKSPACE_TYPE } from '@scaleos/database';
import { ORGANIZATION_ROLE_TEMPLATES, expandRoleTemplate } from '@scaleos/permissions';
import { AppError, ConflictError, NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { resolvePasswordPolicy, type PasswordPolicy } from '../auth/password-policy';
import {
  EMPTY_ORGANIZATION_PROFILE,
  getOrganizationProfile,
  getOrganizationSettingExtras,
  saveOrganizationProfile,
  saveOrganizationSettingExtras,
  type OrganizationProfile,
} from '../common/sql-extensions';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';

const DAY_CODES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export interface CreateOrganizationInput {
  workspaceType?: 'freelancer' | 'agency';
  name: string;
  description?: string | null;
  businessType?: string | null;
  website?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  timezone?: string;
  currency?: string;
  dateFormat?: string;
  timeFormat?: string;
  workingDays?: string[];
}

export interface UpdateOrganizationInput {
  name?: string;
  description?: string | null;
  businessType?: string | null;
  website?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  logoUrl?: string | null;
  workingDays?: string[] | null;
}

export interface UpdateSettingsInput {
  general?: UpdateOrganizationInput;
  localization?: {
    timezone?: string;
    locale?: string;
    currency?: string;
    dateFormat?: string;
    timeFormat?: string;
  };
  branding?: {
    brandName?: string | null;
    brandPrimaryColor?: string | null;
    brandSecondaryColor?: string | null;
  };
  teamDefaults?: {
    defaultRoleKey?: string | null;
  };
  notifications?: {
    emailEnabled?: boolean;
    inAppEnabled?: boolean;
    digestFrequency?: 'instant' | 'daily' | 'weekly';
  };
}

export interface UpdateSecurityInput {
  passwordPolicy?: Partial<PasswordPolicy>;
  session?: {
    ttlHours?: number;
    idleTimeoutMinutes?: number;
    singleSession?: boolean;
  };
  loginRestrictions?: {
    allowedEmailDomains?: string[];
    requireStrongPassword?: boolean;
  };
}

export interface OrganizationDetailView {
  id: string;
  workspaceType: 'freelancer' | 'agency';
  name: string;
  slug: string;
  status: string;
  ownerUserId: string;
  createdAt: string;
  profile: OrganizationProfile;
  settings: {
    timezone: string;
    locale: string;
    currency: string;
    dateFormat: string;
    timeFormat: string;
    brandName: string | null;
    brandPrimaryColor: string | null;
    brandSecondaryColor: string | null;
    defaultRoleKey: string | null;
    workingHours: unknown;
    notificationDefaults: unknown;
  };
}

function assertTimeZone(value: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
  } catch {
    throw new ValidationError('Invalid time zone', [
      { path: 'timezone', message: 'Use an IANA time zone such as Asia/Kolkata' },
    ]);
  }
}

function assertCurrency(value: string): void {
  if (!/^[A-Z]{3}$/.test(value)) {
    throw new ValidationError('Invalid currency', [
      { path: 'currency', message: 'Use a three-letter ISO 4217 currency code such as INR' },
    ]);
  }
}

function assertColor(value: string | null | undefined, field: string): void {
  if (value === null || value === undefined || value === '') {
    return;
  }
  if (!HEX_COLOR.test(value)) {
    throw new ValidationError('Invalid color', [
      { path: field, message: 'Use a six-digit hex color such as #1D4ED8' },
    ]);
  }
}

function assertWorkingDays(days: string[]): string[] {
  const normalized = days.map((day) => day.toLowerCase());
  for (const day of normalized) {
    if (!(DAY_CODES as readonly string[]).includes(day)) {
      throw new ValidationError('Invalid working day', [
        { path: 'workingDays', message: `Use day codes: ${DAY_CODES.join(', ')}` },
      ]);
    }
  }
  return [...new Set(normalized)];
}

function assertWebsite(value: string | null | undefined): void {
  if (!value) {
    return;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('unsupported protocol');
    }
  } catch {
    throw new ValidationError('Invalid website address', [
      { path: 'website', message: 'Enter a full URL starting with https://' },
    ]);
  }
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'organization';
}

function jsonRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

function metaFields(meta: RequestMeta) {
  return {
    actorIp: meta.ip,
    actorUserAgent: meta.userAgent,
    requestId: meta.requestId,
  };
}

@Injectable()
export class OrganizationsService {
  constructor(
    @Inject(DB_CLIENT) private readonly database: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async createOrganization(
    auth: AuthContext,
    input: CreateOrganizationInput,
    meta: RequestMeta,
  ): Promise<OrganizationDetailView> {
    const name = input.name.trim();
    if (name.length < 2) {
      throw new ValidationError('Organization name is too short', [
        { path: 'name', message: 'Use at least 2 characters' },
      ]);
    }
    const timezone = input.timezone || 'Asia/Kolkata';
    assertTimeZone(timezone);
    const currency = (input.currency || 'INR').toUpperCase();
    assertCurrency(currency);
    assertWebsite(input.website);
    const workingDays = input.workingDays ? assertWorkingDays(input.workingDays) : null;
    const organizationId = randomUUID();
    const now = new Date();
    const workspaceType =
      input.workspaceType ?? (input.businessType?.trim().toLowerCase() === 'freelancer' ? 'freelancer' : 'agency');

    return withPlatformAccess(this.platform, async (tx) => {
      const baseSlug = slugify(name);
      let slug = baseSlug;
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const existing = await tx.organization.findFirst({
          where: { slug },
          select: { id: true },
        });
        if (!existing) {
          break;
        }
        slug = `${baseSlug}-${attempt + 2}`;
      }

      await tx.organization.create({
        data: {
          id: organizationId,
          name,
          slug,
          status: 'active',
          ownerUserId: auth.user.id,
          createdBy: auth.user.id,
          workspaceType,
        },
      });
      await saveOrganizationProfile(tx, organizationId, {
        ...EMPTY_ORGANIZATION_PROFILE,
        description: input.description?.trim() || null,
        businessType: input.businessType?.trim() || null,
        website: input.website?.trim() || null,
        contactEmail: input.contactEmail?.trim() || null,
        contactPhone: input.contactPhone?.trim() || null,
        workingDays,
      });
      const plan =
        (await tx.plan.findFirst({
          where: { key: STARTING_PLAN_BY_WORKSPACE_TYPE[workspaceType], isActive: true },
          select: { id: true, trialDays: true },
        })) ??
        (await tx.plan.findFirst({
          where: { isActive: true, audience: { in: [workspaceType, 'any'] } },
          orderBy: { sortOrder: 'asc' },
          select: { id: true, trialDays: true },
        }));
      await tx.organizationSetting.create({
        data: {
          id: organizationId,
          timezone,
          currency,
          locale: 'en-IN',
          brandName: name,
          brandPrimaryColor: '#1D4ED8',
          dateFormat: input.dateFormat || 'dd MMM yyyy',
          workingHours: { start: '09:00', end: '18:00' },
          notificationDefaults: { emailEnabled: true, inAppEnabled: true, digestFrequency: 'daily' },
          securitySettings: {
            passwordPolicy: {
              minLength: 10,
              requireUppercase: true,
              requireLowercase: true,
              requireNumber: true,
              requireSymbol: false,
            },
          },
        },
      });
      await saveOrganizationSettingExtras(tx, organizationId, {
        timeFormat: input.timeFormat || '12h',
        brandSecondaryColor: null,
        defaultRoleKey: 'employee',
      });

      const permissions = await tx.permission.findMany({
        where: { scope: 'organization' },
        select: { id: true, key: true },
      });
      const permissionIdByKey = new Map(permissions.map((item) => [item.key, item.id]));
      let ownerRoleId: string | null = null;
      for (const template of ORGANIZATION_ROLE_TEMPLATES) {
        if (template.scope !== 'organization') {
          continue;
        }
        const role = await tx.role.create({
          data: {
            organizationId,
            scope: 'organization',
            key: template.key,
            name: template.name,
            description: template.description,
            isSystem: true,
            isAssignable: true,
          },
          select: { id: true },
        });
        const permissionKeys = expandRoleTemplate(template);
        const data = permissionKeys
          .map((key) => permissionIdByKey.get(key))
          .filter((permissionId): permissionId is string => Boolean(permissionId))
          .map((permissionId) => ({
            roleId: role.id,
            permissionId,
            organizationId,
          }));
        if (data.length > 0) {
          await tx.rolePermission.createMany({ data });
        }
        if (template.key === 'org_owner') {
          ownerRoleId = role.id;
        }
      }
      if (!ownerRoleId) {
        throw new AppError('INTERNAL_ERROR', 500, 'Owner role could not be provisioned.');
      }

      await tx.organizationMembership.create({
        data: {
          organizationId,
          userId: auth.user.id,
          memberType: 'internal',
          status: 'active',
          joinedAt: now,
        },
      });
      await tx.userRoleAssignment.create({
        data: {
          userId: auth.user.id,
          roleId: ownerRoleId,
          organizationId,
          scopeType: 'organization',
          scopeId: null,
          assignedBy: auth.user.id,
        },
      });
      if (plan) {
        const trialEndsAt =
          plan.trialDays > 0 ? new Date(now.getTime() + plan.trialDays * 86_400_000) : null;
        await tx.organizationSubscription.create({
          data: {
            organizationId,
            planId: plan.id,
            status: trialEndsAt ? 'trialing' : 'active',
            trialEndsAt,
            currentPeriodStart: now,
            currentPeriodEnd: trialEndsAt,
          },
        });
      }
      await tx.session.update({
        where: { id: auth.sessionId },
        data: { activeOrganizationId: organizationId },
      });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'organization.created',
        resourceType: 'organization',
        resourceId: organizationId,
        metadata: { name, slug },
        ...metaFields(meta),
      });

      const created = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
      const profile = await getOrganizationProfile(tx, organizationId);
      const extras = await getOrganizationSettingExtras(tx, organizationId);
      const settings = await tx.organizationSetting.findUniqueOrThrow({
        where: { id: organizationId },
      });
      return {
        id: created.id,
        workspaceType: created.workspaceType,
        name: created.name,
        slug: created.slug,
        status: created.status,
        ownerUserId: created.ownerUserId,
        createdAt: created.createdAt.toISOString(),
        profile,
        settings: {
          timezone: settings.timezone,
          locale: settings.locale,
          currency: settings.currency,
          dateFormat: settings.dateFormat,
          timeFormat: extras.timeFormat,
          brandName: settings.brandName,
          brandPrimaryColor: settings.brandPrimaryColor,
          brandSecondaryColor: extras.brandSecondaryColor,
          defaultRoleKey: extras.defaultRoleKey,
          workingHours: settings.workingHours,
          notificationDefaults: settings.notificationDefaults,
        },
      };
    });
  }

  async listForUser(auth: AuthContext) {
    const memberships = await withPlatformAccess(this.platform, async (tx) =>
      tx.organizationMembership.findMany({
        where: {
          userId: auth.user.id,
          deletedAt: null,
          status: { in: ['active', 'suspended'] },
          organization: { deletedAt: null },
        },
        include: {
          organization: {
            select: { id: true, name: true, slug: true, status: true, createdAt: true },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
    );
    return memberships.map((membership) => ({
      organizationId: membership.organizationId,
      name: membership.organization.name,
      slug: membership.organization.slug,
      status: membership.organization.status,
      membershipStatus: membership.status,
      createdAt: membership.organization.createdAt.toISOString(),
    }));
  }

  /**
   * Switches the panel. Freelancer -> agency always works and keeps every record. Agency ->
   * freelancer is refused while more than one internal member is active (plan section 6C).
   * Entitlements are unchanged: the plan alone decides features.
   */
  async changeWorkspaceType(
    auth: AuthContext,
    workspaceType: 'freelancer' | 'agency',
    meta: RequestMeta,
  ): Promise<OrganizationDetailView> {
    const organizationId = this.requireOrganization(auth);
    await withTenant(this.database, organizationId, async (tx) => {
      const organization = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
      if (organization.workspaceType === workspaceType) return;
      if (workspaceType === 'freelancer') {
        const activeInternal = await tx.organizationMembership.count({
          where: { organizationId, status: 'active', memberType: 'internal', deletedAt: null },
        });
        if (activeInternal > 1) {
          throw new ConflictError(
            'Remove or deactivate other team members before switching to the solo freelancer panel.',
          );
        }
      }
      await tx.organization.update({
        where: { id: organizationId },
        data: {
          workspaceType,
          upgradedFromType: organization.workspaceType,
          upgradedAt: new Date(),
        },
      });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'organization.workspace_type_changed',
        resourceType: 'organization',
        resourceId: organizationId,
        beforeState: { workspaceType: organization.workspaceType },
        afterState: { workspaceType },
        ...metaFields(meta),
      });
    });
    return this.getCurrent(auth);
  }

  async getCurrent(auth: AuthContext): Promise<OrganizationDetailView> {
    const organizationId = this.requireOrganization(auth);
    return withTenant(this.database, organizationId, async (tx) => {
      const organization = await tx.organization.findUnique({ where: { id: organizationId } });
      if (!organization || organization.deletedAt) {
        throw new NotFoundError('Organization not found');
      }
      const profile = await getOrganizationProfile(tx, organizationId);
      const extras = await getOrganizationSettingExtras(tx, organizationId);
      const settings = await tx.organizationSetting.findUnique({ where: { id: organizationId } });
      return {
        id: organization.id,
        workspaceType: organization.workspaceType,
        name: organization.name,
        slug: organization.slug,
        status: organization.status,
        ownerUserId: organization.ownerUserId,
        createdAt: organization.createdAt.toISOString(),
        profile,
        settings: {
          timezone: settings?.timezone ?? 'Asia/Kolkata',
          locale: settings?.locale ?? 'en-IN',
          currency: settings?.currency ?? 'INR',
          dateFormat: settings?.dateFormat ?? 'dd MMM yyyy',
          timeFormat: extras.timeFormat,
          brandName: settings?.brandName ?? null,
          brandPrimaryColor: settings?.brandPrimaryColor ?? null,
          brandSecondaryColor: extras.brandSecondaryColor,
          defaultRoleKey: extras.defaultRoleKey,
          workingHours: settings?.workingHours ?? null,
          notificationDefaults: settings?.notificationDefaults ?? null,
        },
      };
    });
  }

  async updateCurrent(
    auth: AuthContext,
    input: UpdateOrganizationInput,
    meta: RequestMeta,
  ): Promise<OrganizationDetailView> {
    const organizationId = this.requireOrganization(auth);
    if (input.name !== undefined && input.name.trim().length < 2) {
      throw new ValidationError('Organization name is too short', [
        { path: 'name', message: 'Use at least 2 characters' },
      ]);
    }
    if (input.website !== undefined) {
      assertWebsite(input.website);
    }
    if (input.country !== undefined && input.country !== null) {
      if (!/^[A-Za-z]{2}$/.test(input.country)) {
        throw new ValidationError('Invalid country', [
          { path: 'country', message: 'Use a two-letter ISO country code' },
        ]);
      }
    }
    const workingDays =
      input.workingDays === undefined
        ? undefined
        : input.workingDays === null
          ? null
          : assertWorkingDays(input.workingDays);

    await withTenant(this.database, organizationId, async (tx) => {
      const before = await tx.organization.findUnique({ where: { id: organizationId } });
      const beforeProfile = await getOrganizationProfile(tx, organizationId);
      if (!before) {
        throw new NotFoundError('Organization not found');
      }
      if (input.name !== undefined) {
        await tx.organization.update({
          where: { id: organizationId },
          data: { name: input.name.trim() },
        });
      }
      const mergedProfile: OrganizationProfile = {
        ...beforeProfile,
        description:
          input.description === undefined ? beforeProfile.description : input.description,
        businessType:
          input.businessType === undefined ? beforeProfile.businessType : input.businessType,
        website: input.website === undefined ? beforeProfile.website : input.website,
        contactEmail:
          input.contactEmail === undefined ? beforeProfile.contactEmail : input.contactEmail,
        contactPhone:
          input.contactPhone === undefined ? beforeProfile.contactPhone : input.contactPhone,
        addressLine1:
          input.addressLine1 === undefined ? beforeProfile.addressLine1 : input.addressLine1,
        addressLine2:
          input.addressLine2 === undefined ? beforeProfile.addressLine2 : input.addressLine2,
        city: input.city === undefined ? beforeProfile.city : input.city,
        state: input.state === undefined ? beforeProfile.state : input.state,
        postalCode:
          input.postalCode === undefined ? beforeProfile.postalCode : input.postalCode,
        country:
          input.country === undefined || input.country === null
            ? input.country === null
              ? null
              : beforeProfile.country
            : input.country.toUpperCase(),
        logoUrl: input.logoUrl === undefined ? beforeProfile.logoUrl : input.logoUrl,
        workingDays: workingDays === undefined ? beforeProfile.workingDays : workingDays,
      };
      await saveOrganizationProfile(tx, organizationId, mergedProfile);
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'organization.updated',
        resourceType: 'organization',
        resourceId: organizationId,
        beforeState: { name: before.name, ...beforeProfile },
        afterState: { name: input.name?.trim() ?? before.name, ...mergedProfile },
        ...metaFields(meta),
      });
    });
    return this.getCurrent(auth);
  }

  async getSettings(auth: AuthContext) {
    const organizationId = this.requireOrganization(auth);
    return withTenant(this.database, organizationId, async (tx) => {
      const settings = await tx.organizationSetting.findUnique({ where: { id: organizationId } });
      const extras = await getOrganizationSettingExtras(tx, organizationId);
      const profile = await getOrganizationProfile(tx, organizationId);
      const security = jsonRecord(settings?.securitySettings);
      const canSeeSecurity =
        auth.permissions.includes('platform.security.read') ||
        auth.permissions.includes('platform.security.manage');
      return {
        localization: {
          timezone: settings?.timezone ?? 'Asia/Kolkata',
          locale: settings?.locale ?? 'en-IN',
          currency: settings?.currency ?? 'INR',
          dateFormat: settings?.dateFormat ?? 'dd MMM yyyy',
          timeFormat: extras.timeFormat,
        },
        branding: {
          brandName: settings?.brandName ?? null,
          brandPrimaryColor: settings?.brandPrimaryColor ?? null,
          brandSecondaryColor: extras.brandSecondaryColor,
          logoUrl: profile.logoUrl,
        },
        teamDefaults: {
          defaultRoleKey: extras.defaultRoleKey,
        },
        notifications: settings?.notificationDefaults ?? {},
        security: canSeeSecurity
          ? {
              passwordPolicy: resolvePasswordPolicy(security),
              session: jsonRecord(security.session),
              loginRestrictions: jsonRecord(security.loginRestrictions),
            }
          : null,
      };
    });
  }

  async updateSettings(
    auth: AuthContext,
    input: UpdateSettingsInput,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const organizationId = this.requireOrganization(auth);
    if (input.localization?.timezone) {
      assertTimeZone(input.localization.timezone);
    }
    if (input.localization?.currency) {
      assertCurrency(input.localization.currency.toUpperCase());
    }
    assertColor(input.branding?.brandPrimaryColor, 'brandPrimaryColor');
    assertColor(input.branding?.brandSecondaryColor, 'brandSecondaryColor');

    await withTenant(this.database, organizationId, async (tx) => {
      const beforeSettings = await tx.organizationSetting.findUnique({
        where: { id: organizationId },
      });
      const beforeProfile = await getOrganizationProfile(tx, organizationId);
      const beforeExtras = await getOrganizationSettingExtras(tx, organizationId);
      if (!beforeSettings) {
        throw new NotFoundError('Organization settings not found');
      }

      if (input.general) {
        const general = input.general;
        if (general.name !== undefined && general.name.trim().length < 2) {
          throw new ValidationError('Organization name is too short', [
            { path: 'name', message: 'Use at least 2 characters' },
          ]);
        }
        if (general.website !== undefined) {
          assertWebsite(general.website);
        }
        const workingDays =
          general.workingDays === undefined
            ? beforeProfile.workingDays
            : general.workingDays === null
              ? null
              : assertWorkingDays(general.workingDays);
        await saveOrganizationProfile(tx, organizationId, {
          ...beforeProfile,
          description:
            general.description === undefined ? beforeProfile.description : general.description,
          businessType:
            general.businessType === undefined ? beforeProfile.businessType : general.businessType,
          website: general.website === undefined ? beforeProfile.website : general.website,
          contactEmail:
            general.contactEmail === undefined ? beforeProfile.contactEmail : general.contactEmail,
          contactPhone:
            general.contactPhone === undefined ? beforeProfile.contactPhone : general.contactPhone,
          addressLine1:
            general.addressLine1 === undefined ? beforeProfile.addressLine1 : general.addressLine1,
          addressLine2:
            general.addressLine2 === undefined ? beforeProfile.addressLine2 : general.addressLine2,
          city: general.city === undefined ? beforeProfile.city : general.city,
          state: general.state === undefined ? beforeProfile.state : general.state,
          postalCode:
            general.postalCode === undefined ? beforeProfile.postalCode : general.postalCode,
          country:
            general.country === undefined
              ? beforeProfile.country
              : general.country === null
                ? null
                : general.country.toUpperCase(),
          logoUrl: general.logoUrl === undefined ? beforeProfile.logoUrl : general.logoUrl,
          workingDays,
        });
        if (general.name !== undefined) {
          await tx.organization.update({
            where: { id: organizationId },
            data: { name: general.name.trim() },
          });
        }
      }

      const localization = input.localization ?? {};
      let defaultRoleKey = beforeExtras.defaultRoleKey;
      if (input.teamDefaults?.defaultRoleKey !== undefined) {
        if (input.teamDefaults.defaultRoleKey === null) {
          defaultRoleKey = null;
        } else {
          const role = await tx.role.findFirst({
            where: {
              organizationId,
              key: input.teamDefaults.defaultRoleKey,
              scope: 'organization',
              deletedAt: null,
              isAssignable: true,
            },
            select: { id: true },
          });
          if (!role) {
            throw new ValidationError('Unknown default role', [
              { path: 'defaultRoleKey', message: 'Choose an assignable role in this organization' },
            ]);
          }
          defaultRoleKey = input.teamDefaults.defaultRoleKey;
        }
      }

      const notificationDefaults =
        input.notifications === undefined
          ? beforeSettings.notificationDefaults
          : {
              ...jsonRecord(beforeSettings.notificationDefaults),
              ...input.notifications,
            };

      await tx.organizationSetting.update({
        where: { id: organizationId },
        data: {
          timezone: localization.timezone ?? beforeSettings.timezone,
          locale: localization.locale ?? beforeSettings.locale,
          currency: localization.currency
            ? localization.currency.toUpperCase()
            : beforeSettings.currency,
          dateFormat: localization.dateFormat ?? beforeSettings.dateFormat,
          brandName:
            input.branding?.brandName === undefined
              ? beforeSettings.brandName
              : input.branding.brandName,
          brandPrimaryColor:
            input.branding?.brandPrimaryColor === undefined
              ? beforeSettings.brandPrimaryColor
              : input.branding.brandPrimaryColor,
          notificationDefaults: notificationDefaults as never,
        },
      });
      await saveOrganizationSettingExtras(tx, organizationId, {
        timeFormat: localization.timeFormat ?? beforeExtras.timeFormat,
        brandSecondaryColor:
          input.branding?.brandSecondaryColor === undefined
            ? beforeExtras.brandSecondaryColor
            : input.branding.brandSecondaryColor,
        defaultRoleKey,
      });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'organization.settings.updated',
        resourceType: 'organization_settings',
        resourceId: organizationId,
        afterState: input,
        ...metaFields(meta),
      });
    });
    return { message: 'Organization settings saved.' };
  }

  async updateSecurity(
    auth: AuthContext,
    input: UpdateSecurityInput,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const organizationId = this.requireOrganization(auth);
    if (input.passwordPolicy) {
      const policy = input.passwordPolicy;
      if (policy.minLength !== undefined && (policy.minLength < 8 || policy.minLength > 128)) {
        throw new ValidationError('Invalid password length', [
          { path: 'passwordPolicy.minLength', message: 'Use a value between 8 and 128' },
        ]);
      }
    }
    if (input.session?.ttlHours !== undefined && (input.session.ttlHours < 1 || input.session.ttlHours > 720)) {
      throw new ValidationError('Invalid session duration', [
        { path: 'session.ttlHours', message: 'Use a value between 1 and 720 hours' },
      ]);
    }

    await withTenant(this.database, organizationId, async (tx) => {
      const settings = await tx.organizationSetting.findUnique({ where: { id: organizationId } });
      if (!settings) {
        throw new NotFoundError('Organization settings not found');
      }
      const before = resolvePasswordPolicy(settings.securitySettings);
      const current = jsonRecord(settings.securitySettings);
      const mergedPolicy: PasswordPolicy = {
        ...before,
        ...(input.passwordPolicy ?? {}),
      };
      const allowedDomains = input.loginRestrictions?.allowedEmailDomains
        ?.map((domain) => domain.trim().toLowerCase().replace(/^@/, ''))
        .filter((domain) => domain.length > 0);
      const next = {
        ...current,
        passwordPolicy: mergedPolicy,
        session:
          input.session === undefined ? current.session : { ...jsonRecord(current.session), ...input.session },
        loginRestrictions:
          input.loginRestrictions === undefined
            ? current.loginRestrictions
            : {
                ...jsonRecord(current.loginRestrictions),
                ...input.loginRestrictions,
                ...(allowedDomains ? { allowedEmailDomains: allowedDomains } : {}),
              },
      };
      await tx.organizationSetting.update({
        where: { id: organizationId },
        data: { securitySettings: next as never },
      });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'organization.security.updated',
        resourceType: 'organization_settings',
        resourceId: organizationId,
        afterState: input,
        ...metaFields(meta),
      });
    });
    return { message: 'Security settings saved.' };
  }

  async listAuditLogs(
    auth: AuthContext,
    query: { page: number; pageSize: number; action?: string; resourceType?: string; securityOnly?: boolean },
  ) {
    const organizationId = this.requireOrganization(auth);
    const skip = (query.page - 1) * query.pageSize;
    return withTenant(this.database, organizationId, async (tx) => {
      const where = {
        organizationId,
        ...(query.action ? { action: { contains: query.action } } : {}),
        ...(query.resourceType ? { resourceType: query.resourceType } : {}),
        ...(query.securityOnly
          ? {
              OR: [
                { action: { startsWith: 'auth.' } },
                { action: { startsWith: 'security.' } },
                { resourceType: 'session' },
              ],
            }
          : {}),
      };
      const [total, events] = await Promise.all([
        tx.auditEvent.count({ where }),
        tx.auditEvent.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take: query.pageSize,
        }),
      ]);
      return {
        items: events.map((event) => ({
          id: event.id,
          actorType: event.actorType,
          actorUserId: event.actorUserId,
          action: event.action,
          resourceType: event.resourceType,
          resourceId: event.resourceId,
          metadata: event.metadata,
          requestId: event.requestId,
          createdAt: event.createdAt.toISOString(),
        })),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  async getDashboard(auth: AuthContext) {
    const organizationId = this.requireOrganization(auth);
    const detail = await this.getCurrent(auth);
    const canReadMembers = auth.permissions.includes('platform.members.read');
    const canReadAudit = auth.permissions.includes('platform.audit.read');
    const canReadBilling = auth.permissions.includes('billing.subscription.read');

    return withTenant(this.database, organizationId, async (tx) => {
      const now = new Date();
      const [memberCount, departmentCount, teamCount, pendingInvitations, recentActivity, subscription, rolesCount] =
        await Promise.all([
          tx.organizationMembership.count({
            where: { organizationId, status: 'active', deletedAt: null },
          }),
          tx.department.count({ where: { organizationId, deletedAt: null, status: 'active' } }),
          tx.team.count({ where: { organizationId, deletedAt: null } }),
          canReadMembers
            ? tx.organizationInvitation.count({
                where: { organizationId, status: 'pending', expiresAt: { gt: now } },
              })
            : Promise.resolve(null),
          canReadAudit
            ? tx.auditEvent.findMany({
                where: { organizationId },
                orderBy: { createdAt: 'desc' },
                take: 8,
                select: {
                  id: true,
                  action: true,
                  resourceType: true,
                  resourceId: true,
                  actorUserId: true,
                  createdAt: true,
                },
              })
            : Promise.resolve([]),
          canReadBilling
            ? tx.organizationSubscription.findFirst({
                where: { organizationId },
                orderBy: { createdAt: 'desc' },
                include: { plan: { select: { key: true, name: true } } },
              })
            : Promise.resolve(null),
          tx.role.count({ where: { organizationId, deletedAt: null, scope: 'organization' } }),
        ]);

      const settings = await tx.organizationSetting.findUnique({
        where: { id: organizationId },
        select: { workingHours: true },
      });
      const profile = await getOrganizationProfile(tx, organizationId);
      const checklist = [
        {
          key: 'profile',
          label: 'Complete your organization profile',
          done: Boolean(profile.description && profile.contactEmail && profile.businessType),
        },
        {
          key: 'branding',
          label: 'Add your logo and brand colors',
          done: Boolean(profile.logoUrl && detail.settings.brandPrimaryColor),
        },
        {
          key: 'departments',
          label: 'Create your first department',
          done: departmentCount > 0,
        },
        { key: 'teams', label: 'Create a team inside a department', done: teamCount > 0 },
        {
          key: 'members',
          label: 'Invite your team',
          done: memberCount > 1 || (pendingInvitations ?? 0) > 0,
        },
        {
          key: 'roles',
          label: 'Review roles and permissions',
          done: rolesCount > ORGANIZATION_ROLE_TEMPLATES.length,
        },
      ];

      return {
        organization: detail,
        counts: {
          members: memberCount,
          departments: departmentCount,
          teams: teamCount,
          pendingInvitations,
          activeTeams: teamCount,
        },
        checklist,
        recentActivity: recentActivity.map((event) => ({
          id: event.id,
          action: event.action,
          resourceType: event.resourceType,
          resourceId: event.resourceId,
          actorUserId: event.actorUserId,
          createdAt: event.createdAt.toISOString(),
        })),
        subscription: subscription
          ? {
              planKey: subscription.plan.key,
              planName: subscription.plan.name,
              status: subscription.status,
              trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
              currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
            }
          : null,
        workingHours: settings?.workingHours ?? null,
      };
    });
  }

  private requireOrganization(auth: AuthContext): string {
    if (!auth.organizationId) {
      throw new AppError('FORBIDDEN', 403, 'An active organization is required for this action');
    }
    return auth.organizationId;
  }
}
