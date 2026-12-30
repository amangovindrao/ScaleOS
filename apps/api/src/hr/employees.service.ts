import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@scaleos/database';
import type {
  DatabaseClient,
  EmploymentStatus,
  EmploymentType,
  WorkMode,
} from '@scaleos/database';
import { ConflictError, ForbiddenError, NotFoundError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  auditResource,
  canManageEmployees,
  emitOutboxEvent,
  ensureHrSettings,
  hasPermission,
  nextHrCode,
  pagination,
  parseDateOnly,
  parseOptionalDate,
  requireEmployee,
  scopedEmployeeWhere,
  stripCompensation,
  withHrTenant,
} from './hr-shared';

export interface EmployeeListQuery {
  search?: string;
  status?: EmploymentStatus;
  departmentId?: string;
  teamId?: string;
  employmentType?: EmploymentType;
  includeArchived?: boolean;
  page: number;
  pageSize: number;
}

export interface EmployeeInput {
  userId?: string | null;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  designation?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  managerId?: string | null;
  mentorId?: string | null;
  employmentType?: EmploymentType;
  status?: EmploymentStatus;
  joinDate: string;
  probationEndDate?: string | null;
  confirmationDate?: string | null;
  endDate?: string | null;
  workLocation?: string | null;
  workMode?: WorkMode;
  dateOfBirth?: string | null;
  skills?: string[];
  qualifications?: unknown;
  experience?: unknown;
  compensation?: unknown;
  responsibilities?: string | null;
  profilePhotoUrl?: string | null;
}

const TRACKED_FIELDS = [
  'designation',
  'departmentId',
  'teamId',
  'managerId',
  'mentorId',
  'employmentType',
  'status',
  'workMode',
  'designation',
  'compensation',
] as const;

@Injectable()
export class EmployeesService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async getSettings(auth: AuthContext) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => ensureHrSettings(tx, organizationId));
  }

  async updateSettings(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      await ensureHrSettings(tx, organizationId);
      const settings = await tx.hrSetting.update({ where: { id: organizationId }, data: body as never });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.settings.updated',
        resourceType: 'hr_setting',
        resourceId: organizationId,
        afterState: settings,
      });
      return settings;
    });
  }

  async list(auth: AuthContext, query: EmployeeListQuery) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.EmployeeWhereInput = {
        ...scopedEmployeeWhere(auth, organizationId),
        ...(query.includeArchived && canManageEmployees(auth) ? {} : { archivedAt: null }),
        ...(query.status ? { status: query.status } : {}),
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        ...(query.teamId ? { teamId: query.teamId } : {}),
        ...(query.employmentType ? { employmentType: query.employmentType } : {}),
        ...(query.search
          ? {
              OR: [
                { firstName: { contains: query.search, mode: 'insensitive' } },
                { lastName: { contains: query.search, mode: 'insensitive' } },
                { email: { contains: query.search, mode: 'insensitive' } },
                { employeeCode: { contains: query.search, mode: 'insensitive' } },
                { designation: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      };
      const [items, total] = await Promise.all([
        tx.employee.findMany({
          where,
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
          ...pagination(query),
        }),
        tx.employee.count({ where }),
      ]);
      return { items: items.map((item) => stripCompensation(auth, item)), total, page: query.page, pageSize: query.pageSize };
    });
  }

  async get(auth: AuthContext, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const employee = await requireEmployee(tx, organizationId, id, auth);
      return stripCompensation(auth, employee);
    });
  }

  async create(auth: AuthContext, meta: RequestMeta | undefined, body: EmployeeInput) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const employeeCode = await nextHrCode(tx, organizationId, 'employee');
      if (body.email) {
        const duplicate = await tx.employee.findFirst({
          where: { organizationId, email: body.email, archivedAt: null },
          select: { id: true },
        });
        if (duplicate) throw new ConflictError('An employee with this email already exists');
      }
      if (body.userId) {
        const linked = await tx.employee.findFirst({ where: { userId: body.userId }, select: { id: true } });
        if (linked) throw new ConflictError('This user is already linked to an employee record');
      }
      const created = await tx.employee.create({
        data: {
          organizationId,
          employeeCode,
          userId: body.userId ?? null,
          firstName: body.firstName,
          lastName: body.lastName,
          email: body.email ?? null,
          phone: body.phone ?? null,
          designation: body.designation ?? null,
          departmentId: body.departmentId ?? null,
          teamId: body.teamId ?? null,
          managerId: body.managerId ?? null,
          mentorId: body.mentorId ?? null,
          employmentType: body.employmentType ?? 'full_time',
          status: body.status ?? 'onboarding',
          joinDate: parseDateOnly(body.joinDate),
          probationEndDate: parseOptionalDate(body.probationEndDate),
          confirmationDate: parseOptionalDate(body.confirmationDate),
          endDate: parseOptionalDate(body.endDate),
          workLocation: body.workLocation ?? null,
          workMode: body.workMode ?? 'office',
          dateOfBirth: parseOptionalDate(body.dateOfBirth),
          skills: body.skills ?? [],
          qualifications: (body.qualifications ?? []),
          experience: (body.experience ?? []),
          compensation: body.compensation === undefined || body.compensation === null ? undefined : (body.compensation as Prisma.InputJsonValue),
          responsibilities: body.responsibilities ?? null,
          profilePhotoUrl: body.profilePhotoUrl ?? null,
          createdBy: auth.user.id,
        },
      });
      await tx.employmentHistory.create({
        data: {
          organizationId,
          employeeId: created.id,
          changeType: 'hired',
          effectiveDate: created.joinDate,
          newValue: { employeeCode, designation: created.designation, status: created.status },
          actorUserId: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.employee.created',
        resourceType: 'employee',
        resourceId: created.id,
        afterState: stripCompensation(auth, created),
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'hr.employee.created',
        aggregateType: 'employee',
        aggregateId: created.id,
        payload: { employeeId: created.id, employeeCode },
      });
      return stripCompensation(auth, created);
    });
  }

  async update(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Partial<EmployeeInput>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await requireEmployee(tx, organizationId, id, auth);
      if (!canManageEmployees(auth)) throw new ForbiddenError('You cannot edit employee records');
      const data: Prisma.EmployeeUpdateInput = {};
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const changes: Array<{ changeType: string; previousValue: unknown; newValue: unknown }> = [];
      const assign = (key: keyof EmployeeInput, value: unknown) => {
        if (value === undefined) return;
        (data as Record<string, unknown>)[key] = value;
      };
      assign('firstName', body.firstName);
      assign('lastName', body.lastName);
      assign('email', body.email);
      assign('phone', body.phone);
      assign('designation', body.designation);
      assign('departmentId', body.departmentId);
      assign('teamId', body.teamId);
      assign('managerId', body.managerId);
      assign('mentorId', body.mentorId);
      assign('employmentType', body.employmentType);
      assign('status', body.status);
      assign('workLocation', body.workLocation);
      assign('workMode', body.workMode);
      assign('skills', body.skills);
      assign('responsibilities', body.responsibilities);
      assign('profilePhotoUrl', body.profilePhotoUrl);
      if (body.joinDate !== undefined) data.joinDate = parseDateOnly(body.joinDate);
      if (body.probationEndDate !== undefined) data.probationEndDate = parseOptionalDate(body.probationEndDate);
      if (body.confirmationDate !== undefined) data.confirmationDate = parseOptionalDate(body.confirmationDate);
      if (body.endDate !== undefined) data.endDate = parseOptionalDate(body.endDate);
      if (body.dateOfBirth !== undefined) data.dateOfBirth = parseOptionalDate(body.dateOfBirth);
      if (body.qualifications !== undefined) data.qualifications = body.qualifications as Prisma.InputJsonValue;
      if (body.experience !== undefined) data.experience = body.experience as Prisma.InputJsonValue;
      if (body.compensation !== undefined) {
        data.compensation = body.compensation === null ? Prisma.JsonNull : (body.compensation);
      }
      if (body.status === 'archived') data.archivedAt = new Date();
      for (const field of TRACKED_FIELDS) {
        const next = (body as Record<string, unknown>)[field];
        if (next === undefined) continue;
        const prev = (existing as Record<string, unknown>)[field];
        if (JSON.stringify(prev ?? null) !== JSON.stringify(next ?? null)) {
          before[field] = prev ?? null;
          after[field] = next ?? null;
          changes.push({ changeType: field, previousValue: prev ?? null, newValue: next ?? null });
          if (field === 'status' && next === 'offboarded' && !body.endDate) {
            data.endDate = new Date();
          }
        }
      }
      const updated = await tx.employee.update({ where: { id }, data });
      for (const change of changes) {
        await tx.employmentHistory.create({
          data: {
            organizationId,
            employeeId: id,
            changeType: change.changeType,
            effectiveDate: new Date(),
            previousValue: change.previousValue === null ? Prisma.JsonNull : (change.previousValue as Prisma.InputJsonValue),
            newValue: change.newValue === null ? Prisma.JsonNull : (change.newValue as Prisma.InputJsonValue),
            actorUserId: auth.user.id,
          },
        });
      }
      if (changes.some((change) => change.changeType === 'status')) {
        await tx.employmentHistory.create({
          data: {
            organizationId,
            employeeId: id,
            changeType: 'status_changed',
            effectiveDate: new Date(),
            previousValue: { status: existing.status },
            newValue: { status: updated.status },
            actorUserId: auth.user.id,
          },
        });
      }
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.employee.updated',
        resourceType: 'employee',
        resourceId: id,
        beforeState: before,
        afterState: after,
      });
      return stripCompensation(auth, updated);
    });
  }

  async archive(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.employee.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Employee not found');
      const updated = await tx.employee.update({
        where: { id },
        data: { status: 'archived', archivedAt: new Date(), endDate: existing.endDate ?? new Date() },
      });
      await tx.employmentHistory.create({
        data: {
          organizationId,
          employeeId: id,
          changeType: 'archived',
          effectiveDate: new Date(),
          previousValue: { status: existing.status },
          newValue: { status: 'archived' },
          actorUserId: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.employee.archived',
        resourceType: 'employee',
        resourceId: id,
      });
      return stripCompensation(auth, updated);
    });
  }

  async history(auth: AuthContext, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      await requireEmployee(tx, organizationId, id, auth);
      return tx.employmentHistory.findMany({
        where: { organizationId, employeeId: id },
        orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
        take: 200,
      });
    });
  }

  async listChecklists(auth: AuthContext, query: { employeeId?: string; internId?: string; status?: string }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.HrChecklistWhereInput = { organizationId };
      if (query.employeeId) where.employeeId = query.employeeId;
      if (query.internId) where.internId = query.internId;
      if (query.status) where.status = query.status as Prisma.EnumChecklistStatusFilter['equals'];
      if (!canManageEmployees(auth)) {
        const employee = await tx.employee.findFirst({ where: { organizationId, userId: auth.user.id }, select: { id: true } });
        const intern = await tx.intern.findFirst({ where: { organizationId, userId: auth.user.id }, select: { id: true } });
        where.AND = [
          {
            OR: [
              ...(employee ? [{ employeeId: employee.id }] : []),
              ...(intern ? [{ internId: intern.id }] : []),
              { employeeId: null, internId: null },
            ],
          },
        ];
      }
      return tx.hrChecklist.findMany({
        where,
        include: { items: { orderBy: { sortOrder: 'asc' } } },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
    });
  }

  async createChecklist(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: {
      subjectType: 'employee' | 'intern';
      employeeId?: string | null;
      internId?: string | null;
      kind?: string;
      dueDate?: string | null;
      items: Array<{ title: string; description?: string | null; category?: string; assigneeRole?: string | null; isRequired?: boolean }>;
    },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      if (body.subjectType === 'employee') {
        if (!body.employeeId || body.internId) throw new ConflictError('Exactly one employee subject is required');
        const employee = await tx.employee.findFirst({ where: { id: body.employeeId, organizationId }, select: { id: true } });
        if (!employee) throw new NotFoundError('Employee not found');
      } else {
        if (!body.internId || body.employeeId) throw new ConflictError('Exactly one intern subject is required');
        const intern = await tx.intern.findFirst({ where: { id: body.internId, organizationId }, select: { id: true } });
        if (!intern) throw new NotFoundError('Intern not found');
      }
      const checklist = await tx.hrChecklist.create({
        data: {
          organizationId,
          subjectType: body.subjectType,
          employeeId: body.subjectType === 'employee' ? body.employeeId ?? null : null,
          internId: body.subjectType === 'intern' ? body.internId ?? null : null,
          kind: body.kind ?? 'onboarding',
          dueDate: parseOptionalDate(body.dueDate),
          createdBy: auth.user.id,
          items: {
            create: body.items.map((item, index) => ({
              organizationId,
              title: item.title,
              description: item.description ?? null,
              category: item.category ?? 'general',
              assigneeRole: item.assigneeRole ?? null,
              isRequired: item.isRequired ?? true,
              sortOrder: index,
            })),
          },
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.checklist.created',
        resourceType: 'hr_checklist',
        resourceId: checklist.id,
      });
      return checklist;
    });
  }

  async completeChecklistItem(auth: AuthContext, meta: RequestMeta | undefined, itemId: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const item = await tx.hrChecklistItem.findFirst({
        where: { id: itemId, organizationId },
        include: { checklist: true },
      });
      if (!item) throw new NotFoundError('Checklist item not found');
      const updatedItem = await tx.hrChecklistItem.update({
        where: { id: itemId },
        data: { status: 'completed', completedBy: auth.user.id, completedAt: new Date() },
      });
      const remaining = await tx.hrChecklistItem.count({
        where: { organizationId, checklistId: item.checklistId, isRequired: true, status: { not: 'completed' } },
      });
      const checklist = await tx.hrChecklist.update({
        where: { id: item.checklistId },
        data:
          remaining === 0
            ? { status: 'completed', completedAt: new Date() }
            : { status: 'in_progress' },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.checklist_item.completed',
        resourceType: 'hr_checklist_item',
        resourceId: itemId,
        metadata: { checklistId: item.checklistId },
      });
      return { item: updatedItem, checklist };
    });
  }

  async listDocuments(auth: AuthContext, query: { employeeId?: string; internId?: string }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.EmploymentDocumentWhereInput = { organizationId, status: { not: 'deleted' } };
      if (query.employeeId) where.employeeId = query.employeeId;
      if (query.internId) where.internId = query.internId;
      if (!hasPermission(auth, 'hr.documents.read') || !canManageEmployees(auth)) {
        const employee = await tx.employee.findFirst({ where: { organizationId, userId: auth.user.id }, select: { id: true } });
        const intern = await tx.intern.findFirst({ where: { organizationId, userId: auth.user.id }, select: { id: true } });
        where.AND = [
          { visibleToSubject: true },
          {
            OR: [
              ...(employee ? [{ employeeId: employee.id }] : []),
              ...(intern ? [{ internId: intern.id }] : []),
            ],
          },
        ];
        if (!employee && !intern) return [];
      }
      return tx.employmentDocument.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
    });
  }

  async createDocument(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: {
      employeeId?: string | null;
      internId?: string | null;
      documentType: string;
      title: string;
      fileId?: string | null;
      visibleToSubject?: boolean;
      expiresAt?: string | null;
      notes?: string | null;
    },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      if (!body.employeeId === !body.internId) {
        throw new ConflictError('Exactly one of employeeId or internId is required');
      }
      if (body.employeeId) {
        const employee = await tx.employee.findFirst({ where: { id: body.employeeId, organizationId }, select: { id: true } });
        if (!employee) throw new NotFoundError('Employee not found');
      }
      if (body.internId) {
        const intern = await tx.intern.findFirst({ where: { id: body.internId, organizationId }, select: { id: true } });
        if (!intern) throw new NotFoundError('Intern not found');
      }
      const document = await tx.employmentDocument.create({
        data: {
          organizationId,
          employeeId: body.employeeId ?? null,
          internId: body.internId ?? null,
          documentType: body.documentType,
          title: body.title,
          fileId: body.fileId ?? null,
          visibleToSubject: body.visibleToSubject ?? false,
          expiresAt: parseOptionalDate(body.expiresAt),
          notes: body.notes ?? null,
          uploadedBy: auth.user.id,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.document.created',
        resourceType: 'employment_document',
        resourceId: document.id,
        afterState: document,
      });
      return document;
    });
  }

  async accessDocument(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const document = await tx.employmentDocument.findFirst({
        where: { id, organizationId, status: { not: 'deleted' } },
      });
      if (!document) throw new NotFoundError('Document not found');
      const privileged = canManageEmployees(auth) && hasPermission(auth, 'hr.documents.read');
      if (!privileged) {
        const [employee, intern] = await Promise.all([
          document.employeeId
            ? tx.employee.findFirst({ where: { id: document.employeeId, organizationId, userId: auth.user.id }, select: { id: true } })
            : Promise.resolve(null),
          document.internId
            ? tx.intern.findFirst({ where: { id: document.internId, organizationId, userId: auth.user.id }, select: { id: true } })
            : Promise.resolve(null),
        ]);
        if (!document.visibleToSubject || (!employee && !intern)) {
          throw new ForbiddenError('You do not have access to this document');
        }
      }
      await tx.documentAccessLog.create({
        data: { organizationId, documentId: id, userId: auth.user.id, action: 'view' },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.document.viewed',
        resourceType: 'employment_document',
        resourceId: id,
      });
      return document;
    });
  }

  async updateDocument(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    body: {
      title?: string;
      documentType?: string;
      fileId?: string | null;
      status?: 'active' | 'expired' | 'superseded' | 'deleted';
      visibleToSubject?: boolean;
      expiresAt?: string | null;
      notes?: string | null;
    },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.employmentDocument.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Document not found');
      const updated = await tx.employmentDocument.update({
        where: { id },
        data: {
          title: body.title ?? undefined,
          documentType: body.documentType ?? undefined,
          fileId: body.fileId === undefined ? undefined : body.fileId,
          status: body.status ?? undefined,
          visibleToSubject: body.visibleToSubject ?? undefined,
          expiresAt: body.expiresAt === undefined ? undefined : parseOptionalDate(body.expiresAt),
          notes: body.notes === undefined ? undefined : body.notes,
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.document.updated',
        resourceType: 'employment_document',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }
}
