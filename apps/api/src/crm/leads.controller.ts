import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { LeadsService } from './leads.service';
import { LeadImportService } from './lead-import';
import { FEATURES } from '@scaleon/types';

const optionalText = (max: number) => z.string().trim().max(max).optional().nullable();

const leadBodySchema = z.object({
  name: z.string().trim().min(1).max(200),
  companyName: optionalText(200),
  contactPerson: optionalText(160),
  email: optionalText(320),
  phone: optionalText(40),
  whatsapp: optionalText(40),
  website: optionalText(300),
  industry: optionalText(120),
  businessLocation: optionalText(200),
  companySize: optionalText(60),
  socialProfiles: z.record(z.string(), z.string().max(300)).optional(),
  requiredServices: z.array(z.string().trim().min(1).max(120)).optional(),
  estimatedBudget: z.union([z.number(), z.string().trim().max(30)]).optional().nullable(),
  budgetCurrency: optionalText(3),
  source: z.string().trim().max(40).optional(),
  sourceDetail: optionalText(300),
  discoveryNotes: optionalText(5000),
  ownerUserId: z.string().uuid().optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  assignedToUserId: z.string().uuid().optional().nullable(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  stageId: z.string().uuid().optional(),
  prospectingStage: z
    .enum([
      'discovered',
      'details_verified',
      'qualified',
      'assigned',
      'outreach_started',
      'response_received',
      'followup_scheduled',
      'meeting_booked',
      'converted',
      'disqualified',
    ])
    .optional(),
  notes: optionalText(10000),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  customFields: z.record(z.string(), z.unknown()).optional(),
  lastContactedAt: optionalText(40),
  nextFollowUpAt: optionalText(40),
});

const leadListSchema = z.object({
  search: z.string().trim().max(200).optional(),
  stageId: z.string().uuid().optional(),
  stageKey: z.string().trim().max(80).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  source: z.string().trim().max(40).optional(),
  assignedToUserId: z.string().uuid().optional(),
  ownerUserId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  tag: z.string().trim().max(40).optional(),
  industry: z.string().trim().max(120).optional(),
  prospectingStage: z
    .enum([
      'discovered',
      'details_verified',
      'qualified',
      'assigned',
      'outreach_started',
      'response_received',
      'followup_scheduled',
      'meeting_booked',
      'converted',
      'disqualified',
    ])
    .optional(),
  createdFrom: z.string().trim().max(40).optional(),
  createdTo: z.string().trim().max(40).optional(),
  nextFollowUpFrom: z.string().trim().max(40).optional(),
  nextFollowUpTo: z.string().trim().max(40).optional(),
  archived: z.enum(['exclude', 'include', 'only']).optional(),
  merged: z.enum(['exclude', 'include', 'only']).optional(),
  view: z.enum(['all', 'mine', 'unassigned']).optional(),
  sort: z.enum(['createdAt', 'updatedAt', 'name', 'companyName', 'priority', 'nextFollowUpAt', 'lastContactedAt']).optional(),
  order: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

const activitySchema = z.object({
  type: z.enum(['note', 'internal_comment', 'follow_up', 'proposal', 'phone_call', 'email', 'whatsapp', 'meeting', 'ai_summary']),
  title: z.string().trim().max(200).optional(),
  description: optionalText(10000),
  occurredAt: optionalText(40),
  outcome: optionalText(2000),
  channel: z.enum(['phone', 'email', 'whatsapp', 'meeting', 'other']).optional().nullable(),
});

const activityListSchema = z.object({
  leadId: z.string().uuid().optional(),
  types: z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').map((v) => v.trim()).filter(Boolean) : undefined)),
  actorUserId: z.string().uuid().optional(),
  channel: z.string().trim().max(30).optional(),
  search: z.string().trim().max(200).optional(),
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

const bulkSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
  action: z.enum(['assign', 'stage', 'priority', 'archive', 'restore', 'tag', 'untag', 'department']),
  assignedToUserId: z.string().uuid().optional().nullable(),
  ownerUserId: z.string().uuid().optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  stageId: z.string().uuid().optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  note: optionalText(1000),
});

const mergeSchema = z.object({
  duplicateIds: z.array(z.string().uuid()).min(1).max(20),
});

const stageMoveSchema = z.object({
  stageId: z.string().uuid(),
  note: optionalText(1000),
});

const attachmentSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(1).max(120),
  contentBase64: z.string().min(1),
});

const importSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  format: z.enum(['csv', 'xlsx']).optional(),
  content: z.string().optional(),
  contentBase64: z.string().optional(),
  dryRun: z.boolean().optional(),
  onDuplicate: z.enum(['skip', 'create']).optional(),
  source: z.string().trim().max(40).optional(),
});

@RequireFeature(FEATURES.crmBasic)
@Controller('crm/leads')
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly imports: LeadImportService,
  ) {}

  @RequirePermissions('crm.leads.read')
  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(leadListSchema)) query: z.infer<typeof leadListSchema>,
  ) {
    return this.leads.list(auth, query);
  }

  @RequirePermissions('crm.leads.read')
  @Get('duplicates')
  duplicates(@CurrentAuth() auth: AuthContext) {
    return this.leads.duplicateGroups(auth);
  }

  @RequirePermissions('crm.leads.read')
  @Get('activities')
  activities(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(activityListSchema)) query: z.infer<typeof activityListSchema>,
  ) {
    return this.leads.listActivities(auth, query);
  }

  @RequirePermissions('crm.leads.import')
  @Get('import/batches')
  importBatches(@CurrentAuth() auth: AuthContext) {
    return this.imports.listBatches(auth);
  }

  @RequirePermissions('crm.leads.export')
  @Get('export')
  async exportRows(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(leadListSchema)) query: z.infer<typeof leadListSchema>,
  ) {
    return this.leads.exportRows(auth, { ...query, pageSize: 200, page: 1 });
  }

  @RequirePermissions('crm.leads.import')
  @Post('import')
  importLeads(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(importSchema)) body: z.infer<typeof importSchema>,
  ) {
    return this.imports.importLeads(auth, meta, body);
  }

  @RequirePermissions('crm.leads.update')
  @Post('bulk')
  bulk(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(bulkSchema)) body: z.infer<typeof bulkSchema>,
  ) {
    return this.leads.bulk(auth, meta, body);
  }

  @RequirePermissions('crm.leads.read')
  @Get('attachments/:attachmentId')
  async downloadAttachment(
    @CurrentAuth() auth: AuthContext,
    @Param('attachmentId') attachmentId: string,
    @Res() res: Response,
  ) {
    const { attachment, content } = await this.leads.getAttachment(auth, attachmentId);
    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(attachment.fileName)}"`);
    res.send(content);
  }

  @RequirePermissions('crm.leads.delete')
  @Delete('attachments/:attachmentId')
  deleteAttachment(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.leads.deleteAttachment(auth, meta, attachmentId);
  }

  @RequirePermissions('crm.leads.read')
  @Get(':id')
  getOne(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.leads.getOne(auth, id, { includeDetail: true });
  }

  @RequirePermissions('crm.leads.read')
  @Get(':id/activities')
  leadActivities(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(activityListSchema)) query: z.infer<typeof activityListSchema>,
  ) {
    return this.leads.listActivities(auth, { ...query, leadId: id });
  }

  @RequirePermissions('crm.leads.create')
  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(leadBodySchema)) body: z.infer<typeof leadBodySchema>,
  ) {
    return this.leads.create(auth, meta, body);
  }

  @RequirePermissions('crm.leads.update')
  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(leadBodySchema.partial())) body: z.infer<typeof leadBodySchema>,
  ) {
    return this.leads.update(auth, meta, id, body);
  }

  @RequirePermissions('crm.leads.delete')
  @Post(':id/archive')
  archive(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta, @Param('id') id: string) {
    return this.leads.archive(auth, meta, id, true);
  }

  @RequirePermissions('crm.leads.update')
  @Post(':id/restore')
  restore(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta, @Param('id') id: string) {
    return this.leads.restore(auth, meta, id);
  }

  @RequirePermissions('crm.leads.merge')
  @Post(':id/merge')
  merge(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(mergeSchema)) body: z.infer<typeof mergeSchema>,
  ) {
    return this.leads.merge(auth, meta, id, body.duplicateIds);
  }

  @RequirePermissions('crm.leads.update')
  @Post(':id/stage')
  moveStage(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(stageMoveSchema)) body: z.infer<typeof stageMoveSchema>,
  ) {
    return this.leads.moveStage(auth, meta, id, body.stageId, body.note);
  }

  @RequirePermissions('crm.leads.update')
  @Post(':id/activities')
  addActivity(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(activitySchema)) body: z.infer<typeof activitySchema>,
  ) {
    return this.leads.addActivity(auth, meta, id, body);
  }

  @RequirePermissions('crm.leads.update')
  @Post(':id/attachments')
  uploadAttachment(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(attachmentSchema)) body: z.infer<typeof attachmentSchema>,
  ) {
    return this.leads.uploadAttachment(auth, meta, id, body);
  }
}
