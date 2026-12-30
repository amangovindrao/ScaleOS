import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { NotFoundError } from '@scaleos/shared';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, Public, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature, SkipFeatureCheck } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { RecruitmentService } from './recruitment.service';
import { FEATURES } from '@scaleos/types';
import { Throttle } from '@nestjs/throttler';

const stageEnum = z.enum([
  'application_received',
  'screening',
  'shortlisted',
  'interview_scheduled',
  'interviewed',
  'offer_preparing',
  'offer_sent',
  'offer_accepted',
  'offer_declined',
  'hired',
  'joined',
  'rejected',
  'withdrawn',
]);
const employmentTypeEnum = z.enum(['full_time', 'part_time', 'contract', 'intern', 'probation', 'consultant']);
const workModeEnum = z.enum(['office', 'remote', 'hybrid']);
const offerStatusEnum = z.enum(['draft', 'sent', 'accepted', 'declined', 'expired', 'withdrawn']);
const interviewStatusEnum = z.enum(['scheduled', 'completed', 'cancelled', 'no_show']);
const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

const openingBody = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20000).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  hiringManagerId: z.string().uuid().optional().nullable(),
  employmentType: employmentTypeEnum.optional(),
  workMode: workModeEnum.optional(),
  location: z.string().trim().max(200).optional().nullable(),
  requiredSkills: z.array(z.string().trim().max(80)).max(50).optional(),
  openingsCount: z.number().int().min(1).max(1000).optional(),
  salaryRange: z.unknown().optional().nullable(),
  status: z.enum(['draft', 'open', 'paused', 'closed']).optional(),
  applicationDeadline: z.string().optional().nullable(),
  formConfig: z.unknown().optional(),
});
const candidateBody = z.object({
  jobOpeningId: z.string().uuid(),
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  email: z.string().email().max(320),
  phone: z.string().trim().max(40).optional().nullable(),
  location: z.string().trim().max(200).optional().nullable(),
  resumeFileId: z.string().uuid().optional().nullable(),
  source: z.string().trim().max(60).optional(),
  currentCompany: z.string().trim().max(200).optional().nullable(),
  experienceYears: z.number().min(0).max(70).optional().nullable(),
  skills: z.array(z.string().trim().max(80)).max(60).optional(),
  notes: z.string().max(5000).optional().nullable(),
  consentGivenAt: z.string().optional().nullable(),
});
const candidateUpdateBody = z.object({
  firstName: z.string().trim().min(1).max(120).optional(),
  lastName: z.string().trim().min(1).max(120).optional(),
  email: z.string().email().max(320).optional(),
  phone: z.string().trim().max(40).optional().nullable(),
  location: z.string().trim().max(200).optional().nullable(),
  resumeFileId: z.string().uuid().optional().nullable(),
  currentCompany: z.string().trim().max(200).optional().nullable(),
  experienceYears: z.number().min(0).max(70).optional().nullable(),
  skills: z.array(z.string().trim().max(80)).max(60).optional(),
  notes: z.string().max(5000).optional().nullable(),
  rating: z.number().int().min(1).max(5).optional().nullable(),
});
const stageBody = z.object({
  stage: stageEnum,
  notes: z.string().max(2000).optional().nullable(),
  rejectionReason: z.string().max(2000).optional().nullable(),
});
const templateBody = z.object({
  name: z.string().trim().min(1).max(150),
  roleCategory: z.string().trim().max(120).optional().nullable(),
  criteria: z.array(z.unknown()).max(100).optional(),
  questions: z.array(z.unknown()).max(200).optional(),
  isActive: z.boolean().optional(),
});
const scheduleBody = z.object({
  candidateId: z.string().uuid(),
  templateId: z.string().uuid().optional().nullable(),
  interviewerId: z.string().uuid(),
  scheduledAt: z.string().min(10),
  durationMinutes: z.number().int().min(5).max(480).optional(),
  mode: z.enum(['video', 'phone', 'in_person']).optional(),
  meetingLink: z.string().max(1000).optional().nullable(),
});
const completeInterviewBody = z.object({
  status: interviewStatusEnum,
  feedback: z.unknown().optional(),
  score: z.number().min(0).max(100).optional().nullable(),
  recommendation: z.enum(['strong_hire', 'hire', 'maybe', 'no_hire']).optional().nullable(),
});
const offerBody = z.object({
  candidateId: z.string().uuid(),
  position: z.string().trim().min(1).max(200),
  employmentType: employmentTypeEnum.optional(),
  compensation: z.unknown().optional(),
  startDate: z.string().optional().nullable(),
  documentFileId: z.string().uuid().optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
});
const offerUpdateBody = z.object({
  position: z.string().trim().min(1).max(200).optional(),
  employmentType: employmentTypeEnum.optional(),
  compensation: z.unknown().optional(),
  startDate: z.string().optional().nullable(),
  documentFileId: z.string().uuid().optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
  status: offerStatusEnum.optional(),
});
const portalApplyBody = z.object({
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  email: z.string().email().max(320),
  phone: z.string().trim().max(40).optional().nullable(),
  location: z.string().trim().max(200).optional().nullable(),
  resumeFileId: z.string().uuid().optional().nullable(),
  currentCompany: z.string().trim().max(200).optional().nullable(),
  experienceYears: z.number().min(0).max(70).optional().nullable(),
  skills: z.array(z.string().trim().max(80)).max(60).optional(),
  notes: z.string().max(5000).optional().nullable(),
  consent: z.boolean(),
});

@RequireFeature(FEATURES.hrFullSuite)
@Controller('recruitment')
export class RecruitmentController {
  constructor(private readonly recruitment: RecruitmentService) {}

  @Get('openings')
  @RequirePermissions('hr.recruitment.read')
  listOpenings(@CurrentAuth() auth: AuthContext, @Query('status') status?: string, @Query('search') search?: string) {
    return this.recruitment.listOpenings(auth, { status, search });
  }

  @Post('openings')
  @RequirePermissions('hr.recruitment.create')
  createOpening(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(openingBody)) body: z.infer<typeof openingBody>) {
    return this.recruitment.createOpening(auth, meta, body);
  }

  @Patch('openings/:id')
  @RequirePermissions('hr.recruitment.update')
  updateOpening(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.recruitment.updateOpening(auth, meta, id, body);
  }

  @Get('candidates')
  @RequirePermissions('hr.recruitment.read')
  listCandidates(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(z.object({ jobOpeningId: z.string().uuid().optional(), stage: stageEnum.optional(), search: z.string().trim().max(200).optional(), ...pageQuery })))
    query: { jobOpeningId?: string; stage?: z.infer<typeof stageEnum>; search?: string; page: number; pageSize: number },
  ) {
    return this.recruitment.listCandidates(auth, query as never);
  }

  @Post('candidates')
  @RequirePermissions('hr.recruitment.create')
  createCandidate(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(candidateBody)) body: z.infer<typeof candidateBody>) {
    return this.recruitment.createCandidate(auth, meta, body);
  }

  @Get('candidates/:id')
  @RequirePermissions('hr.recruitment.read')
  getCandidate(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.recruitment.getCandidate(auth, id);
  }

  @Patch('candidates/:id')
  @RequirePermissions('hr.recruitment.update')
  updateCandidate(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(candidateUpdateBody)) body: z.infer<typeof candidateUpdateBody>,
  ) {
    return this.recruitment.updateCandidate(auth, meta, id, body);
  }

  @Post('candidates/:id/stage')
  @RequirePermissions('hr.recruitment.update')
  transitionStage(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(stageBody)) body: z.infer<typeof stageBody>,
  ) {
    return this.recruitment.transitionStage(auth, meta, id, body as never);
  }

  @Get('interview-templates')
  @RequirePermissions('hr.recruitment.read')
  listTemplates(@CurrentAuth() auth: AuthContext) {
    return this.recruitment.listInterviewTemplates(auth);
  }

  @Post('interview-templates')
  @RequirePermissions('hr.recruitment.create')
  createTemplate(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(templateBody)) body: z.infer<typeof templateBody>) {
    return this.recruitment.createInterviewTemplate(auth, meta, body);
  }

  @Patch('interview-templates/:id')
  @RequirePermissions('hr.recruitment.update')
  updateTemplate(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.recruitment.updateInterviewTemplate(auth, meta, id, body);
  }

  @Get('interviews')
  @RequirePermissions('hr.recruitment.read')
  listInterviews(
    @CurrentAuth() auth: AuthContext,
    @Query('candidateId') candidateId?: string,
    @Query('status') status?: string,
    @Query('interviewerId') interviewerId?: string,
  ) {
    const parsed = interviewStatusEnum.safeParse(status);
    return this.recruitment.listInterviews(auth, { candidateId, interviewerId, status: parsed.success ? parsed.data : undefined });
  }

  @Post('interviews')
  @RequirePermissions('hr.recruitment.update')
  scheduleInterview(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(scheduleBody)) body: z.infer<typeof scheduleBody>) {
    return this.recruitment.scheduleInterview(auth, meta, body);
  }

  @Post('interviews/:id/complete')
  @RequirePermissions('hr.recruitment.update')
  completeInterview(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(completeInterviewBody)) body: z.infer<typeof completeInterviewBody>,
  ) {
    return this.recruitment.completeInterview(auth, meta, id, body);
  }

  @Get('offers')
  @RequirePermissions('hr.recruitment.read')
  listOffers(@CurrentAuth() auth: AuthContext, @Query('candidateId') candidateId?: string, @Query('status') status?: string) {
    const parsed = offerStatusEnum.safeParse(status);
    return this.recruitment.listOffers(auth, { candidateId, status: parsed.success ? parsed.data : undefined });
  }

  @Post('offers')
  @RequirePermissions('hr.recruitment.create')
  createOffer(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(offerBody)) body: z.infer<typeof offerBody>) {
    return this.recruitment.createOffer(auth, meta, body);
  }

  @Patch('offers/:id')
  @RequirePermissions('hr.recruitment.update')
  updateOffer(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(offerUpdateBody)) body: z.infer<typeof offerUpdateBody>,
  ) {
    return this.recruitment.updateOffer(auth, meta, id, body);
  }

  @Get('career-portal-keys')
  @RequirePermissions('hr.recruitment.read')
  listPortalKeys(@CurrentAuth() auth: AuthContext) {
    return this.recruitment.listPortalKeys(auth);
  }

  @Post('career-portal-keys')
  @RequirePermissions('hr.recruitment.update')
  createPortalKey(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Body(new ZodValidationPipe(z.object({ name: z.string().trim().min(1).max(150) }))) body: { name: string }) {
    return this.recruitment.createPortalKey(auth, meta, body);
  }

  @Post('career-portal-keys/:id/revoke')
  @RequirePermissions('hr.recruitment.update')
  revokePortalKey(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta | undefined, @Param('id') id: string) {
    return this.recruitment.revokePortalKey(auth, meta, id);
  }
}

@Controller('public/careers')
export class PublicCareersController {
  constructor(private readonly recruitment: RecruitmentService) {}

  @Public()
  @SkipFeatureCheck()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':key/jobs')
  async listJobs(@Param('key') key: string) {
    const result = await this.recruitment.portalListJobs(key);
    if (!result) throw new NotFoundError('Career portal link is invalid or has been revoked');
    return result;
  }

  @Public()
  @SkipFeatureCheck()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post(':key/jobs/:jobOpeningId/apply')
  async apply(
    @Param('key') key: string,
    @Param('jobOpeningId') jobOpeningId: string,
    @Body(new ZodValidationPipe(portalApplyBody)) body: z.infer<typeof portalApplyBody>,
  ) {
    const result = await this.recruitment.portalApply(key, jobOpeningId, body);
    if (!result) throw new NotFoundError('Career portal link is invalid or has been revoked');
    return result;
  }
}
