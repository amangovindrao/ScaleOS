import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentAuth,
  CurrentMeta,
  RequirePermissions,
  type AuthContext,
  type RequestMeta,
  RequireFeature,
} from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { TimeService } from './time.service';
import { WorkflowsService } from './workflows.service';
import { FEATURES } from '@scaleos/types';

const timeStatusEnum = z.enum(['draft', 'submitted', 'approved', 'rejected']);

const listQuery = z.object({
  projectId: z.string().uuid().optional(),
  taskId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  status: timeStatusEnum.optional(),
  running: z.enum(['true', 'false']).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const manualBody = z.object({
  projectId: z.string().uuid(),
  taskId: z.string().uuid().optional().nullable(),
  description: z.string().max(2000).optional().nullable(),
  workDate: z.string().optional(),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  durationMinutes: z.number().int().min(1).max(1440).optional(),
  billable: z.boolean().optional(),
});

const timerStartBody = z.object({
  projectId: z.string().uuid(),
  taskId: z.string().uuid().optional().nullable(),
  description: z.string().max(2000).optional().nullable(),
});

const timerStopBody = z.object({ breakMinutes: z.number().int().min(0).max(720).optional() });
const summaryQuery = z.object({ from: z.string().optional(), to: z.string().optional() });
const rejectBody = z.object({ reason: z.string().trim().min(1).max(2000) });

@RequireFeature(FEATURES.deliveryProjects)
@Controller('time-entries')
export class TimeController {
  constructor(private readonly time: TimeService) {}

  @RequirePermissions('delivery.time.read')
  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(listQuery)) query: z.infer<typeof listQuery>,
  ) {
    return this.time.list(auth, query);
  }

  @RequirePermissions('delivery.time.read')
  @Get('summary')
  summary(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(summaryQuery)) query: z.infer<typeof summaryQuery>,
  ) {
    return this.time.summary(auth, query);
  }

  @RequirePermissions('delivery.time.create')
  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(manualBody)) body: z.infer<typeof manualBody>,
  ) {
    return this.time.createManual(auth, meta, body);
  }

  @RequirePermissions('delivery.time.create')
  @Post('timer/start')
  startTimer(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(timerStartBody)) body: z.infer<typeof timerStartBody>,
  ) {
    return this.time.startTimer(auth, body);
  }

  @RequirePermissions('delivery.time.create')
  @Post(':id/timer/stop')
  stopTimer(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(timerStopBody)) body: z.infer<typeof timerStopBody>,
  ) {
    return this.time.stopTimer(auth, id, body.breakMinutes ?? 0);
  }

  @RequirePermissions('delivery.time.create')
  @Post(':id/submit')
  submit(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.time.submit(auth, id);
  }

  @RequirePermissions('delivery.time.approve')
  @Post(':id/approve')
  approve(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
  ) {
    return this.time.decide(auth, meta, id, true);
  }

  @RequirePermissions('delivery.time.approve')
  @Post(':id/reject')
  reject(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectBody)) body: z.infer<typeof rejectBody>,
  ) {
    return this.time.decide(auth, meta, id, false, body.reason);
  }
}

const ruleBody = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(2000).optional().nullable(),
  eventType: z.string().trim().min(1).max(120),
  conditions: z.record(z.string(), z.unknown()).optional(),
  actionType: z.string().trim().min(1).max(80),
  actionConfig: z.record(z.string(), z.unknown()).optional(),
  isActive: z.boolean().optional(),
});

const toggleBody = z.object({ isActive: z.boolean() });
const processBody = z.object({ limit: z.number().int().min(1).max(100).default(25) });

@RequireFeature(FEATURES.automationWorkflows)
@Controller('automation')
export class WorkflowsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @RequirePermissions('automation.workflows.read')
  @Get('rules')
  rules(@CurrentAuth() auth: AuthContext) {
    return this.workflows.listRules(auth);
  }

  @RequirePermissions('automation.workflows.create')
  @Post('rules')
  createRule(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(ruleBody)) body: z.infer<typeof ruleBody>,
  ) {
    return this.workflows.createRule(auth, meta, body);
  }

  @RequirePermissions('automation.workflows.update')
  @Post('rules/:id/toggle')
  toggleRule(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(toggleBody)) body: z.infer<typeof toggleBody>,
  ) {
    return this.workflows.toggleRule(auth, id, body.isActive);
  }

  @RequirePermissions('automation.workflows.read')
  @Get('runs')
  runs(@CurrentAuth() auth: AuthContext, @Query('ruleId') ruleId?: string) {
    return this.workflows.listRuns(auth, ruleId);
  }

  @RequirePermissions('automation.workflows.manage')
  @Post('runs/process')
  process(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(processBody)) body: z.infer<typeof processBody>,
  ) {
    return this.workflows.processPending(auth, body.limit);
  }
}
