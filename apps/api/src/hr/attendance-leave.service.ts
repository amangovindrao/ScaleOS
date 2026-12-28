import { Inject, Injectable } from '@nestjs/common';
import type {
  AttendanceSource,
  AttendanceStatus,
  DatabaseClient,
  LeaveCategory,
  LeaveRequestStatus,
  Prisma,
  TenantTransaction,
} from '@scaleon/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@scaleon/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  applyApprovalToBalance,
  applyRejectionToBalance,
  calculateLeaveDays,
  canApplyForLeave,
  evaluateAttendance,
  utcDateKey,
  type AttendanceSettingsInput,
} from './hr-logic';
import {
  auditResource,
  canApproveAttendance,
  canApproveLeave,
  dispatchWorkflowEvents,
  emitOutboxEvent,
  employeeForUser,
  ensureAttendanceSettings,
  hasPermission,
  internForUser,
  pagination,
  asText,
  parseDateOnly,
  withHrTenant,
  type HrWorkflowEvent,
} from './hr-shared';

interface SubjectRef {
  employeeId: string | null;
  internId: string | null;
}

function subjectWhere(subject: SubjectRef) {
  return subject.employeeId ? { employeeId: subject.employeeId } : { internId: subject.internId };
}

function toSettings(settings: {
  workDays: number[];
  shiftStart: string;
  shiftEnd: string;
  graceMinutes: number;
  halfDayMinutes: number;
  fullDayMinutes: number;
}): AttendanceSettingsInput {
  return {
    workDays: settings.workDays,
    shiftStart: settings.shiftStart,
    shiftEnd: settings.shiftEnd,
    graceMinutes: settings.graceMinutes,
    halfDayMinutes: settings.halfDayMinutes,
    fullDayMinutes: settings.fullDayMinutes,
  };
}

function dayBounds(dateKey: string): { start: Date; end: Date } {
  const start = new Date(`${dateKey}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime())) throw new ValidationError('Invalid date');
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000 - 1);
  return { start, end };
}

@Injectable()
export class AttendanceLeaveService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async getAttendanceSettings(auth: AuthContext) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => ensureAttendanceSettings(tx, organizationId));
  }

  async updateAttendanceSettings(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await ensureAttendanceSettings(tx, organizationId);
      if (body.workDays !== undefined) {
        const workDays = body.workDays as number[];
        if (!Array.isArray(workDays) || workDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
          throw new ValidationError('workDays must be integers between 0 and 6');
        }
      }
      const updated = await tx.attendanceSetting.update({
        where: { id: existing.id },
        data: {
          workDays: body.workDays === undefined ? undefined : (body.workDays as number[]),
          shiftStart: body.shiftStart === undefined ? undefined : asText(body.shiftStart),
          shiftEnd: body.shiftEnd === undefined ? undefined : asText(body.shiftEnd),
          graceMinutes: body.graceMinutes === undefined ? undefined : Number(body.graceMinutes),
          halfDayMinutes: body.halfDayMinutes === undefined ? undefined : Number(body.halfDayMinutes),
          fullDayMinutes: body.fullDayMinutes === undefined ? undefined : Number(body.fullDayMinutes),
          allowSelfCheckIn: body.allowSelfCheckIn === undefined ? undefined : Boolean(body.allowSelfCheckIn),
          allowRemote: body.allowRemote === undefined ? undefined : Boolean(body.allowRemote),
          leaveApprovalLevels: body.leaveApprovalLevels === undefined ? undefined : Number(body.leaveApprovalLevels),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.attendance_settings.updated',
        resourceType: 'attendance_setting',
        resourceId: existing.id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async listShifts(auth: AuthContext) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.shift.findMany({ where: { organizationId, isActive: true }, orderBy: { name: 'asc' } }),
    );
  }

  async createShift(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const shift = await tx.shift.create({
        data: {
          organizationId,
          name: asText(body.name),
          startTime: asText(body.startTime),
          endTime: asText(body.endTime),
          departmentId: (body.departmentId as string | null | undefined) ?? null,
          graceMinutes: Number(body.graceMinutes ?? 10),
          isActive: body.isActive === undefined ? true : Boolean(body.isActive),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.shift.created',
        resourceType: 'shift',
        resourceId: shift.id,
        afterState: shift,
      });
      return shift;
    });
  }

  async updateShift(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.shift.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Shift not found');
      const updated = await tx.shift.update({
        where: { id },
        data: {
          name: body.name === undefined ? undefined : asText(body.name),
          startTime: body.startTime === undefined ? undefined : asText(body.startTime),
          endTime: body.endTime === undefined ? undefined : asText(body.endTime),
          departmentId: body.departmentId === undefined ? undefined : ((body.departmentId as string | null) ?? null),
          graceMinutes: body.graceMinutes === undefined ? undefined : Number(body.graceMinutes),
          isActive: body.isActive === undefined ? undefined : Boolean(body.isActive),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.shift.updated',
        resourceType: 'shift',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async listHolidays(auth: AuthContext, query: { year?: number }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const year = query.year ?? new Date().getUTCFullYear();
      return tx.holiday.findMany({
        where: { organizationId, date: { gte: new Date(`${year}-01-01T00:00:00.000Z`), lte: new Date(`${year}-12-31T23:59:59.999Z`) } },
        orderBy: { date: 'asc' },
      });
    });
  }

  async createHoliday(auth: AuthContext, meta: RequestMeta | undefined, body: { name: string; date: string; isOptional?: boolean }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const holiday = await tx.holiday.create({
        data: { organizationId, name: body.name, date: parseDateOnly(body.date), isOptional: body.isOptional ?? false, createdBy: auth.user.id },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.holiday.created',
        resourceType: 'holiday',
        resourceId: holiday.id,
        afterState: holiday,
      });
      return holiday;
    });
  }

  async deleteHoliday(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.holiday.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Holiday not found');
      await tx.holiday.delete({ where: { id } });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.holiday.deleted',
        resourceType: 'holiday',
        resourceId: id,
      });
      return { deleted: true };
    });
  }

  private async holidayKeys(tx: TenantTransaction, organizationId: string, fromKey: string, toKey: string): Promise<string[]> {
    const rows = await tx.holiday.findMany({
      where: {
        organizationId,
        isOptional: false,
        date: { gte: new Date(`${fromKey}T00:00:00.000Z`), lte: new Date(`${toKey}T23:59:59.999Z`) },
      },
      select: { date: true },
    });
    return rows.map((row) => utcDateKey(row.date));
  }

  private async evaluateSubjectDay(
    tx: TenantTransaction,
    organizationId: string,
    subject: SubjectRef,
    workDateKey: string,
    checkInAt: Date | null,
    checkOutAt: Date | null,
    breakMinutes: number,
    settings: AttendanceSettingsInput,
  ) {
    const { start, end } = dayBounds(workDateKey);
    const [holiday, onLeave] = await Promise.all([
      tx.holiday.findFirst({
        where: { organizationId, isOptional: false, date: { gte: start, lte: end } },
        select: { id: true },
      }),
      tx.leaveRequest.findFirst({
        where: {
          organizationId,
          status: 'approved',
          ...subjectWhere(subject),
          startDate: { lte: end },
          endDate: { gte: start },
        },
        select: { id: true },
      }),
    ]);
    return evaluateAttendance({
      workDate: workDateKey,
      checkInAt,
      checkOutAt,
      breakMinutes,
      settings,
      isHoliday: Boolean(holiday),
      onLeave: Boolean(onLeave),
    });
  }

  private async upsertRecord(
    tx: TenantTransaction,
    organizationId: string,
    subject: SubjectRef,
    workDateKey: string,
    input: {
      checkInAt: Date | null;
      checkOutAt: Date | null;
      breakMinutes?: number;
      source: AttendanceSource;
      recordedBy: string | null;
      notes?: string | null;
    },
  ) {
    if (input.checkInAt && input.checkOutAt && input.checkOutAt.getTime() < input.checkInAt.getTime()) {
      throw new ValidationError('Check-out time must be after check-in time');
    }
    const settings = await ensureAttendanceSettings(tx, organizationId);
    const { start, end } = dayBounds(workDateKey);
    const breakMinutes = input.breakMinutes ?? 0;
    const existing = await tx.attendanceRecord.findFirst({
      where: { organizationId, ...subjectWhere(subject), workDate: { gte: start, lte: end } },
    });
    const evaluation = await this.evaluateSubjectDay(
      tx,
      organizationId,
      subject,
      workDateKey,
      input.checkInAt,
      input.checkOutAt,
      breakMinutes,
      toSettings(settings),
    );
    const data = {
      checkInAt: input.checkInAt,
      checkOutAt: input.checkOutAt,
      breakMinutes,
      workedMinutes: evaluation.workedMinutes,
      status: evaluation.status,
      source: input.source,
      isLate: evaluation.isLate,
      notes: input.notes === undefined ? existing?.notes ?? null : input.notes,
      recordedBy: input.recordedBy,
    };
    if (existing) {
      return tx.attendanceRecord.update({ where: { id: existing.id }, data });
    }
    return tx.attendanceRecord.create({
      data: {
        organizationId,
        ...subjectWhere(subject),
        workDate: start,
        ...data,
      },
    });
  }

  private async resolveSelfSubject(tx: TenantTransaction, organizationId: string, userId: string): Promise<SubjectRef> {
    const [employee, intern] = await Promise.all([
      employeeForUser(tx, organizationId, userId),
      internForUser(tx, organizationId, userId),
    ]);
    if (employee && !intern) return { employeeId: employee.id, internId: null };
    if (intern && !employee) return { employeeId: null, internId: intern.id };
    throw new NotFoundError('No employee or intern profile is linked to your account');
  }

  private async resolveTargetSubject(
    tx: TenantTransaction,
    organizationId: string,
    auth: AuthContext,
    body: { employeeId?: string | null; internId?: string | null },
  ): Promise<SubjectRef> {
    const hasEmployee = Boolean(body.employeeId);
    const hasIntern = Boolean(body.internId);
    if (hasEmployee === hasIntern) throw new ValidationError('Exactly one of employeeId or internId is required');
    if (hasEmployee) {
      const employee = await tx.employee.findFirst({ where: { id: body.employeeId as string, organizationId, archivedAt: null }, select: { id: true } });
      if (!employee) throw new NotFoundError('Employee not found');
      if (!canApproveAttendance(auth) && employee.id !== (await employeeForUser(tx, organizationId, auth.user.id))?.id) {
        throw new ForbiddenError('You cannot record attendance for another employee');
      }
      return { employeeId: employee.id, internId: null };
    }
    const intern = await tx.intern.findFirst({ where: { id: body.internId as string, organizationId, archivedAt: null }, select: { id: true } });
    if (!intern) throw new NotFoundError('Intern not found');
    if (!canApproveAttendance(auth) && intern.id !== (await internForUser(tx, organizationId, auth.user.id))?.id) {
      throw new ForbiddenError('You cannot record attendance for another intern');
    }
    return { employeeId: null, internId: intern.id };
  }

  async checkIn(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: { employeeId?: string | null; internId?: string | null; notes?: string | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const settings = await ensureAttendanceSettings(tx, organizationId);
      const subject = body.employeeId || body.internId
        ? await this.resolveTargetSubject(tx, organizationId, auth, body)
        : await this.resolveSelfSubject(tx, organizationId, auth.user.id);
      if (!settings.allowSelfCheckIn && !canApproveAttendance(auth)) {
        throw new ForbiddenError('Self check-in is disabled for this organization');
      }
      const now = new Date();
      const workDateKey = utcDateKey(now);
      const { start, end } = dayBounds(workDateKey);
      const existing = await tx.attendanceRecord.findFirst({
        where: { organizationId, ...subjectWhere(subject), workDate: { gte: start, lte: end } },
      });
      if (existing?.checkInAt) throw new ConflictError('You have already checked in today');
      const record = await this.upsertRecord(tx, organizationId, subject, workDateKey, {
        checkInAt: now,
        checkOutAt: null,
        source: 'self_check_in',
        recordedBy: auth.user.id,
        notes: body.notes ?? null,
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.attendance.checked_in',
        resourceType: 'attendance_record',
        resourceId: record.id,
        afterState: record,
      });
      return record;
    });
  }

  async checkOut(auth: AuthContext, meta: RequestMeta | undefined, body: { employeeId?: string | null; internId?: string | null }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const subject = body.employeeId || body.internId
        ? await this.resolveTargetSubject(tx, organizationId, auth, body)
        : await this.resolveSelfSubject(tx, organizationId, auth.user.id);
      const now = new Date();
      const workDateKey = utcDateKey(now);
      const { start, end } = dayBounds(workDateKey);
      const existing = await tx.attendanceRecord.findFirst({
        where: { organizationId, ...subjectWhere(subject), workDate: { gte: start, lte: end } },
      });
      if (!existing?.checkInAt) throw new ConflictError('No check-in found for today');
      if (existing.checkOutAt) throw new ConflictError('You have already checked out today');
      const record = await this.upsertRecord(tx, organizationId, subject, workDateKey, {
        checkInAt: existing.checkInAt,
        checkOutAt: now,
        breakMinutes: existing.breakMinutes,
        source: existing.source,
        recordedBy: auth.user.id,
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.attendance.checked_out',
        resourceType: 'attendance_record',
        resourceId: record.id,
        afterState: record,
      });
      return record;
    });
  }

  async manualEntry(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: {
      employeeId?: string | null;
      internId?: string | null;
      workDate: string;
      checkInAt?: string | null;
      checkOutAt?: string | null;
      breakMinutes?: number;
      notes?: string | null;
    },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const subject = await this.resolveTargetSubject(tx, organizationId, auth, body);
      const workDateKey = body.workDate.slice(0, 10);
      dayBounds(workDateKey);
      const checkInAt = body.checkInAt ? new Date(body.checkInAt) : null;
      const checkOutAt = body.checkOutAt ? new Date(body.checkOutAt) : null;
      if (checkInAt && Number.isNaN(checkInAt.getTime())) throw new ValidationError('Invalid check-in time');
      if (checkOutAt && Number.isNaN(checkOutAt.getTime())) throw new ValidationError('Invalid check-out time');
      const record = await this.upsertRecord(tx, organizationId, subject, workDateKey, {
        checkInAt,
        checkOutAt,
        breakMinutes: body.breakMinutes ?? 0,
        source: 'hr_manual',
        recordedBy: auth.user.id,
        notes: body.notes ?? null,
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.attendance.manual_entry',
        resourceType: 'attendance_record',
        resourceId: record.id,
        afterState: record,
      });
      return record;
    });
  }

  async listRecords(
    auth: AuthContext,
    query: {
      from?: string;
      to?: string;
      employeeId?: string;
      internId?: string;
      status?: AttendanceStatus;
      page: number;
      pageSize: number;
    },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.AttendanceRecordWhereInput = { organizationId };
      if (query.from || query.to) {
        where.workDate = {
          ...(query.from ? { gte: new Date(`${query.from.slice(0, 10)}T00:00:00.000Z`) } : {}),
          ...(query.to ? { lte: new Date(`${query.to.slice(0, 10)}T23:59:59.999Z`) } : {}),
        };
      }
      if (query.employeeId) where.employeeId = query.employeeId;
      if (query.internId) where.internId = query.internId;
      if (query.status) where.status = query.status;
      if (!canApproveAttendance(auth) && !hasPermission(auth, 'hr.attendance.read')) {
        throw new ForbiddenError('You cannot view attendance records');
      }
      if (!canApproveAttendance(auth)) {
        const [employee, intern] = await Promise.all([
          employeeForUser(tx, organizationId, auth.user.id),
          internForUser(tx, organizationId, auth.user.id),
        ]);
        where.AND = [
          {
            OR: [
              ...(employee ? [{ employeeId: employee.id }] : []),
              ...(intern ? [{ internId: intern.id }] : []),
            ],
          },
        ];
        if (!employee && !intern) return { items: [], total: 0, page: query.page, pageSize: query.pageSize };
      }
      const [items, total] = await Promise.all([
        tx.attendanceRecord.findMany({
          where,
          orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
          include: {
            employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
            intern: { select: { id: true, firstName: true, lastName: true, internCode: true } },
          },
          ...pagination(query),
        }),
        tx.attendanceRecord.count({ where }),
      ]);
      return { items, total, page: query.page, pageSize: query.pageSize };
    });
  }

  async myAttendance(auth: AuthContext, query: { from?: string; to?: string }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const subject = await this.resolveSelfSubject(tx, organizationId, auth.user.id);
      const workDate: Prisma.DateTimeFilter = {};
      if (query.from) workDate.gte = new Date(`${query.from.slice(0, 10)}T00:00:00.000Z`);
      if (query.to) workDate.lte = new Date(`${query.to.slice(0, 10)}T23:59:59.999Z`);
      return tx.attendanceRecord.findMany({
        where: { organizationId, ...subjectWhere(subject), ...(query.from || query.to ? { workDate } : {}) },
        orderBy: { workDate: 'desc' },
        take: 92,
      });
    });
  }

  async register(auth: AuthContext, dateKey: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      if (!hasPermission(auth, 'hr.attendance.read') && !canApproveAttendance(auth)) {
        throw new ForbiddenError('You cannot view the attendance register');
      }
      const key = dateKey.slice(0, 10);
      const { start, end } = dayBounds(key);
      const settings = await ensureAttendanceSettings(tx, organizationId);
      const holiday = await tx.holiday.findFirst({ where: { organizationId, isOptional: false, date: { gte: start, lte: end } } });
      const isWorkingDay = settings.workDays.includes(start.getUTCDay());
      const [employees, interns, records] = await Promise.all([
        tx.employee.findMany({
          where: { organizationId, archivedAt: null, status: { in: ['onboarding', 'active', 'on_hold', 'notice_period'] } },
          select: { id: true, firstName: true, lastName: true, employeeCode: true, departmentId: true },
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        }),
        tx.intern.findMany({
          where: { organizationId, archivedAt: null, status: { in: ['onboarding', 'active', 'on_hold'] } },
          select: { id: true, firstName: true, lastName: true, internCode: true, departmentId: true },
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        }),
        tx.attendanceRecord.findMany({ where: { organizationId, workDate: { gte: start, lte: end } } }),
      ]);
      const byEmployee = new Map(records.filter((record) => record.employeeId).map((record) => [record.employeeId as string, record]));
      const byIntern = new Map(records.filter((record) => record.internId).map((record) => [record.internId as string, record]));
      const defaultStatus: AttendanceStatus = holiday ? 'holiday' : !isWorkingDay ? 'weekly_off' : 'missing';
      const toRow = (person: { id: string; firstName: string; lastName: string; departmentId: string | null }, kind: 'employee' | 'intern', record?: (typeof records)[number]) => ({
        subjectType: kind,
        id: person.id,
        name: `${person.firstName} ${person.lastName}`.trim(),
        code: kind === 'employee' ? (person as { employeeCode?: string }).employeeCode : (person as { internCode?: string }).internCode,
        departmentId: person.departmentId,
        recordId: record?.id ?? null,
        status: (record?.status ?? defaultStatus),
        checkInAt: record?.checkInAt ?? null,
        checkOutAt: record?.checkOutAt ?? null,
        workedMinutes: record?.workedMinutes ?? 0,
        isLate: record?.isLate ?? false,
      });
      const rows = [
        ...employees.map((employee) => toRow(employee, 'employee', byEmployee.get(employee.id))),
        ...interns.map((intern) => toRow(intern, 'intern', byIntern.get(intern.id))),
      ];
      if (!canApproveAttendance(auth)) {
        const [selfEmployee, selfIntern] = await Promise.all([
          employeeForUser(tx, organizationId, auth.user.id),
          internForUser(tx, organizationId, auth.user.id),
        ]);
        return rows.filter((row) => row.id === selfEmployee?.id || row.id === selfIntern?.id);
      }
      return rows;
    });
  }

  async requestCorrection(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: { attendanceRecordId: string; requestedCheckIn?: string | null; requestedCheckOut?: string | null; reason: string },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const record = await tx.attendanceRecord.findFirst({ where: { id: body.attendanceRecordId, organizationId } });
      if (!record) throw new NotFoundError('Attendance record not found');
      if (!canApproveAttendance(auth)) {
        const [employee, intern] = await Promise.all([
          employeeForUser(tx, organizationId, auth.user.id),
          internForUser(tx, organizationId, auth.user.id),
        ]);
        const owns = (record.employeeId && record.employeeId === employee?.id) || (record.internId && record.internId === intern?.id);
        if (!owns) throw new ForbiddenError('You can only request corrections for your own attendance');
      }
      if (!body.requestedCheckIn && !body.requestedCheckOut) {
        throw new ValidationError('At least one requested time is required');
      }
      const correction = await tx.attendanceCorrection.create({
        data: {
          organizationId,
          attendanceRecordId: record.id,
          requestedBy: auth.user.id,
          requestedCheckIn: body.requestedCheckIn ? new Date(body.requestedCheckIn) : null,
          requestedCheckOut: body.requestedCheckOut ? new Date(body.requestedCheckOut) : null,
          reason: body.reason,
          status: 'pending',
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.attendance_correction.requested',
        resourceType: 'attendance_correction',
        resourceId: correction.id,
        afterState: correction,
      });
      return correction;
    });
  }

  async listCorrections(auth: AuthContext, query: { status?: string }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.attendanceCorrection.findMany({
        where: {
          organizationId,
          ...(query.status ? { status: query.status } : {}),
          ...(canApproveAttendance(auth) ? {} : { requestedBy: auth.user.id }),
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    );
  }

  async reviewCorrection(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    body: { decision: 'approved' | 'rejected'; reviewNotes?: string | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const correction = await tx.attendanceCorrection.findFirst({ where: { id, organizationId } });
      if (!correction) throw new NotFoundError('Attendance correction not found');
      if (correction.status !== 'pending') throw new ConflictError('Correction has already been reviewed');
      if (correction.requestedBy === auth.user.id) throw new ForbiddenError('You cannot review your own correction request');
      const updated = await tx.attendanceCorrection.update({
        where: { id },
        data: { status: body.decision, reviewedBy: auth.user.id, reviewedAt: new Date(), reviewNotes: body.reviewNotes ?? null },
      });
      if (body.decision === 'approved') {
        const record = await tx.attendanceRecord.findFirst({ where: { id: correction.attendanceRecordId, organizationId } });
        if (!record) throw new NotFoundError('Attendance record not found');
        const subject: SubjectRef = { employeeId: record.employeeId, internId: record.internId };
        await this.upsertRecord(tx, organizationId, subject, utcDateKey(record.workDate), {
          checkInAt: correction.requestedCheckIn ?? record.checkInAt,
          checkOutAt: correction.requestedCheckOut ?? record.checkOutAt,
          breakMinutes: record.breakMinutes,
          source: record.source,
          recordedBy: auth.user.id,
        });
      }
      await auditResource(this.audit, tx, auth, meta, {
        action: `hr.attendance_correction.${body.decision}`,
        resourceType: 'attendance_correction',
        resourceId: id,
        beforeState: correction,
        afterState: updated,
      });
      return updated;
    });
  }

  async detectExceptions(auth: AuthContext, meta: RequestMeta | undefined, dateKey: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const key = dateKey.slice(0, 10);
      const { start, end } = dayBounds(key);
      const settings = await ensureAttendanceSettings(tx, organizationId);
      const holiday = await tx.holiday.findFirst({ where: { organizationId, isOptional: false, date: { gte: start, lte: end } } });
      const isWorkingDay = settings.workDays.includes(start.getUTCDay());
      const [employees, interns, records] = await Promise.all([
        tx.employee.findMany({
          where: { organizationId, archivedAt: null, status: { in: ['onboarding', 'active', 'on_hold', 'notice_period'] } },
          select: { id: true, firstName: true, lastName: true },
        }),
        tx.intern.findMany({
          where: { organizationId, archivedAt: null, status: { in: ['onboarding', 'active', 'on_hold'] } },
          select: { id: true, firstName: true, lastName: true },
        }),
        tx.attendanceRecord.findMany({ where: { organizationId, workDate: { gte: start, lte: end } } }),
      ]);
      const recordFor = (subject: SubjectRef) =>
        records.find((record) =>
          subject.employeeId ? record.employeeId === subject.employeeId : record.internId === subject.internId,
        );
      const created: Array<{ id: string; status: AttendanceStatus; subjectName: string }> = [];
      const events: HrWorkflowEvent[] = [];
      const late: string[] = [];
      if (isWorkingDay && !holiday) {
        const subjects: Array<{ subject: SubjectRef; name: string }> = [
          ...employees.map((employee) => ({ subject: { employeeId: employee.id, internId: null }, name: `${employee.firstName} ${employee.lastName}`.trim() })),
          ...interns.map((intern) => ({ subject: { employeeId: null, internId: intern.id }, name: `${intern.firstName} ${intern.lastName}`.trim() })),
        ];
        for (const { subject, name } of subjects) {
          const existing = recordFor(subject);
          if (existing) {
            if (existing.status === 'late' || existing.status === 'absent' || existing.status === 'missing') {
              late.push(existing.id);
            }
            continue;
          }
          const evaluation = await this.evaluateSubjectDay(tx, organizationId, subject, key, null, null, 0, toSettings(settings));
          if (evaluation.status === 'on_leave') continue;
          const record = await tx.attendanceRecord.create({
            data: {
              organizationId,
              ...subjectWhere(subject),
              workDate: start,
              workedMinutes: 0,
              status: 'absent',
              source: 'hr_manual',
              isLate: false,
              recordedBy: auth.user.id,
              notes: 'Marked absent by daily exception check',
            },
          });
          created.push({ id: record.id, status: record.status, subjectName: name });
          events.push({
            eventType: 'attendance.exception',
            aggregateType: 'attendance_record',
            aggregateId: record.id,
            payload: { recordId: record.id, ...subject, status: 'absent', workDate: key, subjectName: name },
          });
          await emitOutboxEvent(tx, {
            organizationId,
            eventType: 'hr.attendance.exception',
            aggregateType: 'attendance_record',
            aggregateId: record.id,
            payload: { recordId: record.id, ...subject, status: 'absent', workDate: key },
          });
        }
      }
      if (events.length > 0) await dispatchWorkflowEvents(tx, organizationId, events);
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.attendance.exceptions_processed',
        resourceType: 'attendance_record',
        resourceId: key,
        metadata: { absentCreated: created.length, existingExceptions: late.length },
      });
      return { date: key, absentCreated: created.length, existingExceptions: late.length };
    });
  }

  async listLeaveTypes(auth: AuthContext) {
    return withHrTenant(this.db, auth, async (tx, organizationId) =>
      tx.leaveType.findMany({
        where: { organizationId, ...(canApproveLeave(auth) || canManageLeaveTypes(auth) ? {} : { isActive: true }) },
        orderBy: { name: 'asc' },
      }),
    );
  }

  async createLeaveType(auth: AuthContext, meta: RequestMeta | undefined, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const leaveType = await tx.leaveType.create({
        data: {
          organizationId,
          name: asText(body.name),
          category: (body.category as LeaveCategory | undefined) ?? 'custom',
          annualAllowance: Number(body.annualAllowance ?? 0),
          isPaid: body.isPaid === undefined ? true : Boolean(body.isPaid),
          requiresDocument: body.requiresDocument === undefined ? false : Boolean(body.requiresDocument),
          maxCarryForward: Number(body.maxCarryForward ?? 0),
          allowHalfDay: body.allowHalfDay === undefined ? false : Boolean(body.allowHalfDay),
          isActive: body.isActive === undefined ? true : Boolean(body.isActive),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.leave_type.created',
        resourceType: 'leave_type',
        resourceId: leaveType.id,
        afterState: leaveType,
      });
      return leaveType;
    });
  }

  async updateLeaveType(auth: AuthContext, meta: RequestMeta | undefined, id: string, body: Record<string, unknown>) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const existing = await tx.leaveType.findFirst({ where: { id, organizationId } });
      if (!existing) throw new NotFoundError('Leave type not found');
      const updated = await tx.leaveType.update({
        where: { id },
        data: {
          name: body.name === undefined ? undefined : asText(body.name),
          category: body.category === undefined ? undefined : (body.category as LeaveCategory),
          annualAllowance: body.annualAllowance === undefined ? undefined : Number(body.annualAllowance),
          isPaid: body.isPaid === undefined ? undefined : Boolean(body.isPaid),
          requiresDocument: body.requiresDocument === undefined ? undefined : Boolean(body.requiresDocument),
          maxCarryForward: body.maxCarryForward === undefined ? undefined : Number(body.maxCarryForward),
          allowHalfDay: body.allowHalfDay === undefined ? undefined : Boolean(body.allowHalfDay),
          isActive: body.isActive === undefined ? undefined : Boolean(body.isActive),
        },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.leave_type.updated',
        resourceType: 'leave_type',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  private async ensureBalance(
    tx: TenantTransaction,
    organizationId: string,
    subject: SubjectRef,
    leaveType: { id: string; annualAllowance: Prisma.Decimal | number },
    year: number,
  ) {
    const existing = await tx.leaveBalance.findFirst({
      where: { organizationId, ...subjectWhere(subject), leaveTypeId: leaveType.id, year },
    });
    if (existing) return existing;
    return tx.leaveBalance.create({
      data: {
        organizationId,
        ...subjectWhere(subject),
        leaveTypeId: leaveType.id,
        year,
        entitledDays: Number(leaveType.annualAllowance),
        usedDays: 0,
        pendingDays: 0,
      },
    });
  }

  private async balanceFor(
    tx: TenantTransaction,
    organizationId: string,
    subject: SubjectRef,
    leaveTypeId: string,
    year: number,
  ) {
    return tx.leaveBalance.findFirst({
      where: { organizationId, ...subjectWhere(subject), leaveTypeId, year },
    });
  }

  async listBalances(auth: AuthContext, query: { year?: number; employeeId?: string; internId?: string }) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const year = query.year ?? new Date().getUTCFullYear();
      const where: Prisma.LeaveBalanceWhereInput = { organizationId, year };
      if (canApproveLeave(auth)) {
        if (query.employeeId) where.employeeId = query.employeeId;
        if (query.internId) where.internId = query.internId;
      } else {
        const [employee, intern] = await Promise.all([
          employeeForUser(tx, organizationId, auth.user.id),
          internForUser(tx, organizationId, auth.user.id),
        ]);
        where.AND = [
          {
            OR: [
              ...(employee ? [{ employeeId: employee.id }] : []),
              ...(intern ? [{ internId: intern.id }] : []),
            ],
          },
        ];
        if (!employee && !intern) return [];
      }
      return tx.leaveBalance.findMany({ where, include: { leaveType: true }, orderBy: { updatedAt: 'desc' } });
    });
  }

  async listLeaveRequests(
    auth: AuthContext,
    query: { status?: LeaveRequestStatus; employeeId?: string; internId?: string; page: number; pageSize: number },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.LeaveRequestWhereInput = {
        organizationId,
        ...(query.status ? { status: query.status } : {}),
      };
      if (canApproveLeave(auth) || hasPermission(auth, 'hr.leave.read')) {
        if (query.employeeId) where.employeeId = query.employeeId;
        if (query.internId) where.internId = query.internId;
      } else {
        const [employee, intern] = await Promise.all([
          employeeForUser(tx, organizationId, auth.user.id),
          internForUser(tx, organizationId, auth.user.id),
        ]);
        if (!employee && !intern) return { items: [], total: 0, page: query.page, pageSize: query.pageSize };
        where.AND = [
          {
            OR: [
              ...(employee ? [{ employeeId: employee.id }] : []),
              ...(intern ? [{ internId: intern.id }] : []),
            ],
          },
        ];
      }
      const [items, total] = await Promise.all([
        tx.leaveRequest.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: {
            leaveType: true,
            employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
            intern: { select: { id: true, firstName: true, lastName: true, internCode: true } },
          },
          ...pagination(query),
        }),
        tx.leaveRequest.count({ where }),
      ]);
      return { items, total, page: query.page, pageSize: query.pageSize };
    });
  }

  async applyLeave(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    body: {
      leaveTypeId: string;
      startDate: string;
      endDate: string;
      halfDayStart?: boolean;
      halfDayEnd?: boolean;
      reason: string;
      documentFileId?: string | null;
      employeeId?: string | null;
      internId?: string | null;
    },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const subject = body.employeeId || body.internId
        ? await this.resolveTargetSubject(tx, organizationId, auth, body)
        : await this.resolveSelfSubject(tx, organizationId, auth.user.id);
      const leaveType = await tx.leaveType.findFirst({ where: { id: body.leaveTypeId, organizationId, isActive: true } });
      if (!leaveType) throw new NotFoundError('Leave type not found');
      if (!body.reason?.trim()) throw new ValidationError('A reason is required');
      if ((body.halfDayStart || body.halfDayEnd) && !leaveType.allowHalfDay) {
        throw new ValidationError('This leave type does not allow half days');
      }
      if (leaveType.requiresDocument && !body.documentFileId) {
        throw new ValidationError('Supporting document is required for this leave type');
      }
      const start = parseDateOnly(body.startDate);
      const end = parseDateOnly(body.endDate);
      if (end.getTime() < start.getTime()) throw new ValidationError('Leave end date must be on or after the start date');
      const startKey = utcDateKey(start);
      const endKey = utcDateKey(end);
      const settings = await ensureAttendanceSettings(tx, organizationId);
      const holidays = await this.holidayKeys(tx, organizationId, startKey, endKey);
      let totalDays: number;
      try {
        totalDays = calculateLeaveDays({
          startDate: startKey,
          endDate: endKey,
          halfDayStart: body.halfDayStart,
          halfDayEnd: body.halfDayEnd,
          workDays: settings.workDays,
          holidays,
        });
      } catch (error) {
        throw new ValidationError(error instanceof Error ? error.message : 'Invalid leave dates');
      }
      if (totalDays <= 0) throw new ValidationError('The selected dates contain no working days');
      const year = start.getUTCFullYear();
      const balance = await this.ensureBalance(tx, organizationId, subject, leaveType, year);
      const snapshot = {
        entitledDays: Number(balance.entitledDays),
        usedDays: Number(balance.usedDays),
        pendingDays: Number(balance.pendingDays),
      };
      if (!canApplyForLeave(snapshot, totalDays)) {
        throw new ConflictError(`Insufficient leave balance. Available: ${Math.max(0, snapshot.entitledDays - snapshot.usedDays - snapshot.pendingDays)} day(s)`);
      }
      const status: LeaveRequestStatus = settings.leaveApprovalLevels <= 1 ? 'pending_hr' : 'pending_manager';
      const request = await tx.leaveRequest.create({
        data: {
          organizationId,
          ...subjectWhere(subject),
          leaveTypeId: leaveType.id,
          startDate: start,
          endDate: end,
          halfDayStart: body.halfDayStart ?? false,
          halfDayEnd: body.halfDayEnd ?? false,
          totalDays,
          reason: body.reason.trim(),
          status,
          documentFileId: body.documentFileId ?? null,
        },
        include: { leaveType: true },
      });
      await tx.leaveBalance.update({
        where: { id: balance.id },
        data: { pendingDays: Math.round((snapshot.pendingDays + totalDays) * 10) / 10 },
      });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.leave.requested',
        resourceType: 'leave_request',
        resourceId: request.id,
        afterState: request,
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'hr.leave.requested',
        aggregateType: 'leave_request',
        aggregateId: request.id,
        payload: { leaveRequestId: request.id, ...subject, totalDays, startDate: startKey, endDate: endKey },
      });
      await dispatchWorkflowEvents(tx, organizationId, [
        { eventType: 'leave.requested', aggregateType: 'leave_request', aggregateId: request.id, payload: { leaveRequestId: request.id, ...subject, totalDays } },
      ]);
      return request;
    });
  }

  async decideLeave(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    body: { decision: 'approve' | 'reject'; reason?: string | null },
  ) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const request = await tx.leaveRequest.findFirst({ where: { id, organizationId } });
      if (!request) throw new NotFoundError('Leave request not found');
      const subject: SubjectRef = { employeeId: request.employeeId, internId: request.internId };
      if (!request.employeeId && !request.internId) throw new ConflictError('Leave request has no subject');
      let requesterUserId: string | null = null;
      let directManagerId: string | null = null;
      if (request.employeeId) {
        const employee = await tx.employee.findFirst({ where: { id: request.employeeId, organizationId }, select: { userId: true, managerId: true } });
        requesterUserId = employee?.userId ?? null;
        directManagerId = employee?.managerId ?? null;
      } else if (request.internId) {
        const intern = await tx.intern.findFirst({ where: { id: request.internId, organizationId }, select: { userId: true, mentorId: true } });
        requesterUserId = intern?.userId ?? null;
        directManagerId = intern?.mentorId ?? null;
      }
      if (auth.user.id === requesterUserId || auth.user.id === request.managerApprovedBy) {
        throw new ForbiddenError('You cannot decide on your own leave request');
      }
      const settings = await ensureAttendanceSettings(tx, organizationId);
      const totalDays = Number(request.totalDays);
      const year = request.startDate.getUTCFullYear();
      const balance = await this.balanceFor(tx, organizationId, subject, request.leaveTypeId, year);
      if (!balance) throw new ConflictError('Leave balance record is missing for this request');
      const snapshot = {
        entitledDays: Number(balance.entitledDays),
        usedDays: Number(balance.usedDays),
        pendingDays: Number(balance.pendingDays),
      };
      const applyBalance = async (next: { entitledDays: number; usedDays: number; pendingDays: number }) => {
        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { usedDays: next.usedDays, pendingDays: next.pendingDays },
        });
      };

      if (request.status === 'withdrawal_requested') {
        const canReview = canApproveLeave(auth) || directManagerId === auth.user.id;
        if (!canReview) throw new ForbiddenError('You cannot review this withdrawal request');
        const updated =
          body.decision === 'approve'
            ? await tx.leaveRequest.update({ where: { id }, data: { status: 'cancelled' } })
            : await tx.leaveRequest.update({ where: { id }, data: { status: 'approved' } });
        if (body.decision === 'approve') {
          await applyBalance({
            ...snapshot,
            usedDays: Math.max(0, Math.round((snapshot.usedDays - totalDays) * 10) / 10),
          });
        }
        await auditResource(this.audit, tx, auth, meta, {
          action: `hr.leave.withdrawal_${body.decision}d`,
          resourceType: 'leave_request',
          resourceId: id,
          beforeState: { status: request.status },
          afterState: { status: updated.status },
        });
        return updated;
      }

      if (request.status !== 'pending_manager' && request.status !== 'pending_hr') {
        throw new ConflictError(`Leave request is already ${request.status}`);
      }

      if (body.decision === 'reject') {
        if (!body.reason?.trim()) throw new ValidationError('A rejection reason is required');
        if (request.status === 'pending_hr' && !canApproveLeave(auth)) {
          throw new ForbiddenError('HR approval permission is required for this stage');
        }
        if (request.status === 'pending_manager' && !canApproveLeave(auth) && directManagerId !== auth.user.id) {
          throw new ForbiddenError('Only the reporting manager or an authorised approver can decide this request');
        }
        const updated = await tx.leaveRequest.update({
          where: { id },
          data: {
            status: 'rejected',
            rejectedBy: auth.user.id,
            rejectedAt: new Date(),
            rejectionReason: body.reason.trim(),
          },
        });
        await applyBalance(applyRejectionToBalance(snapshot, totalDays));
        await auditResource(this.audit, tx, auth, meta, {
          action: 'hr.leave.rejected',
          resourceType: 'leave_request',
          resourceId: id,
          beforeState: { status: request.status },
          afterState: { status: updated.status, reason: body.reason.trim() },
        });
        return updated;
      }

      if (request.status === 'pending_manager') {
        const isManager = directManagerId === auth.user.id;
        if (!isManager && !canApproveLeave(auth)) {
          throw new ForbiddenError('Only the reporting manager or an authorised approver can decide this request');
        }
        if (settings.leaveApprovalLevels >= 2) {
          const updated = await tx.leaveRequest.update({
            where: { id },
            data: { status: 'pending_hr', managerApprovedBy: auth.user.id, managerApprovedAt: new Date() },
          });
          await auditResource(this.audit, tx, auth, meta, {
            action: 'hr.leave.manager_approved',
            resourceType: 'leave_request',
            resourceId: id,
            beforeState: { status: request.status },
            afterState: { status: updated.status },
          });
          return updated;
        }
      } else if (!canApproveLeave(auth)) {
        throw new ForbiddenError('HR approval permission is required for this stage');
      }

      const updated = await tx.leaveRequest.update({
        where: { id },
        data: {
          status: 'approved',
          ...(request.status === 'pending_manager' ? { managerApprovedBy: auth.user.id, managerApprovedAt: new Date() } : {}),
          hrApprovedBy: auth.user.id,
          hrApprovedAt: new Date(),
        },
      });
      await applyBalance(applyApprovalToBalance(snapshot, totalDays));
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.leave.approved',
        resourceType: 'leave_request',
        resourceId: id,
        beforeState: { status: request.status },
        afterState: { status: updated.status },
      });
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'hr.leave.approved',
        aggregateType: 'leave_request',
        aggregateId: id,
        payload: { leaveRequestId: id, ...subject, totalDays },
      });
      await dispatchWorkflowEvents(tx, organizationId, [
        { eventType: 'leave.approved', aggregateType: 'leave_request', aggregateId: id, payload: { leaveRequestId: id, ...subject, totalDays } },
      ]);
      return updated;
    });
  }

  async cancelLeave(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withHrTenant(this.db, auth, async (tx, organizationId) => {
      const request = await tx.leaveRequest.findFirst({ where: { id, organizationId } });
      if (!request) throw new NotFoundError('Leave request not found');
      if (request.status !== 'pending_manager' && request.status !== 'pending_hr' && request.status !== 'approved') {
        throw new ConflictError(`Leave request cannot be cancelled from status ${request.status}`);
      }
      if (!canApproveLeave(auth)) {
        const [employee, intern] = await Promise.all([
          employeeForUser(tx, organizationId, auth.user.id),
          internForUser(tx, organizationId, auth.user.id),
        ]);
        const owns = (request.employeeId && request.employeeId === employee?.id) || (request.internId && request.internId === intern?.id);
        if (!owns) throw new ForbiddenError('You can only cancel your own leave request');
      }
      if (request.status === 'approved') {
        const updated = await tx.leaveRequest.update({ where: { id }, data: { status: 'withdrawal_requested' } });
        await auditResource(this.audit, tx, auth, meta, {
          action: 'hr.leave.withdrawal_requested',
          resourceType: 'leave_request',
          resourceId: id,
        });
        return updated;
      }
      const subject: SubjectRef = { employeeId: request.employeeId, internId: request.internId };
      const totalDays = Number(request.totalDays);
      const balance = await this.balanceFor(tx, organizationId, subject, request.leaveTypeId, request.startDate.getUTCFullYear());
      if (balance) {
        const snapshot = {
          entitledDays: Number(balance.entitledDays),
          usedDays: Number(balance.usedDays),
          pendingDays: Number(balance.pendingDays),
        };
        const next = applyRejectionToBalance(snapshot, totalDays);
        await tx.leaveBalance.update({ where: { id: balance.id }, data: { pendingDays: next.pendingDays } });
      }
      const updated = await tx.leaveRequest.update({ where: { id }, data: { status: 'cancelled' } });
      await auditResource(this.audit, tx, auth, meta, {
        action: 'hr.leave.cancelled',
        resourceType: 'leave_request',
        resourceId: id,
        beforeState: { status: request.status },
        afterState: { status: updated.status },
      });
      return updated;
    });
  }
}

function canManageLeaveTypes(auth: AuthContext): boolean {
  return hasPermission(auth, 'hr.leave.create') || hasPermission(auth, 'hr.leave.update');
}
