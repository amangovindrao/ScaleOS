import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { EmployeesService } from './employees.service';
import { InternsService } from './interns.service';
import { PerformanceService } from './performance.service';
import { FEATURES } from '@scaleos/types';

const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};
const employeeStatusEnum = z.enum(['onboarding', 'active', 'on_hold', 'notice_period', 'offboarded', 'archived']);
const employmentTypeEnum = z.enum(['full_time', 'part_time', 'contract', 'intern', 'probation', 'consultant']);
const workModeEnum = z.enum(['office', 'remote', 'hybrid']);
const internStatusEnum = z.enum(['applied', 'selected', 'offer_sent', 'accepted', 'onboarding', 'active', 'on_hold', 'completed', 'terminated', 'withdrawn']);
const trainingStatusEnum = z.enum(['not_started', 'in_progress', 'completed']);
const certificateTypeEnum = z.enum([
  'offer_letter',
  'joining_letter',
  'internship_agreement',
  'experience_letter',
  'completion_certificate',
  'custom',
]);

const trainingModuleBody = z.object({
  programId: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).optional().nullable(),
  resourceUrl: z.string().url().max(1000).optional().nullable(),
  sortOrder: z.number().int().min(0).optional(),
  isRequired: z.boolean().optional(),
});

const employeeListQuery = z.object({
  search: z.string().trim().max(200).optional(),
  status: employeeStatusEnum.optional(),
  departmentId: z.string().uuid().optional(),
  teamId: z.string().uuid().optional(),
  employmentType: employmentTypeEnum.optional(),
  includeArchived: z.coerce.boolean().optional(),
  ...pageQuery,
});
const employeeBody = z.object({
  userId: z.string().uuid().optional().nullable(),
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  email: z.string().email().max(320).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  designation: z.string().trim().max(120).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  teamId: z.string().uuid().optional().nullable(),
  managerId: z.string().uuid().optional().nullable(),
  mentorId: z.string().uuid().optional().nullable(),
  employmentType: employmentTypeEnum.optional(),
  status: employeeStatusEnum.optional(),
  joinDate: z.string().min(8),
  probationEndDate: z.string().optional().nullable(),
  confirmationDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  workLocation: z.string().trim().max(200).optional().nullable(),
  workMode: workModeEnum.optional(),
  dateOfBirth: z.string().optional().nullable(),
  skills: z.array(z.string().trim().max(80)).max(60).optional(),
  qualifications: z.unknown().optional(),
  experience: z.unknown().optional(),
  compensation: z.unknown().optional(),
  responsibilities: z.string().max(10000).optional().nullable(),
  profilePhotoUrl: z.string().max(1000).optional().nullable(),
});
const employeeUpdateBody = employeeBody.partial();
const checklistBody = z.object({
  subjectType: z.enum(['employee', 'intern']),
  employeeId: z.string().uuid().optional().nullable(),
  internId: z.string().uuid().optional().nullable(),
  kind: z.string().trim().max(40).optional(),
  dueDate: z.string().optional().nullable(),
  items: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        description: z.string().max(2000).optional().nullable(),
        category: z.string().trim().max(60).optional(),
        assigneeRole: z.string().trim().max(60).optional().nullable(),
        isRequired: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(100),
});
const documentBody = z.object({
  employeeId: z.string().uuid().optional().nullable(),
  internId: z.string().uuid().optional().nullable(),
  documentType: z.string().trim().min(1).max(60),
  title: z.string().trim().min(1).max(200),
  fileId: z.string().uuid().optional().nullable(),
  visibleToSubject: z.boolean().optional(),
  expiresAt: z.string().optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});
const documentUpdateBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  documentType: z.string().trim().min(1).max(60).optional(),
  fileId: z.string().uuid().optional().nullable(),
  status: z.enum(['active', 'expired', 'superseded', 'deleted']).optional(),
  visibleToSubject: z.boolean().optional(),
  expiresAt: z.string().optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});
const internListQuery = z.object({
  search: z.string().trim().max(200).optional(),
  status: internStatusEnum.optional(),
  programId: z.string().uuid().optional(),
  ...pageQuery,
});
const internBody = z.object({
  userId: z.string().uuid().optional().nullable(),
  programId: z.string().uuid().optional().nullable(),
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  email: z.string().email().max(320).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  college: z.string().trim().max(200).optional().nullable(),
  course: z.string().trim().max(120).optional().nullable(),
  specialization: z.string().trim().max(120).optional().nullable(),
  internshipRole: z.string().trim().max(120).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  teamId: z.string().uuid().optional().nullable(),
  mentorId: z.string().uuid().optional().nullable(),
  managerId: z.string().uuid().optional().nullable(),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  status: internStatusEnum.optional(),
  profilePhotoUrl: z.string().max(1000).optional().nullable(),
});
const trainingProgressBody = z.object({
  moduleId: z.string().uuid(),
  status: trainingStatusEnum,
  feedback: z.string().max(2000).optional().nullable(),
});
const weeklyReportBody = z.object({
  weekStart: z.string().min(8),
  weekEnd: z.string().min(8),
  summary: z.string().trim().min(1).max(10000),
  blockers: z.string().max(5000).optional().nullable(),
  hoursWorked: z.number().nonnegative().max(168).optional().nullable(),
});
const evaluationBody = z.object({
  evaluationType: z.enum(['mentor', 'final']),
  scores: z.record(z.string(), z.number()),
  strengths: z.string().max(5000).optional().nullable(),
  improvements: z.string().max(5000).optional().nullable(),
  comments: z.string().max(5000).optional().nullable(),
});
const certificateBody = z.object({
  internId: z.string().uuid(),
  certificateType: certificateTypeEnum.optional(),
  templateId: z.string().uuid().optional().nullable(),
  documentFileId: z.string().uuid().optional().nullable(),
});
const certificateTemplateBody = z.object({
  name: z.string().trim().min(1).max(150),
  type: certificateTypeEnum,
  bodyTemplate: z.string().min(1).max(20000),
  signatoryName: z.string().trim().max(150).optional().nullable(),
  signatoryTitle: z.string().trim().max(150).optional().nullable(),
});
const revokeBody = z.object({ reason: z.string().trim().min(1).max(1000) });
const announcementBody = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20000),
  audienceType: z.enum(['organization', 'department', 'team', 'employees', 'interns', 'user']).optional(),
  audienceId: z.string().uuid().optional().nullable(),
  requiresAck: z.boolean().optional(),
  isMandatory: z.boolean().optional(),
  attachments: z.array(z.unknown()).max(20).optional(),
  publish: z.boolean().optional(),
  expiresAt: z.string().optional().nullable(),
});
const cycleBody = z.object({
  name: z.string().trim().min(1).max(150),
  periodType: z.enum(['monthly', 'quarterly', 'half_yearly', 'annual', 'custom']).optional(),
  startDate: z.string().min(8),
  endDate: z.string().min(8),
  departmentId: z.string().uuid().optional().nullable(),
});
const cycleUpdateBody = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  periodType: z.string().trim().max(30).optional(),
  startDate: z.string().min(8).optional(),
  endDate: z.string().min(8).optional(),
  departmentId: z.string().uuid().optional().nullable(),
  status: z.enum(['draft', 'active', 'completed']).optional(),
});
const criterionBody = z.object({
  cycleId: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional().nullable(),
  weight: z.number().positive().max(1000).optional(),
  maxScore: z.number().int().positive().max(100).optional(),
  appliesTo: z.enum(['employee', 'intern']).optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});
const generateReviewsBody = z.object({
  cycleId: z.string().uuid(),
  subject: z.enum(['employee', 'intern']),
  departmentId: z.string().uuid().optional().nullable(),
});
const submitReviewBody = z.object({
  scores: z.record(z.string(), z.number()),
  strengths: z.string().max(5000).optional().nullable(),
  improvements: z.string().max(5000).optional().nullable(),
  goals: z.array(z.unknown()).max(50).optional(),
});
const reviewListQuery = z.object({
  cycleId: z.string().uuid().optional(),
  status: z.string().trim().max(30).optional(),
  reviewType: z.enum(['self', 'manager', 'mentor', 'peer']).optional(),
  ...pageQuery,
});

@RequireFeature(FEATURES.hrFullSuite)
@Controller('hr')
export class HrController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly interns: InternsService,
    private readonly performance: PerformanceService,
  ) {}

  @Get('settings')
  @RequirePermissions('hr.employees.read')
  getSettings(@CurrentAuth() auth: AuthContext) {
    return this.employees.getSettings(auth);
  }

  @Patch('settings')
  @RequirePermissions('hr.employees.update')
  updateSettings(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body() body: Record<string, unknown>) {
    return this.employees.updateSettings(auth, meta, body);
  }

  @Get('employees')
  @RequirePermissions('hr.employees.read')
  listEmployees(@CurrentAuth() auth: AuthContext, @Query(new ZodValidationPipe(employeeListQuery)) query: z.infer<typeof employeeListQuery>) {
    return this.employees.list(auth, query);
  }

  @Post('employees')
  @RequirePermissions('hr.employees.create')
  createEmployee(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(employeeBody)) body: z.infer<typeof employeeBody>) {
    return this.employees.create(auth, meta, body);
  }

  @Get('employees/:id')
  @RequirePermissions('hr.employees.read')
  getEmployee(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.employees.get(auth, id);
  }

  @Patch('employees/:id')
  @RequirePermissions('hr.employees.update')
  updateEmployee(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(employeeUpdateBody)) body: z.infer<typeof employeeUpdateBody>,
  ) {
    return this.employees.update(auth, meta, id, body);
  }

  @Post('employees/:id/archive')
  @RequirePermissions('hr.employees.delete')
  archiveEmployee(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string) {
    return this.employees.archive(auth, meta, id);
  }

  @Get('employees/:id/history')
  @RequirePermissions('hr.employees.read')
  employeeHistory(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.employees.history(auth, id);
  }

  @Get('checklists')
  @RequirePermissions('hr.employees.read')
  listChecklists(
    @CurrentAuth() auth: AuthContext,
    @Query('employeeId') employeeId?: string,
    @Query('internId') internId?: string,
    @Query('status') status?: string,
  ) {
    return this.employees.listChecklists(auth, { employeeId, internId, status });
  }

  @Post('checklists')
  @RequirePermissions('hr.employees.create')
  createChecklist(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(checklistBody)) body: z.infer<typeof checklistBody>) {
    return this.employees.createChecklist(auth, meta, body);
  }

  @Post('checklists/items/:itemId/complete')
  @RequirePermissions('hr.employees.update')
  completeChecklistItem(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('itemId') itemId: string) {
    return this.employees.completeChecklistItem(auth, meta, itemId);
  }

  @Get('documents')
  @RequirePermissions('hr.employees.read')
  listDocuments(@CurrentAuth() auth: AuthContext, @Query('employeeId') employeeId?: string, @Query('internId') internId?: string) {
    return this.employees.listDocuments(auth, { employeeId, internId });
  }

  @Post('documents')
  @RequirePermissions('hr.documents.create')
  createDocument(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(documentBody)) body: z.infer<typeof documentBody>) {
    return this.employees.createDocument(auth, meta, body);
  }

  @Get('documents/:id/access')
  @RequirePermissions('hr.employees.read')
  accessDocument(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string) {
    return this.employees.accessDocument(auth, meta, id);
  }

  @Patch('documents/:id')
  @RequirePermissions('hr.documents.update')
  updateDocument(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(documentUpdateBody)) body: z.infer<typeof documentUpdateBody>,
  ) {
    return this.employees.updateDocument(auth, meta, id, body);
  }

  @Get('internship-programs')
  @RequirePermissions('hr.interns.read')
  listPrograms(@CurrentAuth() auth: AuthContext) {
    return this.interns.listPrograms(auth);
  }

  @Post('internship-programs')
  @RequirePermissions('hr.internships.manage')
  createProgram(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body() body: Record<string, unknown>) {
    return this.interns.createProgram(auth, meta, body);
  }

  @Patch('internship-programs/:id')
  @RequirePermissions('hr.internships.manage')
  updateProgram(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.interns.updateProgram(auth, meta, id, body);
  }

  @Get('interns')
  @RequirePermissions('hr.interns.read')
  listInterns(@CurrentAuth() auth: AuthContext, @Query(new ZodValidationPipe(internListQuery)) query: z.infer<typeof internListQuery>) {
    return this.interns.listInterns(auth, query);
  }

  @Post('interns')
  @RequirePermissions('hr.interns.create')
  createIntern(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(internBody)) body: z.infer<typeof internBody>) {
    return this.interns.createIntern(auth, meta, body);
  }

  @Get('interns/:id')
  @RequirePermissions('hr.interns.read')
  getIntern(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.interns.getIntern(auth, id);
  }

  @Patch('interns/:id')
  @RequirePermissions('hr.interns.update')
  updateIntern(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(internBody.partial())) body: z.infer<ReturnType<typeof internBody.partial>>,
  ) {
    return this.interns.updateIntern(auth, meta, id, body);
  }

  @Post('interns/:id/status')
  @RequirePermissions('hr.interns.update')
  transitionIntern(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(z.object({ status: internStatusEnum, terminationReason: z.string().max(2000).optional().nullable(), completionDate: z.string().optional().nullable() })))
    body: { status: z.infer<typeof internStatusEnum>; terminationReason?: string | null; completionDate?: string | null },
  ) {
    return this.interns.transitionIntern(auth, meta, id, body);
  }

  @Get('interns/:id/certificate-eligibility')
  @RequirePermissions('hr.interns.read')
  certificateEligibility(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.interns.certificateEligibility(auth, id);
  }

  @Get('training-modules')
  @RequirePermissions('hr.training.read')
  listModules(@CurrentAuth() auth: AuthContext, @Query('programId') programId?: string) {
    return this.interns.listModules(auth, { programId });
  }

  @Post('training-modules')
  @RequirePermissions('hr.training.create')
  createModule(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(trainingModuleBody)) body: z.infer<typeof trainingModuleBody>,
  ) {
    return this.interns.createModule(auth, meta, body);
  }

  @Patch('training-modules/:id')
  @RequirePermissions('hr.training.update')
  updateModule(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.interns.updateModule(auth, meta, id, body);
  }

  @Put('interns/:internId/training-progress')
  @RequirePermissions('hr.attendance.create')
  upsertTrainingProgress(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('internId') internId: string,
    @Body(new ZodValidationPipe(trainingProgressBody)) body: z.infer<typeof trainingProgressBody>,
  ) {
    return this.interns.upsertTrainingProgress(auth, meta, internId, body);
  }

  @Post('interns/:internId/weekly-reports')
  @RequirePermissions('hr.attendance.create')
  upsertWeeklyReport(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('internId') internId: string,
    @Body(new ZodValidationPipe(weeklyReportBody)) body: z.infer<typeof weeklyReportBody>,
  ) {
    return this.interns.upsertWeeklyReport(auth, meta, internId, body);
  }

  @Post('weekly-reports/:reportId/review')
  @RequirePermissions('hr.interns.update')
  reviewWeeklyReport(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('reportId') reportId: string,
    @Body(new ZodValidationPipe(z.object({ mentorFeedback: z.string().trim().min(1).max(10000) }))) body: { mentorFeedback: string },
  ) {
    return this.interns.reviewWeeklyReport(auth, meta, reportId, body);
  }

  @Post('interns/:internId/evaluations')
  @RequirePermissions('hr.performance.update')
  createEvaluation(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('internId') internId: string,
    @Body(new ZodValidationPipe(evaluationBody)) body: z.infer<typeof evaluationBody>,
  ) {
    return this.interns.createEvaluation(auth, meta, internId, body);
  }

  @Get('certificate-templates')
  @RequirePermissions('hr.certificates.read')
  listCertificateTemplates(@CurrentAuth() auth: AuthContext) {
    return this.interns.listCertificateTemplates(auth);
  }

  @Post('certificate-templates')
  @RequirePermissions('hr.certificates.create')
  createCertificateTemplate(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(certificateTemplateBody)) body: z.infer<typeof certificateTemplateBody>,
  ) {
    return this.interns.createCertificateTemplate(auth, meta, body);
  }

  @Get('certificates')
  @RequirePermissions('hr.certificates.read')
  listCertificates(@CurrentAuth() auth: AuthContext, @Query('internId') internId?: string, @Query('status') status?: 'issued' | 'revoked') {
    return this.interns.listCertificates(auth, { internId, status });
  }

  @Post('certificates')
  @RequirePermissions('hr.certificates.create')
  issueCertificate(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(certificateBody)) body: z.infer<typeof certificateBody>) {
    return this.interns.issueCertificate(auth, meta, {
      internId: body.internId,
      certificateType: body.certificateType,
      templateId: body.templateId,
      documentFileId: body.documentFileId,
    });
  }

  @Post('certificates/:id/revoke')
  @RequirePermissions('hr.certificates.revoke')
  revokeCertificate(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(revokeBody)) body: z.infer<typeof revokeBody>,
  ) {
    return this.interns.revokeCertificate(auth, meta, id, body.reason);
  }

  @Get('announcements')
  @RequirePermissions('hr.announcements.read')
  listAnnouncements(@CurrentAuth() auth: AuthContext) {
    return this.performance.listAnnouncements(auth);
  }

  @Post('announcements')
  @RequirePermissions('hr.announcements.create')
  createAnnouncement(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(announcementBody)) body: z.infer<typeof announcementBody>) {
    return this.performance.createAnnouncement(auth, meta, body);
  }

  @Patch('announcements/:id')
  @RequirePermissions('hr.announcements.update')
  updateAnnouncement(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(announcementBody.partial())) body: z.infer<ReturnType<typeof announcementBody.partial>>,
  ) {
    return this.performance.updateAnnouncement(auth, meta, id, body);
  }

  @Post('announcements/:id/acknowledge')
  @RequirePermissions('hr.announcements.read')
  acknowledgeAnnouncement(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string) {
    return this.performance.acknowledgeAnnouncement(auth, meta, id);
  }

  @Get('performance/cycles')
  @RequirePermissions('hr.performance.read')
  listCycles(@CurrentAuth() auth: AuthContext) {
    return this.performance.listCycles(auth);
  }

  @Post('performance/cycles')
  @RequirePermissions('hr.performance.create')
  createCycle(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(cycleBody)) body: z.infer<typeof cycleBody>) {
    return this.performance.createCycle(auth, meta, body);
  }

  @Patch('performance/cycles/:id')
  @RequirePermissions('hr.performance.update')
  updateCycle(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cycleUpdateBody)) body: z.infer<typeof cycleUpdateBody>,
  ) {
    return this.performance.updateCycle(auth, meta, id, body);
  }

  @Get('performance/criteria')
  @RequirePermissions('hr.performance.read')
  listCriteria(@CurrentAuth() auth: AuthContext, @Query('cycleId') cycleId?: string, @Query('appliesTo') appliesTo?: string) {
    return this.performance.listCriteria(auth, { cycleId, appliesTo });
  }

  @Post('performance/criteria')
  @RequirePermissions('hr.performance.create')
  createCriterion(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(criterionBody)) body: z.infer<typeof criterionBody>) {
    return this.performance.createCriterion(auth, meta, body);
  }

  @Patch('performance/criteria/:id')
  @RequirePermissions('hr.performance.update')
  updateCriterion(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.performance.updateCriterion(auth, meta, id, body);
  }

  @Post('performance/reviews/generate')
  @RequirePermissions('hr.performance.create')
  generateReviews(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(generateReviewsBody)) body: z.infer<typeof generateReviewsBody>) {
    return this.performance.generateReviews(auth, meta, body);
  }

  @Get('performance/reviews')
  @RequirePermissions('hr.performance.read')
  listReviews(@CurrentAuth() auth: AuthContext, @Query(new ZodValidationPipe(reviewListQuery)) query: z.infer<typeof reviewListQuery>) {
    return this.performance.listReviews(auth, query);
  }

  @Post('performance/reviews/:id/submit')
  @RequirePermissions('hr.performance.submit')
  submitReview(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitReviewBody)) body: z.infer<typeof submitReviewBody>,
  ) {
    return this.performance.submitReview(auth, meta, id, body);
  }

  @Post('performance/reviews/:id/acknowledge')
  @RequirePermissions('hr.performance.read')
  acknowledgeReview(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string) {
    return this.performance.acknowledgeReview(auth, meta, id);
  }

  @Get('dashboard')
  @RequirePermissions('hr.employees.read')
  dashboard(@CurrentAuth() auth: AuthContext) {
    return this.performance.dashboard(auth);
  }
}
