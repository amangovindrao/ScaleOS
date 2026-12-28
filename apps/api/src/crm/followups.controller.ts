import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { FollowUpsService } from './followups.service';
import { FEATURES } from '@scaleon/types';

const followUpListSchema = z.object({
  view: z.enum(['today', 'upcoming', 'overdue', 'completed', 'mine', 'team', 'all']).optional(),
  leadId: z.string().uuid().optional(),
  assignedUserId: z.string().uuid().optional(),
  status: z.enum(['pending', 'completed', 'cancelled']).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  type: z.enum(['call', 'email', 'whatsapp', 'meeting', 'proposal', 'check_in', 'other']).optional(),
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

const followUpCreateSchema = z.object({
  leadId: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).optional().nullable(),
  type: z.enum(['call', 'email', 'whatsapp', 'meeting', 'proposal', 'check_in', 'other']).optional(),
  channel: z.enum(['phone', 'email', 'whatsapp', 'meeting', 'other']).optional().nullable(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  dueAt: z.string().trim().min(1).max(40),
  reminderAt: z.string().trim().max(40).optional().nullable(),
  assignedUserId: z.string().uuid().optional().nullable(),
  activityId: z.string().uuid().optional().nullable(),
});

const followUpUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(5000).optional().nullable(),
  type: z.enum(['call', 'email', 'whatsapp', 'meeting', 'proposal', 'check_in', 'other']).optional(),
  channel: z.enum(['phone', 'email', 'whatsapp', 'meeting', 'other']).optional().nullable(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  dueAt: z.string().trim().min(1).max(40).optional(),
  reminderAt: z.string().trim().max(40).optional().nullable(),
  assignedUserId: z.string().uuid().optional(),
});

const completeSchema = z.object({ outcome: z.string().trim().min(1).max(2000) });
const rescheduleSchema = z.object({
  dueAt: z.string().trim().min(1).max(40),
  reason: z.string().trim().max(1000).optional().nullable(),
  assignedUserId: z.string().uuid().optional().nullable(),
});
const cancelSchema = z.object({ reason: z.string().trim().max(1000).optional().nullable() });

@RequireFeature(FEATURES.crmBasic)
@Controller('crm/follow-ups')
export class FollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  @RequirePermissions('crm.followups.read')
  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(followUpListSchema)) query: z.infer<typeof followUpListSchema>,
  ) {
    return this.followUps.list(auth, query);
  }

  @RequirePermissions('crm.followups.create')
  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(followUpCreateSchema)) body: z.infer<typeof followUpCreateSchema>,
  ) {
    return this.followUps.create(auth, meta, body);
  }

  @RequirePermissions('crm.followups.create')
  @Post('scan-overdue')
  scanOverdue(@CurrentAuth() auth: AuthContext) {
    return this.followUps.scanOverdue(auth);
  }

  @RequirePermissions('crm.followups.update')
  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(followUpUpdateSchema)) body: z.infer<typeof followUpUpdateSchema>,
  ) {
    return this.followUps.update(auth, meta, id, body);
  }

  @RequirePermissions('crm.followups.update')
  @Post(':id/complete')
  complete(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(completeSchema)) body: z.infer<typeof completeSchema>,
  ) {
    return this.followUps.complete(auth, meta, id, body.outcome);
  }

  @RequirePermissions('crm.followups.update')
  @Post(':id/reschedule')
  reschedule(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rescheduleSchema)) body: z.infer<typeof rescheduleSchema>,
  ) {
    return this.followUps.reschedule(auth, meta, id, body);
  }

  @RequirePermissions('crm.followups.update')
  @Post(':id/cancel')
  cancel(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelSchema)) body: z.infer<typeof cancelSchema>,
  ) {
    return this.followUps.cancel(auth, meta, id, body.reason);
  }
}
