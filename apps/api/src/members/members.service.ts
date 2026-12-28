import { Inject, Injectable } from '@nestjs/common';
import {
  withPlatformAccess,
  withTenant,
  type DatabaseClient,
  type TenantTransaction,
} from '@scaleon/database';
import { AppError, ForbiddenError, NotFoundError, ValidationError } from '@scaleon/shared';
import { AuditService } from '../audit/audit.service';
import { getAuthConfig } from '../auth/auth-config';
import { normalizeEmail } from '../auth/auth.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { generateToken, hashToken } from '../auth/crypto';
import { EmailService, type EmailDeliveryResult } from '../auth/email.service';
import { markInvitationRevoked, touchInvitationSent } from '../common/sql-extensions';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';
import { FeatureService } from '../features/feature.service';
import { LIMITS } from '@scaleon/types';

export interface MemberRoleView {
  id: string;
  key: string;
  name: string;
}

export interface MemberView {
  membershipId: string;
  userId: string;
  email: string;
  status: string;
  userStatus: string;
  memberType: string;
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  phone: string | null;
  avatarUrl: string | null;
  joinedAt: string | null;
  lastActiveAt: string | null;
  roles: MemberRoleView[];
  departments: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string }>;
}

export interface InvitationView {
  id: string;
  email: string;
  roleId: string | null;
  roleName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  status: string;
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
}

export interface MemberListQuery {
  q?: string;
  status?: 'active' | 'suspended' | 'invited' | 'removed';
  page: number;
  pageSize: number;
}

export interface InviteMemberInput {
  email: string;
  roleId: string;
  departmentId?: string | null;
  message?: string | null;
}

export interface UpdateMemberInput {
  status?: 'active' | 'suspended';
  roleId?: string;
  departmentId?: string | null;
  teamIds?: string[];
  jobTitle?: string | null;
}

function requireOrganization(auth: AuthContext): string {
  if (!auth.organizationId) {
    throw new AppError('FORBIDDEN', 403, 'An active organization is required for this action');
  }
  return auth.organizationId;
}

function metaFields(meta: RequestMeta) {
  return { actorIp: meta.ip, actorUserAgent: meta.userAgent, requestId: meta.requestId };
}

function readAvatar(preferences: unknown): string | null {
  if (preferences && typeof preferences === 'object' && !Array.isArray(preferences)) {
    const value = (preferences as Record<string, unknown>).avatarUrl;
    return typeof value === 'string' ? value : null;
  }
  return null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function allowedEmailDomains(securitySettings: unknown): string[] {
  if (!securitySettings || typeof securitySettings !== 'object') {
    return [];
  }
  const restrictions = (securitySettings as Record<string, unknown>).loginRestrictions;
  if (!restrictions || typeof restrictions !== 'object') {
    return [];
  }
  const domains = (restrictions as Record<string, unknown>).allowedEmailDomains;
  return Array.isArray(domains) ? domains.filter((item): item is string => typeof item === 'string') : [];
}

@Injectable()
export class MembersService {
  constructor(
    @Inject(DB_CLIENT) private readonly database: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
    private readonly audit: AuditService,
    private readonly email: EmailService,
    private readonly features: FeatureService,
  ) {}

  async listMembers(auth: AuthContext, query: MemberListQuery) {
    const organizationId = requireOrganization(auth);
    const take = query.pageSize;
    const skip = (query.page - 1) * take;
    return withTenant(this.database, organizationId, async (tx) => {
      const where = {
        organizationId,
        deletedAt: null,
        ...(query.status ? { status: query.status } : {}),
        ...(query.q
          ? {
              user: {
                OR: [
                  { email: { contains: query.q, mode: 'insensitive' as const } },
                  { profile: { firstName: { contains: query.q, mode: 'insensitive' as const } } },
                  { profile: { lastName: { contains: query.q, mode: 'insensitive' as const } } },
                ],
              },
            }
          : {}),
      };
      const [total, memberships] = await Promise.all([
        tx.organizationMembership.count({ where }),
        tx.organizationMembership.findMany({
          where,
          include: {
            user: {
              select: {
                id: true,
                email: true,
                status: true,
                lastLoginAt: true,
                profile: {
                  select: {
                    firstName: true,
                    lastName: true,
                    jobTitle: true,
                    phone: true,
                    preferences: true,
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'asc' },
          skip,
          take,
        }),
      ]);
      const views = await this.decorateMembers(tx, organizationId, memberships);
      return { items: views, page: query.page, pageSize: take, total };
    });
  }

  async getMember(auth: AuthContext, membershipId: string): Promise<MemberView> {
    const organizationId = requireOrganization(auth);
    return withTenant(this.database, organizationId, async (tx) => {
      const membership = await tx.organizationMembership.findFirst({
        where: { id: membershipId, organizationId, deletedAt: null },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              status: true,
              lastLoginAt: true,
              profile: {
                select: {
                  firstName: true,
                  lastName: true,
                  jobTitle: true,
                  phone: true,
                  preferences: true,
                },
              },
            },
          },
        },
      });
      if (!membership) {
        throw new NotFoundError('Member not found');
      }
      const [view] = await this.decorateMembers(tx, organizationId, [membership]);
      if (!view) {
        throw new NotFoundError('Member not found');
      }
      return view;
    });
  }

  async inviteMember(
    auth: AuthContext,
    input: InviteMemberInput,
    meta: RequestMeta,
  ): Promise<{
    invitation: InvitationView;
    emailDelivery: EmailDeliveryResult;
    devInvitationUrl?: string;
  }> {
    const organizationId = requireOrganization(auth);
    const seatsInUse = await withTenant(this.database, organizationId, async (tx) => {
      const [active, pending] = await Promise.all([
        tx.organizationMembership.count({ where: { organizationId, status: 'active', memberType: 'internal', deletedAt: null } }),
        tx.organizationInvitation.count({
          where: { organizationId, status: 'pending', memberType: 'internal', expiresAt: { gt: new Date() } },
        }),
      ]);
      return active + pending;
    });
    await this.features.assertWithinLimit(organizationId, LIMITS.seats, seatsInUse);
    const email = normalizeEmail(input.email);
    const config = getAuthConfig();
    const token = generateToken();
    const tokenHash = hashToken(token);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.invitationTtlMs);

    const invitation = await withTenant(this.database, organizationId, async (tx) => {
      const settings = await tx.organizationSetting.findUnique({
        where: { id: organizationId },
        select: { securitySettings: true },
      });
      const domains = allowedEmailDomains(settings?.securitySettings);
      if (domains.length > 0) {
        const domain = email.split('@')[1] ?? '';
        if (!domains.includes(domain)) {
          throw new ValidationError('This email domain is not allowed for invitations', [
            { path: 'email', message: `Allowed domains: ${domains.join(', ')}` },
          ]);
        }
      }
      const role = await this.assertCanGrantRole(auth, tx, input.roleId);
      let departmentId: string | null = input.departmentId ?? null;
      if (departmentId) {
        const department = await tx.department.findFirst({
          where: { id: departmentId, organizationId, deletedAt: null },
          select: { id: true },
        });
        if (!department) {
          throw new ValidationError('Department not found', [
            { path: 'departmentId', message: 'Choose an active department in this organization' },
          ]);
        }
      } else {
        departmentId = null;
      }

      const existingMembership = await tx.organizationMembership.findFirst({
        where: {
          organizationId,
          deletedAt: null,
          status: { in: ['active', 'suspended'] },
          user: { email: { equals: email, mode: 'insensitive' } },
        },
        select: { id: true },
      });
      if (existingMembership) {
        throw new AppError('CONFLICT', 409, 'This person is already a member of the organization.');
      }
      const pending = await tx.organizationInvitation.findFirst({
        where: { organizationId, email: { equals: email, mode: 'insensitive' }, status: 'pending' },
        select: { id: true },
      });
      if (pending) {
        throw new AppError(
          'CONFLICT',
          409,
          'A pending invitation already exists for this email. Resend or revoke it instead.',
        );
      }

      const created = await tx.organizationInvitation.create({
        data: {
          organizationId,
          email,
          roleId: role.id,
          departmentId,
          memberType: 'internal',
          tokenHash,
          status: 'pending',
          invitedBy: auth.user.id,
          expiresAt,
        },
      });
      await touchInvitationSent(tx, created.id);
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'invitation.created',
        resourceType: 'organization_invitation',
        resourceId: created.id,
        metadata: { email, roleKey: role.key, departmentId },
        ...metaFields(meta),
      });
      return {
        id: created.id,
        email: created.email,
        roleId: created.roleId,
        roleName: role.name,
        departmentId: created.departmentId,
        departmentName: null,
        status: created.status,
        expiresAt: created.expiresAt.toISOString(),
        createdAt: created.createdAt.toISOString(),
        acceptedAt: null,
      } satisfies InvitationView;
    });

    const organization = await withPlatformAccess(this.platform, (tx) =>
      tx.organization.findUnique({ where: { id: organizationId }, select: { name: true } }),
    );
    const invitationUrl = `${config.webUrl}/accept-invitation?token=${encodeURIComponent(token)}`;
    const delivery = await this.email.send({
      to: email,
      subject: `You have been invited to ${organization?.name ?? 'a ScaleOn OS organization'}`,
      text: `You have been invited to join ${organization?.name ?? 'an organization'} on ScaleOn OS.\nAccept the invitation: ${invitationUrl}\nThis invitation expires on ${expiresAt.toISOString()}.`,
      html: `<p>You have been invited to join <strong>${escapeHtml(organization?.name ?? 'an organization')}</strong> on ScaleOn OS.</p><p><a href="${invitationUrl}">Accept the invitation</a></p><p>This invitation expires on ${expiresAt.toLocaleString('en-IN', { timeZone: 'UTC' })} (UTC).</p>${input.message ? `<p>Message from the inviter: ${escapeHtml(input.message)}</p>` : ''}`,
    });

    if (!delivery.delivered && config.devReturnTokens) {
      return { invitation, emailDelivery: delivery, devInvitationUrl: invitationUrl };
    }
    return { invitation, emailDelivery: delivery };
  }

  async listInvitations(
    auth: AuthContext,
    query: { status?: 'pending' | 'accepted' | 'revoked' | 'expired'; page: number; pageSize: number },
  ) {
    const organizationId = requireOrganization(auth);
    const take = query.pageSize;
    const skip = (query.page - 1) * take;
    return withTenant(this.database, organizationId, async (tx) => {
      const now = new Date();
      // "expired" is derived at read time, so match pending rows whose expiry has passed.
      const where =
        query.status === 'expired'
          ? {
              organizationId,
              OR: [
                { status: 'expired' as const },
                { status: 'pending' as const, expiresAt: { lte: now } },
              ],
            }
          : query.status === 'pending'
            ? { organizationId, status: 'pending' as const, expiresAt: { gt: now } }
            : { organizationId, ...(query.status ? { status: query.status } : {}) };
      const [total, invitations] = await Promise.all([
        tx.organizationInvitation.count({ where }),
        tx.organizationInvitation.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take,
        }),
      ]);
      const roleIds = [...new Set(invitations.map((item) => item.roleId).filter((id): id is string => Boolean(id)))];
      const departmentIds = [
        ...new Set(invitations.map((item) => item.departmentId).filter((id): id is string => Boolean(id))),
      ];
      const [roles, departments] = await Promise.all([
        roleIds.length ? tx.role.findMany({ where: { organizationId, id: { in: roleIds } }, select: { id: true, name: true } }) : [],
        departmentIds.length
          ? tx.department.findMany({ where: { organizationId, id: { in: departmentIds } }, select: { id: true, name: true } })
          : [],
      ]);
      const roleNames = new Map(roles.map((role) => [role.id, role.name]));
      const departmentNames = new Map(departments.map((dept) => [dept.id, dept.name]));
      return {
        items: invitations.map((item) => ({
          id: item.id,
          email: item.email,
          roleId: item.roleId,
          roleName: item.roleId ? (roleNames.get(item.roleId) ?? null) : null,
          departmentId: item.departmentId,
          departmentName: item.departmentId ? (departmentNames.get(item.departmentId) ?? null) : null,
          status:
            item.status === 'pending' && item.expiresAt.getTime() <= now.getTime()
              ? 'expired'
              : item.status,
          expiresAt: item.expiresAt.toISOString(),
          createdAt: item.createdAt.toISOString(),
          acceptedAt: item.acceptedAt ? item.acceptedAt.toISOString() : null,
        })) satisfies InvitationView[],
        page: query.page,
        pageSize: take,
        total,
      };
    });
  }

  async resendInvitation(
    auth: AuthContext,
    invitationId: string,
    meta: RequestMeta,
  ): Promise<{ emailDelivery: EmailDeliveryResult; expiresAt: string; devInvitationUrl?: string }> {
    const organizationId = requireOrganization(auth);
    const config = getAuthConfig();
    const token = generateToken();
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + config.invitationTtlMs);

    const invitation = await withTenant(this.database, organizationId, async (tx) => {
      const existing = await tx.organizationInvitation.findFirst({
        where: { id: invitationId, organizationId },
      });
      if (!existing) {
        throw new NotFoundError('Invitation not found');
      }
      if (existing.status === 'accepted') {
        throw new AppError('CONFLICT', 409, 'Accepted invitations cannot be resent.');
      }
      if (existing.status === 'revoked') {
        throw new AppError('CONFLICT', 409, 'Revoked invitations cannot be resent.');
      }
      const updated = await tx.organizationInvitation.update({
        where: { id: existing.id },
        data: { tokenHash, expiresAt, status: 'pending' },
      });
      await touchInvitationSent(tx, updated.id);
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'invitation.resent',
        resourceType: 'organization_invitation',
        resourceId: updated.id,
        metadata: { email: updated.email },
        ...metaFields(meta),
      });
      return updated;
    });

    const organization = await withPlatformAccess(this.platform, (tx) =>
      tx.organization.findUnique({ where: { id: organizationId }, select: { name: true } }),
    );
    const invitationUrl = `${config.webUrl}/accept-invitation?token=${encodeURIComponent(token)}`;
    const delivery = await this.email.send({
      to: invitation.email,
      subject: `Reminder: invitation to ${organization?.name ?? 'a ScaleOn OS organization'}`,
      text: `You have been invited to join ${organization?.name ?? 'an organization'} on ScaleOn OS.\nAccept the invitation: ${invitationUrl}\nThis invitation expires on ${expiresAt.toISOString()}.`,
      html: `<p>You have been invited to join <strong>${escapeHtml(organization?.name ?? 'an organization')}</strong> on ScaleOn OS.</p><p><a href="${invitationUrl}">Accept the invitation</a></p><p>This invitation expires on ${expiresAt.toLocaleString('en-IN', { timeZone: 'UTC' })} (UTC).</p>`,
    });
    if (!delivery.delivered && config.devReturnTokens) {
      return { emailDelivery: delivery, expiresAt: expiresAt.toISOString(), devInvitationUrl: invitationUrl };
    }
    return { emailDelivery: delivery, expiresAt: expiresAt.toISOString() };
  }

  async revokeInvitation(
    auth: AuthContext,
    invitationId: string,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const organizationId = requireOrganization(auth);
    await withTenant(this.database, organizationId, async (tx) => {
      const invitation = await tx.organizationInvitation.findFirst({
        where: { id: invitationId, organizationId },
      });
      if (!invitation) {
        throw new NotFoundError('Invitation not found');
      }
      if (invitation.status === 'accepted') {
        throw new AppError('CONFLICT', 409, 'Accepted invitations cannot be revoked.');
      }
      if (invitation.status === 'revoked') {
        return;
      }
      await tx.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: 'revoked' },
      });
      await markInvitationRevoked(tx, invitation.id);
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'invitation.revoked',
        resourceType: 'organization_invitation',
        resourceId: invitation.id,
        metadata: { email: invitation.email },
        ...metaFields(meta),
      });
    });
    return { message: 'Invitation revoked.' };
  }

  async updateMember(
    auth: AuthContext,
    membershipId: string,
    input: UpdateMemberInput,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const organizationId = requireOrganization(auth);
    const now = new Date();
    await withTenant(this.database, organizationId, async (tx) => {
      const membership = await tx.organizationMembership.findFirst({
        where: { id: membershipId, organizationId, deletedAt: null },
        include: { user: { select: { id: true, email: true } } },
      });
      if (!membership) {
        throw new NotFoundError('Member not found');
      }
      const targetUserId = membership.userId;
      const targetIsOwner = await this.hasOrganizationRole(tx, organizationId, targetUserId, 'org_owner');
      const changes: Record<string, unknown> = {};

      if (input.status !== undefined && input.status !== membership.status) {
        if (targetUserId === auth.user.id) {
          throw new ForbiddenError('You cannot change your own membership status.');
        }
        if (input.status === 'suspended' && targetIsOwner) {
          const otherOwners = await this.countActiveOwners(tx, organizationId, targetUserId);
          if (otherOwners === 0) {
            throw new AppError(
              'PRECONDITION_FAILED',
              412,
              'The last organization owner cannot be suspended. Assign another owner first.',
            );
          }
        }
        await tx.organizationMembership.update({
          where: { id: membership.id },
          data: { status: input.status },
        });
        if (input.status === 'suspended') {
          await tx.session.updateMany({
            where: { userId: targetUserId, revokedAt: null },
            data: { revokedAt: now, revokeReason: 'membership_suspended' },
          });
          await this.audit.record(tx, {
            organizationId,
            actorType: 'user',
            actorUserId: auth.user.id,
            action: 'member.suspended',
            resourceType: 'organization_membership',
            resourceId: membership.id,
            metadata: { userId: targetUserId, email: membership.user.email },
            ...metaFields(meta),
          });
        } else {
          await this.audit.record(tx, {
            organizationId,
            actorType: 'user',
            actorUserId: auth.user.id,
            action: 'member.reactivated',
            resourceType: 'organization_membership',
            resourceId: membership.id,
            metadata: { userId: targetUserId, email: membership.user.email },
            ...metaFields(meta),
          });
        }
        changes.status = input.status;
      }

      if (input.roleId !== undefined) {
        const role = await this.assertCanGrantRole(auth, tx, input.roleId);
        if (targetIsOwner && role.key !== 'org_owner') {
          const otherOwners = await this.countActiveOwners(tx, organizationId, targetUserId);
          if (otherOwners === 0) {
            throw new AppError(
              'PRECONDITION_FAILED',
              412,
              'The last organization owner cannot be moved to a different role.',
            );
          }
        }
        await tx.userRoleAssignment.deleteMany({
          where: { organizationId, userId: targetUserId, scopeType: 'organization', scopeId: null },
        });
        await tx.userRoleAssignment.create({
          data: {
            organizationId,
            userId: targetUserId,
            roleId: role.id,
            scopeType: 'organization',
            scopeId: null,
            assignedBy: auth.user.id,
          },
        });
        await tx.userRoleAssignment.updateMany({
          where: { organizationId, userId: targetUserId, scopeType: 'department' },
          data: { roleId: role.id },
        });
        changes.roleId = role.id;
        changes.roleKey = role.key;
      }

      if (input.departmentId !== undefined) {
        if (input.departmentId === null) {
          await tx.userRoleAssignment.deleteMany({
            where: { organizationId, userId: targetUserId, scopeType: 'department' },
          });
        } else {
          const department = await tx.department.findFirst({
            where: { id: input.departmentId, organizationId, deletedAt: null },
            select: { id: true },
          });
          if (!department) {
            throw new ValidationError('Department not found', [
              { path: 'departmentId', message: 'Choose an active department in this organization' },
            ]);
          }
          const primary = await tx.userRoleAssignment.findFirst({
            where: { organizationId, userId: targetUserId, scopeType: 'organization', scopeId: null },
            orderBy: { assignedAt: 'desc' },
            select: { roleId: true },
          });
          if (!primary) {
            throw new ValidationError('Assign a role before placing the member in a department', [
              { path: 'roleId', message: 'A role is required first' },
            ]);
          }
          await tx.userRoleAssignment.deleteMany({
            where: { organizationId, userId: targetUserId, scopeType: 'department' },
          });
          await tx.userRoleAssignment.create({
            data: {
              organizationId,
              userId: targetUserId,
              roleId: primary.roleId,
              scopeType: 'department',
              scopeId: department.id,
              assignedBy: auth.user.id,
            },
          });
        }
        changes.departmentId = input.departmentId;
      }

      if (input.teamIds !== undefined) {
        const teamIds = [...new Set(input.teamIds)];
        if (teamIds.length > 0) {
          const validTeams = await tx.team.findMany({
            where: { organizationId, id: { in: teamIds }, deletedAt: null },
            select: { id: true },
          });
          if (validTeams.length !== teamIds.length) {
            throw new ValidationError('One or more teams were not found', [
              { path: 'teamIds', message: 'Select existing teams in this organization' },
            ]);
          }
        }
        await tx.teamMember.deleteMany({ where: { organizationId, userId: targetUserId } });
        if (teamIds.length > 0) {
          await tx.teamMember.createMany({
            data: teamIds.map((teamId) => ({ organizationId, teamId, userId: targetUserId })),
          });
        }
        changes.teamIds = teamIds;
      }

      if (input.jobTitle !== undefined) {
        await tx.userProfile.updateMany({
          where: { userId: targetUserId },
          data: { jobTitle: input.jobTitle },
        });
        changes.jobTitle = input.jobTitle;
      }

      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'member.updated',
        resourceType: 'organization_membership',
        resourceId: membership.id,
        metadata: { userId: targetUserId, changes },
        ...metaFields(meta),
      });
    });
    return { message: 'Member updated.' };
  }

  async removeMember(
    auth: AuthContext,
    membershipId: string,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const organizationId = requireOrganization(auth);
    const now = new Date();
    await withTenant(this.database, organizationId, async (tx) => {
      const membership = await tx.organizationMembership.findFirst({
        where: { id: membershipId, organizationId, deletedAt: null },
        include: { user: { select: { email: true } } },
      });
      if (!membership) {
        throw new NotFoundError('Member not found');
      }
      if (membership.userId === auth.user.id) {
        throw new ForbiddenError('You cannot remove your own membership.');
      }
      const targetIsOwner = await this.hasOrganizationRole(
        tx,
        organizationId,
        membership.userId,
        'org_owner',
      );
      if (targetIsOwner) {
        const otherOwners = await this.countActiveOwners(tx, organizationId, membership.userId);
        if (otherOwners === 0) {
          throw new AppError(
            'PRECONDITION_FAILED',
            412,
            'The last organization owner cannot be removed. Assign another owner first.',
          );
        }
      }
      await tx.organizationMembership.update({
        where: { id: membership.id },
        data: { status: 'removed', deletedAt: now },
      });
      await tx.userRoleAssignment.deleteMany({
        where: { organizationId, userId: membership.userId },
      });
      await tx.teamMember.deleteMany({
        where: { organizationId, userId: membership.userId },
      });
      await tx.session.updateMany({
        where: { userId: membership.userId, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'membership_removed' },
      });
      if (targetIsOwner) {
        const replacementOwner = await this.findAnotherActiveOwner(
          tx,
          organizationId,
          membership.userId,
        );
        if (replacementOwner) {
          await tx.organization.update({
            where: { id: organizationId },
            data: { ownerUserId: replacementOwner },
          });
        }
      }
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        action: 'member.removed',
        resourceType: 'organization_membership',
        resourceId: membership.id,
        metadata: { userId: membership.userId, email: membership.user.email },
        ...metaFields(meta),
      });
    });
    return { message: 'Member removed from the organization.' };
  }

  private async decorateMembers(
    tx: TenantTransaction,
    organizationId: string,
    memberships: Array<{
      id: string;
      userId: string;
      status: string;
      memberType: string;
      joinedAt: Date | null;
      user: {
        id: string;
        email: string;
        status: string;
        lastLoginAt: Date | null;
        profile: {
          firstName: string;
          lastName: string;
          jobTitle: string | null;
          phone: string | null;
          preferences: unknown;
        } | null;
      };
    }>,
  ): Promise<MemberView[]> {
    const userIds = memberships.map((membership) => membership.userId);
    if (userIds.length === 0) {
      return [];
    }
    const [assignments, teamRows, departments] = await Promise.all([
      tx.userRoleAssignment.findMany({
        where: { organizationId, userId: { in: userIds } },
        include: { role: { select: { id: true, key: true, name: true, deletedAt: true } } },
      }),
      tx.teamMember.findMany({
        where: { organizationId, userId: { in: userIds } },
        include: { team: { select: { id: true, name: true, deletedAt: true } } },
      }),
      tx.department.findMany({
        where: { organizationId, deletedAt: null },
        select: { id: true, name: true },
      }),
    ]);
    const departmentById = new Map(departments.map((dept) => [dept.id, dept.name]));

    return memberships.map((membership) => {
      const userAssignments = assignments.filter(
        (assignment) => assignment.userId === membership.userId && !assignment.role.deletedAt,
      );
      const roles: MemberRoleView[] = userAssignments.map((assignment) => ({
        id: assignment.roleId,
        key: assignment.role.key,
        name: assignment.role.name,
      }));
      const departmentEntries: Array<{ id: string; name: string }> = [];
      const seenDepartments = new Set<string>();
      for (const assignment of userAssignments) {
        if (assignment.scopeType === 'department' && assignment.scopeId) {
          const name = departmentById.get(assignment.scopeId);
          if (name && !seenDepartments.has(assignment.scopeId)) {
            seenDepartments.add(assignment.scopeId);
            departmentEntries.push({ id: assignment.scopeId, name });
          }
        }
      }
      const teams = teamRows
        .filter((row) => row.userId === membership.userId && !row.team.deletedAt)
        .map((row) => ({ id: row.team.id, name: row.team.name }));
      return {
        membershipId: membership.id,
        userId: membership.userId,
        email: membership.user.email,
        status: membership.status,
        userStatus: membership.user.status,
        memberType: membership.memberType,
        firstName: membership.user.profile?.firstName ?? '',
        lastName: membership.user.profile?.lastName ?? '',
        jobTitle: membership.user.profile?.jobTitle ?? null,
        phone: membership.user.profile?.phone ?? null,
        avatarUrl: readAvatar(membership.user.profile?.preferences),
        joinedAt: membership.joinedAt ? membership.joinedAt.toISOString() : null,
        lastActiveAt: membership.user.lastLoginAt
          ? membership.user.lastLoginAt.toISOString()
          : null,
        roles,
        departments: departmentEntries,
        teams,
      };
    });
  }

  private async assertCanGrantRole(
    auth: AuthContext,
    tx: TenantTransaction,
    roleId: string,
  ): Promise<{ id: string; key: string; name: string }> {
    const role = await tx.role.findFirst({
      where: {
        id: roleId,
        organizationId: auth.organizationId,
        scope: 'organization',
        deletedAt: null,
      },
      include: { permissions: { include: { permission: { select: { key: true } } } } },
    });
    if (!role) {
      throw new ValidationError('Role not found in this organization', [
        { path: 'roleId', message: 'Choose an existing role' },
      ]);
    }
    if (!role.isAssignable) {
      throw new ForbiddenError('This role cannot be assigned to members.');
    }
    if (role.key === 'org_owner' && !auth.roleKeys.includes('org_owner')) {
      throw new ForbiddenError('Only an organization owner can grant the owner role.');
    }
    for (const rolePermission of role.permissions) {
      if (!auth.permissions.includes(rolePermission.permission.key)) {
        throw new ForbiddenError('You cannot grant permissions you do not have.');
      }
    }
    return { id: role.id, key: role.key, name: role.name };
  }

  private async hasOrganizationRole(
    tx: TenantTransaction,
    organizationId: string,
    userId: string,
    roleKey: string,
  ): Promise<boolean> {
    const count = await tx.userRoleAssignment.count({
      where: {
        organizationId,
        userId,
        scopeType: 'organization',
        scopeId: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        role: { organizationId, key: roleKey, deletedAt: null },
      },
    });
    return count > 0;
  }

  private async findAnotherActiveOwner(
    tx: TenantTransaction,
    organizationId: string,
    excludeUserId: string,
  ): Promise<string | null> {
    const activeMembers = await tx.organizationMembership.findMany({
      where: { organizationId, status: 'active', deletedAt: null, userId: { not: excludeUserId } },
      select: { userId: true },
    });
    const userIds = activeMembers.map((member) => member.userId);
    if (userIds.length === 0) {
      return null;
    }
    const owner = await tx.userRoleAssignment.findFirst({
      where: {
        organizationId,
        userId: { in: userIds },
        scopeType: 'organization',
        scopeId: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        role: { organizationId, key: 'org_owner', deletedAt: null },
      },
      orderBy: { assignedAt: 'asc' },
      select: { userId: true },
    });
    return owner?.userId ?? null;
  }

  private async countActiveOwners(
    tx: TenantTransaction,
    organizationId: string,
    excludeUserId?: string,
  ): Promise<number> {
    const activeMembers = await tx.organizationMembership.findMany({
      where: {
        organizationId,
        status: 'active',
        deletedAt: null,
        ...(excludeUserId ? { userId: { not: excludeUserId } } : {}),
      },
      select: { userId: true },
    });
    const userIds = activeMembers.map((member) => member.userId);
    if (userIds.length === 0) {
      return 0;
    }
    const owners = await tx.userRoleAssignment.findMany({
      where: {
        organizationId,
        userId: { in: userIds },
        scopeType: 'organization',
        scopeId: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        role: { organizationId, key: 'org_owner', deletedAt: null },
      },
      select: { userId: true },
    });
    return new Set(owners.map((owner) => owner.userId)).size;
  }
}
