import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AttendanceLeaveService } from './attendance-leave.service';
import { FEATURES } from '@scaleos/types';

const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
const attendanceStatusEnum = z.enum(['present', 'late', 'absent', 'half_day', 'early_departure', 'on_leave', 'holiday', 'weekly_off', 'missing']);
const leaveStatusEnum = z.enum(['pending_manager', 'pending_hr', 'approved', 'rejected', 'cancelled', 'withdrawal_requested']);
const leaveCategoryEnum = z.enum(['annual', 'sick', 'casual', 'unpaid', 'maternity', 'paternity', 'compensatory', 'bereavement', 'marriage', 'custom']);

const shiftBody = z.object({
  name: z.string().trim().min(1).max(120),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  departmentId: z.string().uuid().optional().nullable(),
  graceMinutes: z.number().int().min(0).max(240).optional(),
  isActive: z.boolean().optional(),
});
const holidayBody = z.object({
  name: z.string().trim().min(1).max(200),
  date: z.string().min(8),
  isOptional: z.boolean().optional(),
});
const subjectBody = z.object({
  employeeId: z.string().uuid().optional().nullable(),
  internId: z.string().uuid().optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});
const manualEntryBody = z.object({
  employeeId: z.string().uuid().optional().nullable(),
  internId: z.string().uuid().optional().nullable(),
  workDate: z.string().min(8),
  checkInAt: z.string().optional().nullable(),
  checkOutAt: z.string().optional().nullable(),
  breakMinutes: z.number().int().min(0).max(600).optional(),
  notes: z.string().max(2000).optional().nullable(),
});
const correctionBody = z.object({
  attendanceRecordId: z.string().uuid(),
  requestedCheckIn: z.string().optional().nullable(),
  requestedCheckOut: z.string().optional().nullable(),
  reason: z.string().trim().min(1).max(2000),
});
const reviewBody = z.object({
  decision: z.enum(['approved', 'rejected']),
  reviewNotes: z.string().max(2000).optional().nullable(),
});
const leaveTypeBody = z.object({
  name: z.string().trim().min(1).max(120),
  category: leaveCategoryEnum.optional(),
  annualAllowance: z.number().min(0).max(366).optional(),
  isPaid: z.boolean().optional(),
  requiresDocument: z.boolean().optional(),
  maxCarryForward: z.number().min(0).max(366).optional(),
  allowHalfDay: z.boolean().optional(),
  isActive: z.boolean().optional(),
});
const applyLeaveBody = z.object({
  leaveTypeId: z.string().uuid(),
  startDate: z.string().min(8),
  endDate: z.string().min(8),
  halfDayStart: z.boolean().optional(),
  halfDayEnd: z.boolean().optional(),
  reason: z.string().trim().min(1).max(2000),
  documentFileId: z.string().uuid().optional().nullable(),
  employeeId: z.string().uuid().optional().nullable(),
  internId: z.string().uuid().optional().nullable(),
});
const decideLeaveBody = z.object({
  decision: z.enum(['approve', 'reject']),
  reason: z.string().max(2000).optional().nullable(),
});

@RequireFeature(FEATURES.hrFullSuite)
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceLeaveService) {}

  @Get('settings')
  @RequirePermissions('hr.attendance.read')
  getSettings(@CurrentAuth() auth: AuthContext) {
    return this.attendance.getAttendanceSettings(auth);
  }

  @Patch('settings')
  @RequirePermissions('hr.attendance.update')
  updateSettings(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body() body: Record<string, unknown>) {
    return this.attendance.updateAttendanceSettings(auth, meta, body);
  }

  @Get('shifts')
  @RequirePermissions('hr.attendance.read')
  listShifts(@CurrentAuth() auth: AuthContext) {
    return this.attendance.listShifts(auth);
  }

  @Post('shifts')
  @RequirePermissions('hr.attendance.update')
  createShift(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(shiftBody)) body: z.infer<typeof shiftBody>) {
    return this.attendance.createShift(auth, meta, body);
  }

  @Patch('shifts/:id')
  @RequirePermissions('hr.attendance.update')
  updateShift(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.attendance.updateShift(auth, meta, id, body);
  }

  @Get('holidays')
  @RequirePermissions('hr.attendance.read')
  listHolidays(@CurrentAuth() auth: AuthContext, @Query('year') year?: string) {
    const parsed = year ? Number(year) : undefined;
    return this.attendance.listHolidays(auth, { year: parsed && Number.isInteger(parsed) ? parsed : undefined });
  }

  @Post('holidays')
  @RequirePermissions('hr.attendance.update')
  createHoliday(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(holidayBody)) body: z.infer<typeof holidayBody>) {
    return this.attendance.createHoliday(auth, meta, body);
  }

  @Delete('holidays/:id')
  @RequirePermissions('hr.attendance.update')
  deleteHoliday(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string) {
    return this.attendance.deleteHoliday(auth, meta, id);
  }

  @Post('check-in')
  @RequirePermissions('hr.attendance.create')
  checkIn(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body() body: { employeeId?: string | null; internId?: string | null; notes?: string | null }) {
    return this.attendance.checkIn(auth, meta, body ?? {});
  }

  @Post('check-out')
  @RequirePermissions('hr.attendance.create')
  checkOut(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body() body: { employeeId?: string | null; internId?: string | null }) {
    return this.attendance.checkOut(auth, meta, body ?? {});
  }

  @Post('records/manual')
  @RequirePermissions('hr.attendance.update')
  manualEntry(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(manualEntryBody)) body: z.infer<typeof manualEntryBody>) {
    return this.attendance.manualEntry(auth, meta, body);
  }

  @Get('records')
  @RequirePermissions('hr.attendance.read')
  listRecords(
    @CurrentAuth() auth: AuthContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('internId') internId?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const parsedStatus = attendanceStatusEnum.safeParse(status);
    return this.attendance.listRecords(auth, {
      from,
      to,
      employeeId,
      internId,
      status: parsedStatus.success ? parsedStatus.data : undefined,
      page: Math.max(1, Number(page) || 1),
      pageSize: Math.min(100, Math.max(1, Number(pageSize) || 20)),
    });
  }

  @Get('me')
  @RequirePermissions('hr.attendance.read')
  myAttendance(@CurrentAuth() auth: AuthContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.attendance.myAttendance(auth, { from, to });
  }

  @Get('register')
  @RequirePermissions('hr.attendance.read')
  register(@CurrentAuth() auth: AuthContext, @Query('date') date?: string) {
    return this.attendance.register(auth, date ?? new Date().toISOString().slice(0, 10));
  }

  @Post('corrections')
  @RequirePermissions('hr.attendance.create')
  requestCorrection(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(correctionBody)) body: z.infer<typeof correctionBody>) {
    return this.attendance.requestCorrection(auth, meta, body);
  }

  @Get('corrections')
  @RequirePermissions('hr.attendance.read')
  listCorrections(@CurrentAuth() auth: AuthContext, @Query('status') status?: string) {
    return this.attendance.listCorrections(auth, { status });
  }

  @Post('corrections/:id/review')
  @RequirePermissions('hr.attendance.approve')
  reviewCorrection(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string, @Body(new ZodValidationPipe(reviewBody)) body: z.infer<typeof reviewBody>) {
    return this.attendance.reviewCorrection(auth, meta, id, body);
  }

  @Post('exceptions/process')
  @RequirePermissions('hr.attendance.approve')
  detectExceptions(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body() body: { date?: string }) {
    return this.attendance.detectExceptions(auth, meta, body?.date ?? new Date().toISOString().slice(0, 10));
  }
}

@RequireFeature(FEATURES.hrFullSuite)
@Controller('leave')
export class LeaveController {
  constructor(private readonly attendance: AttendanceLeaveService) {}

  @Get('types')
  @RequirePermissions('hr.leave.read')
  listTypes(@CurrentAuth() auth: AuthContext) {
    return this.attendance.listLeaveTypes(auth);
  }

  @Post('types')
  @RequirePermissions('hr.leave.create')
  createType(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(leaveTypeBody)) body: z.infer<typeof leaveTypeBody>) {
    return this.attendance.createLeaveType(auth, meta, body);
  }

  @Patch('types/:id')
  @RequirePermissions('hr.leave.update')
  updateType(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.attendance.updateLeaveType(auth, meta, id, body);
  }

  @Get('balances')
  @RequirePermissions('hr.leave.read')
  listBalances(@CurrentAuth() auth: AuthContext, @Query('year') year?: string, @Query('employeeId') employeeId?: string, @Query('internId') internId?: string) {
    const parsed = year ? Number(year) : undefined;
    return this.attendance.listBalances(auth, { year: parsed && Number.isInteger(parsed) ? parsed : undefined, employeeId, internId });
  }

  @Get('requests')
  @RequirePermissions('hr.leave.read')
  listRequests(
    @CurrentAuth() auth: AuthContext,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('internId') internId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const parsed = leaveStatusEnum.safeParse(status);
    return this.attendance.listLeaveRequests(auth, {
      status: parsed.success ? parsed.data : undefined,
      employeeId,
      internId,
      page: Math.max(1, Number(page) || 1),
      pageSize: Math.min(100, Math.max(1, Number(pageSize) || 20)),
    });
  }

  @Post('requests')
  @RequirePermissions('hr.leave.create')
  applyLeave(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(applyLeaveBody)) body: z.infer<typeof applyLeaveBody>) {
    return this.attendance.applyLeave(auth, meta, body);
  }

  @Post('requests/:id/decide')
  @RequirePermissions('hr.leave.approve')
  decideLeave(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string, @Body(new ZodValidationPipe(decideLeaveBody)) body: z.infer<typeof decideLeaveBody>) {
    return this.attendance.decideLeave(auth, meta, id, body);
  }

  @Post('requests/:id/cancel')
  @RequirePermissions('hr.leave.create')
  cancelLeave(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string) {
    return this.attendance.cancelLeave(auth, meta, id);
  }
}

export { pageQuery, subjectBody };
