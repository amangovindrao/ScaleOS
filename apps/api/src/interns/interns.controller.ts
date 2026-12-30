import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  CoreFeature,
  CurrentAuth,
  MemberAccess,
  RequirePermissions,
  type AuthContext,
} from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { InternsService } from './interns.service';

const programBody = z.object({
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).optional(),
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  mentorUserId: z.string().uuid().optional(),
});
const internBody = z.object({
  programId: z.string().uuid(),
  email: z.string().trim().email().max(320),
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  college: z.string().trim().max(200).optional(),
  phone: z.string().trim().max(32).optional(),
  mentorUserId: z.string().uuid().optional(),
  teamId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
});
const assignBody = z.object({
  teamId: z.string().uuid().nullable().optional(),
  projectId: z.string().uuid().nullable().optional(),
  mentorUserId: z.string().uuid().nullable().optional(),
});
const assignmentBody = z.object({
  internId: z.string().uuid(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(2).max(4000),
  dueAt: z.string().datetime().optional(),
});
const importBody = z.object({
  programId: z.string().uuid(),
  fileName: z.string().trim().min(1).max(255),
  content: z.string().optional(),
  contentBase64: z.string().optional(),
});
const submitBody = z.object({ body: z.string().trim().min(2).max(8000) });
const checkInBody = z.object({
  note: z.string().trim().min(2).max(1000),
  workedOn: z.string().trim().max(400).optional(),
});
const reviewBody = z.object({
  feedback: z.string().trim().max(2000).optional(),
  score: z.number().int().min(0).max(100).optional(),
});
const uuid = z.string().uuid();

@CoreFeature()
@Controller('interns')
export class InternsController {
  constructor(private readonly interns: InternsService) {}

  @Get('programs')
  @RequirePermissions('platform.members.read')
  programs(@CurrentAuth() auth: AuthContext) {
    return this.interns.listPrograms(auth);
  }

  @Post('programs')
  @RequirePermissions('platform.members.create')
  createProgram(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(programBody)) body: z.infer<typeof programBody>,
  ) {
    return this.interns.createProgram(auth, body);
  }

  @Get()
  @RequirePermissions('platform.members.read')
  list(@CurrentAuth() auth: AuthContext, @Query('programId') programId?: string) {
    return this.interns.listInterns(auth, programId);
  }

  @Post()
  @RequirePermissions('platform.members.create')
  create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(internBody)) body: z.infer<typeof internBody>,
  ) {
    return this.interns.createIntern(auth, body);
  }

  @Post('import')
  @RequirePermissions('platform.members.create')
  importInterns(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(importBody)) body: z.infer<typeof importBody>,
  ) {
    return this.interns.importInterns(auth, body);
  }

  @Get('export')
  @RequirePermissions('platform.members.read')
  exportInterns(@CurrentAuth() auth: AuthContext, @Query('programId') programId?: string) {
    return this.interns.exportInterns(auth, programId);
  }

  @Post(':id/assign')
  @RequirePermissions('platform.members.create')
  assign(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(assignBody)) body: z.infer<typeof assignBody>,
  ) {
    return this.interns.assignIntern(auth, uuid.parse(id), body);
  }

  @Get(':id/assignments')
  @RequirePermissions('platform.members.read')
  assignments(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.interns.ownerAssignments(auth, uuid.parse(id));
  }

  @Get(':id/review')
  @RequirePermissions('platform.members.read')
  reviewBoard(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.interns.reviewBoard(auth, uuid.parse(id));
  }

  @Post('assignments')
  @RequirePermissions('platform.members.create')
  createAssignment(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(assignmentBody)) body: z.infer<typeof assignmentBody>,
  ) {
    return this.interns.createAssignment(auth, body);
  }

  @Post('submissions/:id/review')
  @RequirePermissions('platform.members.create')
  review(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewBody)) body: z.infer<typeof reviewBody>,
  ) {
    return this.interns.reviewSubmission(auth, uuid.parse(id), body);
  }

  @Get('me/panel')
  @MemberAccess()
  panel(@CurrentAuth() auth: AuthContext) {
    return this.interns.myPanel(auth);
  }

  @Get('me/work')
  @MemberAccess()
  work(@CurrentAuth() auth: AuthContext) {
    return this.interns.myWork(auth);
  }

  @Post('me/assignments/:id/submit')
  @MemberAccess()
  submit(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitBody)) body: z.infer<typeof submitBody>,
  ) {
    return this.interns.submit(auth, uuid.parse(id), body.body);
  }

  @Post('me/check-in')
  @MemberAccess()
  checkIn(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(checkInBody)) body: z.infer<typeof checkInBody>,
  ) {
    return this.interns.checkIn(auth, body.note, body.workedOn);
  }
}
