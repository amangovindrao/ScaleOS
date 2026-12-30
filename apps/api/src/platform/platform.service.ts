import { Inject, Injectable } from '@nestjs/common';
import { withPlatformAccess, type DatabaseClient } from '@scaleos/database';
import { NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { getOrganizationProfile, getOrganizationSettingExtras } from '../common/sql-extensions';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PlatformOrganizationView {
  id: string;
  name: string;
  slug: string;
  status: string;
  ownerUserId: string;
  ownerEmail: string | null;
  logoUrl: string | null;
  businessType: string | null;
  country: string | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class PlatformService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async overview() {
    return withPlatformAccess(this.platform, async (tx) => {
      const [organizationsByStatus, usersTotal, usersActive, subscriptionsByStatus, activeTrials, organizationsTotal] =
        await Promise.all([
          tx.organization.groupBy({ by: ['status'], _count: { _all: true } }),
          tx.user.count({ where: { deletedAt: null } }),
          tx.user.count({ where: { deletedAt: null, status: 'active' } }),
          tx.organizationSubscription.groupBy({ by: ['status'], _count: { _all: true } }),
          tx.organizationSubscription.count({ where: { status: 'trialing' } }),
          tx.organization.count({ where: { deletedAt: null } }),
        ]);
      const recentEvents = await tx.auditEvent.findMany({
        orderBy: { createdAt: 'desc' },
        take: 12,
        select: {
          id: true,
          organizationId: true,
          actorType: true,
          actorUserId: true,
          action: true,
          resourceType: true,
          resourceId: true,
          createdAt: true,
        },
      });
      const orgIds = [...new Set(recentEvents.map((e) => e.organizationId).filter((id): id is string => Boolean(id)))];
      const orgNames = new Map<string, string>();
      if (orgIds.length > 0) {
        const orgs = await tx.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true } });
        for (const org of orgs) orgNames.set(org.id, org.name);
      }
      return {
        organizations: {
          total: organizationsTotal,
          byStatus: Object.fromEntries(organizationsByStatus.map((row) => [row.status, row._count._all])),
        },
        users: { total: usersTotal, active: usersActive },
        subscriptions: {
          byStatus: Object.fromEntries(subscriptionsByStatus.map((row) => [row.status, row._count._all])),
          activeTrials,
        },
        recentEvents: recentEvents.map((event) => ({
          id: event.id,
          organizationId: event.organizationId,
          organizationName: event.organizationId ? orgNames.get(event.organizationId) ?? null : null,
          actorType: event.actorType,
          actorUserId: event.actorUserId,
          action: event.action,
          resourceType: event.resourceType,
          resourceId: event.resourceId,
          createdAt: event.createdAt.toISOString(),
        })),
      };
    });
  }

  async listOrganizations(query: { q?: string; status?: string; page: number; pageSize: number }) {
    return withPlatformAccess(this.platform, async (tx) => {
      const where = {
        deletedAt: null,
        ...(query.status ? { status: query.status as 'pending' | 'active' | 'suspended' | 'archived' } : {}),
        ...(query.q
          ? {
              OR: [
                { name: { contains: query.q, mode: 'insensitive' as const } },
                { slug: { contains: query.q, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };
      const [rows, total] = await Promise.all([
        tx.organization.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.organization.count({ where }),
      ]);
      const ids = rows.map((row) => row.id);
      const ownerIds = [...new Set(rows.map((row) => row.ownerUserId).filter((id): id is string => Boolean(id)))];
      const owners = ownerIds.length
        ? await tx.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, email: true } })
        : [];
      const ownerEmails = new Map(owners.map((owner) => [owner.id, owner.email]));
      const memberCounts = ids.length
        ? await tx.organizationMembership.groupBy({
            by: ['organizationId'],
            where: { organizationId: { in: ids }, status: 'active', deletedAt: null },
            _count: { _all: true },
          })
        : [];
      const memberCountMap = new Map(memberCounts.map((row) => [row.organizationId, row._count._all]));
      const items: PlatformOrganizationView[] = [];
      for (const row of rows) {
        const profile = await getOrganizationProfile(tx, row.id);
        items.push({
          id: row.id,
          name: row.name,
          slug: row.slug,
          status: row.status,
          ownerUserId: row.ownerUserId,
          ownerEmail: row.ownerUserId ? ownerEmails.get(row.ownerUserId) ?? null : null,
          logoUrl: profile.logoUrl,
          businessType: profile.businessType,
          country: profile.country,
          memberCount: memberCountMap.get(row.id) ?? 0,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        });
      }
      return { items, total, page: query.page, pageSize: query.pageSize };
    });
  }

  async getOrganization(id: string) {
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Organization not found');
    return withPlatformAccess(this.platform, async (tx) => {
      const organization = await tx.organization.findFirst({ where: { id, deletedAt: null } });
      if (!organization) throw new NotFoundError('Organization not found');
      const profile = await getOrganizationProfile(tx, id);
      const settings = await tx.organizationSetting.findUnique({ where: { id } });
      const extras = await getOrganizationSettingExtras(tx, id);
      const [memberCount, pendingInvitations, departmentCount, teamCount, subscription] = await Promise.all([
        tx.organizationMembership.count({ where: { organizationId: id, status: 'active', deletedAt: null } }),
        tx.organizationInvitation.count({ where: { organizationId: id, status: 'pending' } }),
        tx.department.count({ where: { organizationId: id, deletedAt: null } }),
        tx.team.count({ where: { organizationId: id, deletedAt: null } }),
        tx.organizationSubscription.findFirst({
          where: { organizationId: id },
          orderBy: { createdAt: 'desc' },
          include: { plan: true },
        }),
      ]);
      return {
        organization: {
          id: organization.id,
          name: organization.name,
          slug: organization.slug,
          status: organization.status,
          ownerUserId: organization.ownerUserId,
          createdAt: organization.createdAt.toISOString(),
          updatedAt: organization.updatedAt.toISOString(),
          profile,
        },
        settings: settings
          ? {
              timezone: settings.timezone,
              locale: settings.locale,
              currency: settings.currency,
              brandName: settings.brandName,
              brandPrimaryColor: settings.brandPrimaryColor,
              dateFormat: settings.dateFormat,
              timeFormat: extras.timeFormat,
              brandSecondaryColor: extras.brandSecondaryColor,
              defaultRoleKey: extras.defaultRoleKey,
            }
          : null,
        counts: {
          members: memberCount,
          pendingInvitations,
          departments: departmentCount,
          teams: teamCount,
        },
        subscription: subscription
          ? {
              id: subscription.id,
              status: subscription.status,
              trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
              currentPeriodStart: subscription.currentPeriodStart?.toISOString() ?? null,
              currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
              cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
              plan: {
                id: subscription.plan.id,
                key: subscription.plan.key,
                name: subscription.plan.name,
                priceMonthly: subscription.plan.priceMonthly.toString(),
                currency: subscription.plan.currency,
                trialDays: subscription.plan.trialDays,
              },
            }
          : null,
      };
    });
  }

  async setOrganizationStatus(auth: AuthContext, id: string, status: 'active' | 'suspended', meta: RequestMeta) {
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Organization not found');
    if (status !== 'active' && status !== 'suspended') {
      throw new ValidationError('Unsupported organization status', [
        { path: 'status', message: 'Status must be active or suspended' },
      ]);
    }
    return withPlatformAccess(this.platform, async (tx) => {
      const organization = await tx.organization.findFirst({ where: { id, deletedAt: null } });
      if (!organization) throw new NotFoundError('Organization not found');
      if (organization.status === status) {
        return { organization: { id: organization.id, status } };
      }
      await tx.organization.update({ where: { id }, data: { status } });
      await this.audit.record(tx, {
        organizationId: id,
        actorType: 'platform_admin',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: status === 'suspended' ? 'platform.organization.suspended' : 'platform.organization.activated',
        resourceType: 'organization',
        resourceId: id,
        beforeState: { status: organization.status },
        afterState: { status },
        metadata: { privilege: 'platform', reason: status === 'suspended' ? 'platform_suspension' : 'platform_activation' },
      });
      return { organization: { id, status } };
    });
  }

  async listUsers(query: { q?: string; status?: string; page: number; pageSize: number }) {
    return withPlatformAccess(this.platform, async (tx) => {
      const where = {
        deletedAt: null,
        ...(query.status
          ? { status: query.status as 'pending_verification' | 'active' | 'suspended' | 'deactivated' }
          : {}),
        ...(query.q
          ? {
              OR: [
                { email: { contains: query.q, mode: 'insensitive' as const } },
                { profile: { firstName: { contains: query.q, mode: 'insensitive' as const } } },
                { profile: { lastName: { contains: query.q, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      };
      const [rows, total] = await Promise.all([
        tx.user.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: { profile: { select: { firstName: true, lastName: true } } },
        }),
        tx.user.count({ where }),
      ]);
      return {
        items: rows.map((user) => ({
          id: user.id,
          email: user.email,
          status: user.status,
          firstName: user.profile?.firstName ?? '',
          lastName: user.profile?.lastName ?? '',
          emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
          lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
          createdAt: user.createdAt.toISOString(),
        })),
        total,
        page: query.page,
        pageSize: query.pageSize,
      };
    });
  }

  async listAuditLogs(query: {
    action?: string;
    organizationId?: string;
    resourceType?: string;
    page: number;
    pageSize: number;
  }) {
    return withPlatformAccess(this.platform, async (tx) => {
      const where = {
        ...(query.action ? { action: { contains: query.action, mode: 'insensitive' as const } } : {}),
        ...(query.resourceType ? { resourceType: query.resourceType } : {}),
        ...(query.organizationId && UUID_PATTERN.test(query.organizationId)
          ? { organizationId: query.organizationId }
          : {}),
      };
      const [rows, total] = await Promise.all([
        tx.auditEvent.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.auditEvent.count({ where }),
      ]);
      return {
        items: rows.map((event) => ({
          id: event.id,
          organizationId: event.organizationId,
          actorType: event.actorType,
          actorUserId: event.actorUserId,
          actorIp: event.actorIp,
          action: event.action,
          resourceType: event.resourceType,
          resourceId: event.resourceId,
          metadata: event.metadata,
          requestId: event.requestId,
          createdAt: event.createdAt.toISOString(),
        })),
        total,
        page: query.page,
        pageSize: query.pageSize,
      };
    });
  }
}
