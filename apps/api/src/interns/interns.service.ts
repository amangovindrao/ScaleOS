import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { withPlatformAccess, withTenant, type DatabaseClient } from '@scaleos/database';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@scaleos/shared';
import { ORGANIZATION_ROLE_TEMPLATES, expandRoleTemplate } from '@scaleos/permissions';
import type { AuthContext } from '../auth/auth.types';
import { hashPassword } from '../auth/crypto';
import { parseCsv, parseXlsx, toCsv } from '../crm/tabular';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';

function generatedPassword() {
  return `In${randomBytes(9).toString('base64url')}9A`;
}

function day(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) throw new ValidationError('Enter a valid date.');
  return date;
}

function batchCode(name: string) {
  return `${name.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 24).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
}

@Injectable()
export class InternsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
  ) {}

  private scope(auth: AuthContext) {
    if (!auth.organizationId) throw new ForbiddenError('An active organization is required.');
    return auth.organizationId;
  }

  private canManage(auth: AuthContext) {
    return (
      auth.permissions.includes('platform.members.create') ||
      auth.permissions.includes('hr.interns.create') ||
      auth.roleKeys.includes('org_owner')
    );
  }

  listPrograms(auth: AuthContext) {
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => ({
      items: (
        await tx.internshipProgram.findMany({
          where: { organizationId: orgId, archivedAt: null },
          orderBy: { startDate: 'desc' },
          include: { _count: { select: { interns: true } } },
        })
      ).map((item) => ({
        ...item,
        startsOn: item.startDate,
        endsOn: item.endDate,
      })),
    }));
  }

  createProgram(
    auth: AuthContext,
    input: { name: string; description?: string; startsOn: string; endsOn: string },
  ) {
    if (!this.canManage(auth)) throw new ForbiddenError('Only the agency owner can create internship programs.');
    const orgId = this.scope(auth);
    const startDate = day(input.startsOn);
    const endDate = day(input.endsOn);
    if (endDate < startDate) throw new ValidationError('The program end date must be after the start date.');
    return withTenant(this.db, orgId, (tx) =>
      tx.internshipProgram.create({
        data: {
          organizationId: orgId,
          name: input.name.trim(),
          batchCode: batchCode(input.name),
          description: input.description?.trim() || null,
          startDate,
          endDate,
          status: 'active',
          createdBy: auth.user.id,
        },
      }),
    );
  }

  listInterns(auth: AuthContext, programId?: string) {
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => ({
      items: await tx.intern.findMany({
        where: { organizationId: orgId, archivedAt: null, ...(programId ? { programId } : {}) },
        orderBy: { createdAt: 'desc' },
        include: { program: { select: { id: true, name: true } } },
      }),
    }));
  }

  async createIntern(
    auth: AuthContext,
    input: {
      programId: string;
      email: string;
      firstName: string;
      lastName: string;
      college?: string;
      phone?: string;
      teamId?: string;
      projectId?: string;
    },
  ) {
    if (!this.canManage(auth)) throw new ForbiddenError('Only the agency owner can create intern logins.');
    const orgId = this.scope(auth);
    const email = input.email.trim().toLowerCase();
    const program = await withTenant(this.db, orgId, (tx) =>
      tx.internshipProgram.findFirst({ where: { id: input.programId, organizationId: orgId } }),
    );
    if (!program) throw new NotFoundError('Create an internship program first.');
    const password = generatedPassword();
    const passwordHash = await hashPassword(password);
    const userId = await withPlatformAccess(this.platform, async (tx) => {
      const existing = await tx.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
      });
      if (existing) throw new ConflictError('An account with this email already exists.');
      const user = await tx.user.create({
        data: {
          email,
          passwordHash,
          status: 'active',
          emailVerifiedAt: new Date(),
          profile: { create: { firstName: input.firstName.trim(), lastName: input.lastName.trim() } },
        },
      });
      await tx.organizationMembership.create({
        data: {
          organizationId: orgId,
          userId: user.id,
          memberType: 'internal',
          status: 'active',
          joinedAt: new Date(),
          invitedBy: auth.user.id,
        },
      });
      const roleId = await this.ensureInternRole(tx, orgId);
      await tx.userRoleAssignment.create({
        data: {
          organizationId: orgId,
          userId: user.id,
          roleId,
          scopeType: 'organization',
          assignedBy: auth.user.id,
        },
      });
      return user.id;
    });
    const intern = await withTenant(this.db, orgId, async (tx) => {
      const row = await tx.intern.create({
        data: {
          organizationId: orgId,
          programId: program.id,
          userId,
          internCode: `INT-${randomBytes(3).toString('hex').toUpperCase()}`,
          email,
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          college: input.college?.trim() || null,
          phone: input.phone?.trim() || null,
          teamId: input.teamId || null,
          startDate: program.startDate,
          endDate: program.endDate,
          status: 'active',
          createdBy: auth.user.id,
        },
      });
      if (input.teamId) {
        await tx.teamMember.upsert({
          where: { teamId_userId: { teamId: input.teamId, userId } },
          create: { teamId: input.teamId, userId, organizationId: orgId },
          update: {},
        });
      }
      if (input.projectId) {
        await tx.projectMember.upsert({
          where: { projectId_userId: { projectId: input.projectId, userId } },
          create: {
            organizationId: orgId,
            projectId: input.projectId,
            userId,
            role: 'intern',
            addedBy: auth.user.id,
          },
          update: {},
        });
      }
      return row;
    });
    return { intern, login: { email, password, url: '/intern' } };
  }

  async importInterns(
    auth: AuthContext,
    input: { programId: string; fileName: string; content?: string; contentBase64?: string },
  ) {
    const sheet = input.contentBase64
      ? parseXlsx(Buffer.from(input.contentBase64, 'base64'))
      : parseCsv(input.content ?? '');
    const created: Array<{ email: string; password: string }> = [];
    const skipped: string[] = [];
    for (const row of sheet.rows) {
      const email = (row.email || row.Email || '').trim();
      const firstName = (row.firstName || row.first_name || row.FirstName || '').trim();
      const lastName = (row.lastName || row.last_name || row.LastName || 'Intern').trim();
      if (!email || !firstName) {
        skipped.push(email || 'missing email');
        continue;
      }
      try {
        const result = await this.createIntern(auth, {
          programId: input.programId,
          email,
          firstName,
          lastName,
          college: row.college || row.College,
          phone: row.phone || row.Phone,
        });
        created.push(result.login);
      } catch {
        skipped.push(email);
      }
    }
    return { created, skipped, fileName: input.fileName };
  }

  exportInterns(auth: AuthContext, programId?: string) {
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => {
      const rows = await tx.intern.findMany({
        where: { organizationId: orgId, archivedAt: null, ...(programId ? { programId } : {}) },
        include: { program: { select: { name: true } } },
      });
      return {
        csv: toCsv(
          ['firstName', 'lastName', 'email', 'college', 'phone', 'program', 'status'],
          rows.map((row) => ({
            firstName: row.firstName,
            lastName: row.lastName,
            email: row.email,
            college: row.college,
            phone: row.phone,
            program: row.program?.name ?? '',
            status: row.status,
          })),
        ),
      };
    });
  }

  async assignIntern(
    auth: AuthContext,
    internId: string,
    input: { teamId?: string | null; projectId?: string | null },
  ) {
    if (!this.canManage(auth)) throw new ForbiddenError();
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => {
      const intern = await tx.intern.findFirst({ where: { id: internId, organizationId: orgId } });
      if (!intern?.userId) throw new NotFoundError();
      if (input.teamId) {
        await tx.teamMember.upsert({
          where: { teamId_userId: { teamId: input.teamId, userId: intern.userId } },
          create: { teamId: input.teamId, userId: intern.userId, organizationId: orgId },
          update: {},
        });
      }
      if (input.projectId) {
        await tx.projectMember.upsert({
          where: { projectId_userId: { projectId: input.projectId, userId: intern.userId } },
          create: {
            organizationId: orgId,
            projectId: input.projectId,
            userId: intern.userId,
            role: 'intern',
            addedBy: auth.user.id,
          },
          update: {},
        });
      }
      return tx.intern.update({
        where: { id: intern.id },
        data: { teamId: input.teamId === undefined ? intern.teamId : input.teamId },
      });
    });
  }

  createAssignment(
    auth: AuthContext,
    input: { internId: string; title: string; description: string; dueAt?: string },
  ) {
    if (!this.canManage(auth)) throw new ForbiddenError();
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => {
      const intern = await tx.intern.findFirst({ where: { id: input.internId, organizationId: orgId } });
      if (!intern) throw new NotFoundError();
      return tx.internAssignment.create({
        data: {
          organizationId: orgId,
          internId: intern.id,
          title: input.title.trim(),
          description: input.description.trim(),
          dueAt: input.dueAt ? new Date(input.dueAt) : null,
          createdBy: auth.user.id,
        },
      });
    });
  }

  reviewSubmission(auth: AuthContext, submissionId: string, input: { feedback?: string; score?: number }) {
    if (!this.canManage(auth)) throw new ForbiddenError();
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => {
      const submission = await tx.internSubmission.findFirst({
        where: { id: submissionId, organizationId: orgId },
      });
      if (!submission) throw new NotFoundError();
      await tx.internAssignment.update({
        where: { id: submission.assignmentId },
        data: { status: 'reviewed' },
      });
      return tx.internSubmission.update({
        where: { id: submission.id },
        data: { feedback: input.feedback?.trim() || null, score: input.score ?? null },
      });
    });
  }

  async myPanel(auth: AuthContext) {
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => {
      const intern = await tx.intern.findFirst({
        where: { organizationId: orgId, userId: auth.user.id, archivedAt: null },
        include: { program: true },
      });
      if (!intern) throw new ForbiddenError('This account is not an intern login.');
      const assignments = await tx.internAssignment.findMany({
        where: { organizationId: orgId, internId: intern.id },
        orderBy: { createdAt: 'desc' },
        include: { submissions: { orderBy: { submittedAt: 'desc' }, take: 1 } },
      });
      const checkIns = await tx.internCheckIn.findMany({
        where: { organizationId: orgId, internId: intern.id },
        orderBy: { createdAt: 'desc' },
        take: 10,
      });
      return {
        intern: {
          ...intern,
          startsOn: intern.startDate,
          endsOn: intern.endDate,
          program: intern.program ?? { name: 'Internship', description: null },
        },
        assignments,
        checkIns,
      };
    });
  }

  async myWork(auth: AuthContext) {
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => {
      const [leads, clients] = await Promise.all([
        tx.lead.findMany({
          where: { organizationId: orgId, assignedToUserId: auth.user.id, deletedAt: null },
          orderBy: { nextFollowUpAt: 'asc' },
          take: 50,
          select: {
            id: true,
            name: true,
            companyName: true,
            nextFollowUpAt: true,
            notes: true,
            email: true,
            phone: true,
          },
        }),
        tx.client.findMany({
          where: { organizationId: orgId, assignedToUserId: auth.user.id, deletedAt: null },
          orderBy: { nextFollowUpAt: 'asc' },
          take: 50,
          select: {
            id: true,
            name: true,
            nextFollowUpAt: true,
            followUpNote: true,
            email: true,
            phone: true,
            status: true,
          },
        }),
      ]);
      return { leads, clients };
    });
  }

  async submit(auth: AuthContext, assignmentId: string, body: string) {
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => {
      const intern = await tx.intern.findFirst({
        where: { organizationId: orgId, userId: auth.user.id },
      });
      if (!intern) throw new ForbiddenError();
      const assignment = await tx.internAssignment.findFirst({
        where: { id: assignmentId, internId: intern.id, organizationId: orgId },
      });
      if (!assignment) throw new NotFoundError();
      const submission = await tx.internSubmission.create({
        data: {
          organizationId: orgId,
          assignmentId: assignment.id,
          internId: intern.id,
          body: body.trim(),
        },
      });
      await tx.internAssignment.update({
        where: { id: assignment.id },
        data: { status: 'submitted' },
      });
      return submission;
    });
  }

  async checkIn(auth: AuthContext, note: string, workedOn?: string) {
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => {
      const intern = await tx.intern.findFirst({
        where: { organizationId: orgId, userId: auth.user.id },
      });
      if (!intern) throw new ForbiddenError();
      return tx.internCheckIn.create({
        data: {
          organizationId: orgId,
          internId: intern.id,
          note: note.trim(),
          workedOn: workedOn?.trim() || null,
        },
      });
    });
  }

  reviewBoard(auth: AuthContext, internId: string) {
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => {
      const intern = await tx.intern.findFirst({ where: { id: internId, organizationId: orgId } });
      if (!intern) throw new NotFoundError();
      const [assignments, reports] = await Promise.all([
        tx.internAssignment.findMany({
          where: { organizationId: orgId, internId },
          include: { submissions: { orderBy: { submittedAt: 'desc' } } },
          orderBy: { createdAt: 'desc' },
        }),
        tx.internCheckIn.findMany({
          where: { organizationId: orgId, internId },
          orderBy: { createdAt: 'desc' },
          take: 30,
        }),
      ]);
      return { intern, assignments, reports };
    });
  }

  ownerAssignments(auth: AuthContext, internId: string) {
    const orgId = this.scope(auth);
    return withTenant(this.db, orgId, async (tx) => ({
      items: await tx.internAssignment.findMany({
        where: { organizationId: orgId, internId },
        include: { submissions: true },
        orderBy: { createdAt: 'desc' },
      }),
    }));
  }

  private async ensureInternRole(
    tx: {
      role: DatabaseClient['role'];
      permission: DatabaseClient['permission'];
      rolePermission: DatabaseClient['rolePermission'];
    },
    organizationId: string,
  ) {
    const existing = await tx.role.findFirst({
      where: { organizationId, key: 'intern', deletedAt: null },
    });
    if (existing) return existing.id;
    const template = ORGANIZATION_ROLE_TEMPLATES.find((item) => item.key === 'intern');
    if (!template) throw new ValidationError('The intern role is not configured.');
    const role = await tx.role.create({
      data: {
        organizationId,
        scope: 'organization',
        key: 'intern',
        name: template.name,
        description: template.description,
        isSystem: true,
        isAssignable: true,
      },
    });
    const permissions = await tx.permission.findMany({
      where: { scope: 'organization' },
      select: { id: true, key: true },
    });
    const byKey = new Map(permissions.map((item) => [item.key, item.id]));
    const data = expandRoleTemplate(template)
      .map((key) => byKey.get(key))
      .filter((id): id is string => Boolean(id))
      .map((permissionId) => ({ roleId: role.id, permissionId, organizationId }));
    if (data.length) await tx.rolePermission.createMany({ data });
    return role.id;
  }
}
