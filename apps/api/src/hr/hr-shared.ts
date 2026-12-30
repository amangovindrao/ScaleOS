import type { Prisma, TenantTransaction } from '@scaleos/database';
import type { withTenant } from '@scaleos/database';
import { ForbiddenError, NotFoundError } from '@scaleos/shared';
import type { AuthContext } from '../auth/auth.types';
import {
  auditResource,
  cleanTags,
  dispatchWorkflowEvents as dispatchProjectWorkflowEvent,
  emitOutboxEvent,
  hasPermission,
  parseDateOnly,
  parseOptionalDate,
  requireOrganizationId,
  withDeliveryTenant,
} from '../projects/projects-shared';

export {
  auditResource,
  cleanTags,
  emitOutboxEvent,
  hasPermission,
  parseDateOnly,
  parseOptionalDate,
  requireOrganizationId,
};

export function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  return '';
}

export interface HrWorkflowEvent {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload?: Record<string, unknown>;
}

export async function dispatchWorkflowEvents(
  tx: TenantTransaction,
  organizationId: string,
  events: HrWorkflowEvent[],
): Promise<void> {
  for (const event of events) {
    await dispatchProjectWorkflowEvent(tx, organizationId, {
      eventType: event.eventType,
      entityType: event.aggregateType,
      entityId: event.aggregateId,
      eventKey: `${event.aggregateType}:${event.aggregateId}:${event.eventType}`,
    });
  }
}

export const DEFAULT_ATTENDANCE_SETTINGS = {
  workDays: [1, 2, 3, 4, 5],
  shiftStart: '09:00',
  shiftEnd: '18:00',
  graceMinutes: 10,
  halfDayMinutes: 240,
  fullDayMinutes: 480,
  allowSelfCheckIn: true,
  allowRemote: true,
  leaveApprovalLevels: 2,
} as const;

export function withHrTenant<T>(
  db: Parameters<typeof withTenant>[0],
  auth: AuthContext,
  fn: (tx: TenantTransaction, organizationId: string) => Promise<T>,
): Promise<T> {
  return withDeliveryTenant(db, auth, fn);
}

export function canManageEmployees(auth: AuthContext): boolean {
  return hasPermission(auth, 'hr.employees.update') || hasPermission(auth, 'hr.employees.create');
}

export function canManageInterns(auth: AuthContext): boolean {
  return hasPermission(auth, 'hr.interns.update') || hasPermission(auth, 'hr.interns.create');
}

export function canReadCompensation(auth: AuthContext): boolean {
  return hasPermission(auth, 'hr.employees.compensation.read');
}

export function canApproveAttendance(auth: AuthContext): boolean {
  return hasPermission(auth, 'hr.attendance.approve') || hasPermission(auth, 'hr.attendance.update');
}

export function canApproveLeave(auth: AuthContext): boolean {
  return hasPermission(auth, 'hr.leave.approve') || hasPermission(auth, 'hr.leave.update');
}

export function canManageRecruitment(auth: AuthContext): boolean {
  return hasPermission(auth, 'hr.recruitment.update') || hasPermission(auth, 'hr.recruitment.create');
}

export function canManagePerformance(auth: AuthContext): boolean {
  return hasPermission(auth, 'hr.performance.update') || hasPermission(auth, 'hr.performance.create');
}

export function canManageCertificates(auth: AuthContext): boolean {
  return hasPermission(auth, 'hr.certificates.create') || hasPermission(auth, 'hr.certificates.revoke');
}

export function canManageAnnouncements(auth: AuthContext): boolean {
  return hasPermission(auth, 'hr.announcements.create') || hasPermission(auth, 'hr.announcements.update');
}

export function stripCompensation<T extends { compensation?: unknown }>(
  auth: AuthContext,
  employee: T,
): T {
  if (canReadCompensation(auth)) return employee;
  if ('compensation' in employee) {
    return { ...employee, compensation: null };
  }
  return employee;
}

export async function ensureHrSettings(tx: TenantTransaction, organizationId: string) {
  return tx.hrSetting.upsert({
    where: { id: organizationId },
    create: { id: organizationId },
    update: {},
  });
}

export async function ensureAttendanceSettings(tx: TenantTransaction, organizationId: string) {
  const existing = await tx.attendanceSetting.findUnique({ where: { organizationId } });
  if (existing) return existing;
  return tx.attendanceSetting.create({
    data: { organizationId, ...DEFAULT_ATTENDANCE_SETTINGS, workDays: [...DEFAULT_ATTENDANCE_SETTINGS.workDays] },
  });
}

export async function employeeForUser(tx: TenantTransaction, organizationId: string, userId: string) {
  return tx.employee.findFirst({ where: { organizationId, userId, archivedAt: null } });
}

export async function internForUser(tx: TenantTransaction, organizationId: string, userId: string) {
  return tx.intern.findFirst({ where: { organizationId, userId, archivedAt: null } });
}

export async function requireEmployee(
  tx: TenantTransaction,
  organizationId: string,
  employeeId: string,
  auth: AuthContext,
) {
  const employee = await tx.employee.findFirst({ where: { id: employeeId, organizationId, archivedAt: null } });
  if (!employee) throw new NotFoundError('Employee not found');
  if (!canManageEmployees(auth) && employee.userId !== auth.user.id) {
    throw new ForbiddenError('You can only view your own employee record');
  }
  return employee;
}

export async function requireIntern(
  tx: TenantTransaction,
  organizationId: string,
  internId: string,
  auth: AuthContext,
) {
  const intern = await tx.intern.findFirst({ where: { id: internId, organizationId, archivedAt: null } });
  if (!intern) throw new NotFoundError('Intern not found');
  if (!canManageInterns(auth) && intern.mentorId !== auth.user.id && intern.userId !== auth.user.id) {
    throw new ForbiddenError('You do not have access to this intern record');
  }
  return intern;
}

export function pagination(query: { page: number; pageSize: number }) {
  return { skip: (query.page - 1) * query.pageSize, take: query.pageSize };
}

export async function nextHrCode(
  tx: TenantTransaction,
  organizationId: string,
  kind: 'employee' | 'intern' | 'certificate',
  now = new Date(),
): Promise<string> {
  const settings = await ensureHrSettings(tx, organizationId);
  const year = now.getUTCFullYear();
  if (kind === 'employee') {
    const prefix = `${settings.employeeCodePrefix}-${year}-`;
    const rows = await tx.employee.findMany({
      where: { organizationId, employeeCode: { startsWith: prefix } },
      select: { employeeCode: true },
    });
    return nextFromCodes(prefix, rows.map((row) => row.employeeCode));
  }
  if (kind === 'intern') {
    const prefix = `${settings.internCodePrefix}-${year}-`;
    const rows = await tx.intern.findMany({
      where: { organizationId, internCode: { startsWith: prefix } },
      select: { internCode: true },
    });
    return nextFromCodes(prefix, rows.map((row) => row.internCode));
  }
  const prefix = `${settings.certificatePrefix}-${year}-`;
  const rows = await tx.certificate.findMany({
    where: { organizationId, certificateNumber: { startsWith: prefix } },
    select: { certificateNumber: true },
  });
  return nextFromCodes(prefix, rows.map((row) => row.certificateNumber));
}

function nextFromCodes(prefix: string, codes: ReadonlyArray<string>): string {
  let max = 0;
  for (const code of codes) {
    const value = Number.parseInt(code.slice(prefix.length), 10);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

export function scopedEmployeeWhere(auth: AuthContext, organizationId: string): Prisma.EmployeeWhereInput {
  if (canManageEmployees(auth)) return { organizationId };
  return { organizationId, userId: auth.user.id };
}

export function scopedInternWhere(auth: AuthContext, organizationId: string): Prisma.InternWhereInput {
  if (canManageInterns(auth)) return { organizationId };
  return {
    organizationId,
    OR: [{ userId: auth.user.id }, { mentorId: auth.user.id }, { managerId: auth.user.id }],
  };
}
