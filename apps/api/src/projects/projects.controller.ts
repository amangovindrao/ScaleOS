import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ProjectsService } from './projects.service';
import { FEATURES } from '@scaleos/types';

const projectStatusEnum = z.enum([
  'planning',
  'not_started',
  'active',
  'on_hold',
  'at_risk',
  'completed',
  'cancelled',
  'archived',
]);
const projectPriorityEnum = z.enum(['low', 'medium', 'high', 'urgent']);
const milestoneStatusEnum = z.enum(['planned', 'in_progress', 'completed', 'delayed', 'cancelled']);
const deliverableStatusEnum = z.enum(['draft', 'submitted', 'approved', 'rejected', 'superseded']);
const visibilityEnum = z.enum(['internal', 'client_visible', 'management_private']);

const projectBody = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(10000).optional().nullable(),
  clientId: z.string().uuid().optional().nullable(),
  dealId: z.string().uuid().optional().nullable(),
  categoryId: z.string().uuid().optional().nullable(),
  projectType: z.string().trim().max(60).optional(),
  priority: projectPriorityEnum.optional(),
  status: projectStatusEnum.optional(),
  managerUserId: z.string().uuid().optional().nullable(),
  startDate: z.string().optional().nullable(),
  targetEndDate: z.string().optional().nullable(),
  budgetAmount: z.number().nonnegative().max(1_000_000_000).optional().nullable(),
  budgetCurrency: z.string().length(3).optional(),
  estimatedHours: z.number().nonnegative().max(1_000_000).optional().nullable(),
  scope: z.string().max(20000).optional().nullable(),
  deliverablesSummary: z.string().max(20000).optional().nullable(),
  resourceNotes: z.string().max(20000).optional().nullable(),
  tags: z.array(z.string().trim().max(40)).max(30).optional(),
  customFields: z.record(z.string(), z.unknown()).optional(),
  internalNotes: z.string().max(20000).optional().nullable(),
  memberUserIds: z.array(z.string().uuid()).max(100).optional(),
});

const listQuery = z.object({
  status: projectStatusEnum.optional(),
  priority: projectPriorityEnum.optional(),
  categoryId: z.string().uuid().optional(),
  clientId: z.string().uuid().optional(),
  managerUserId: z.string().uuid().optional(),
  projectType: z.string().trim().max(60).optional(),
  search: z.string().trim().max(160).optional(),
  includeArchived: z.enum(['true', 'false', '1', '0']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const categoryBody = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional().nullable(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

const statusBody = z.object({
  key: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  name: z.string().trim().min(1).max(120),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  isTerminal: z.boolean().optional(),
});

const templateItem = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional().nullable(),
  kind: z.enum(['task', 'milestone', 'deliverable']).optional(),
  offsetDays: z.number().int().min(0).max(3650).optional(),
  durationDays: z.number().int().min(0).max(3650).optional(),
  estimateMinutes: z.number().int().min(0).max(100000).optional().nullable(),
  priority: projectPriorityEnum.optional().nullable(),
  roleKey: z.string().trim().max(60).optional().nullable(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
  parentIndex: z.number().int().min(0).max(500).optional().nullable(),
});

const templateBody = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(5000).optional().nullable(),
  projectType: z.string().trim().max(60).optional(),
  categoryId: z.string().uuid().optional().nullable(),
  defaultPriority: projectPriorityEnum.optional(),
  items: z.array(templateItem).min(1).max(300),
});

const instantiateBody = z.object({
  name: z.string().trim().min(1).max(200),
  startDate: z.string().optional().nullable(),
  targetEndDate: z.string().optional().nullable(),
  clientId: z.string().uuid().optional().nullable(),
});

const milestoneBody = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional().nullable(),
  dueDate: z.string().optional().nullable(),
  status: milestoneStatusEnum.optional(),
  ownerUserId: z.string().uuid().optional().nullable(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

const deliverableBody = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional().nullable(),
  milestoneId: z.string().uuid().optional().nullable(),
  linkUrl: z.string().url().max(500).optional().nullable(),
  fileId: z.string().uuid().optional().nullable(),
  dueDate: z.string().optional().nullable(),
  isClientVisible: z.boolean().optional(),
  status: deliverableStatusEnum.optional(),
});

const updateBody = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20000),
  visibility: visibilityEnum.optional(),
  isPinned: z.boolean().optional(),
});

const memberBody = z.object({
  userId: z.string().uuid(),
  role: z.enum(['manager', 'lead', 'member', 'viewer', 'client']).optional(),
});

@RequireFeature(FEATURES.deliveryProjects)
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @RequirePermissions('delivery.projects.read')
  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodValidationPipe(listQuery)) query: z.infer<typeof listQuery>) {
    return this.projects.list(auth, {
      ...query,
      includeArchived: query.includeArchived === 'true' || query.includeArchived === '1',
    });
  }

  @RequirePermissions('delivery.projects.read')
  @Get('overview')
  overview(@CurrentAuth() auth: AuthContext) {
    return this.projects.overview(auth);
  }

  @RequirePermissions('delivery.projects.read')
  @Get('categories')
  categories(@CurrentAuth() auth: AuthContext) {
    return this.projects.listCategories(auth);
  }

  @RequirePermissions('delivery.projects.create')
  @Post('categories')
  createCategory(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(categoryBody)) body: z.infer<typeof categoryBody>,
  ) {
    return this.projects.createCategory(auth, body);
  }

  @RequirePermissions('delivery.projects.read')
  @Get('statuses')
  statuses(@CurrentAuth() auth: AuthContext) {
    return this.projects.listStatuses(auth);
  }

  @RequirePermissions('delivery.projects.manage')
  @Post('statuses')
  createStatus(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(statusBody)) body: z.infer<typeof statusBody>,
  ) {
    return this.projects.createStatus(auth, body);
  }

  @RequirePermissions('delivery.projects.read')
  @Get('templates')
  templates(@CurrentAuth() auth: AuthContext) {
    return this.projects.listTemplates(auth);
  }

  @RequirePermissions('delivery.projects.create')
  @Post('templates')
  createTemplate(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(templateBody)) body: z.infer<typeof templateBody>,
  ) {
    return this.projects.createTemplate(auth, body);
  }

  @RequirePermissions('delivery.projects.create')
  @Post('templates/:id/instantiate')
  instantiate(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(instantiateBody)) body: z.infer<typeof instantiateBody>,
  ) {
    return this.projects.instantiateTemplate(auth, meta, id, body);
  }

  @RequirePermissions('delivery.projects.create')
  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(projectBody)) body: z.infer<typeof projectBody>,
  ) {
    return this.projects.create(auth, meta, body);
  }

  @RequirePermissions('delivery.projects.read')
  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.projects.get(auth, id);
  }

  @RequirePermissions('delivery.projects.update')
  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(projectBody.partial())) body: Partial<z.infer<typeof projectBody>>,
  ) {
    return this.projects.update(auth, meta, id, body);
  }

  @RequirePermissions('delivery.projects.delete')
  @Post(':id/archive')
  archive(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta, @Param('id') id: string) {
    return this.projects.archive(auth, meta, id);
  }

  @RequirePermissions('delivery.projects.update')
  @Post(':id/members')
  addMember(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(memberBody)) body: z.infer<typeof memberBody>,
  ) {
    return this.projects.addMember(auth, id, body);
  }

  @RequirePermissions('delivery.projects.update')
  @Delete(':id/members/:userId')
  removeMember(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Param('userId') userId: string) {
    return this.projects.removeMember(auth, id, userId);
  }

  @RequirePermissions('delivery.projects.read')
  @Get(':id/milestones')
  milestones(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.projects.listMilestones(auth, id);
  }

  @RequirePermissions('delivery.milestones.create')
  @Post(':id/milestones')
  createMilestone(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(milestoneBody)) body: z.infer<typeof milestoneBody>,
  ) {
    return this.projects.createMilestone(auth, id, body);
  }

  @RequirePermissions('delivery.milestones.update')
  @Patch('milestones/:milestoneId')
  updateMilestone(
    @CurrentAuth() auth: AuthContext,
    @Param('milestoneId') milestoneId: string,
    @Body(new ZodValidationPipe(milestoneBody.partial())) body: Partial<z.infer<typeof milestoneBody>>,
  ) {
    return this.projects.updateMilestone(auth, milestoneId, body);
  }

  @RequirePermissions('delivery.milestones.delete')
  @Delete('milestones/:milestoneId')
  deleteMilestone(@CurrentAuth() auth: AuthContext, @Param('milestoneId') milestoneId: string) {
    return this.projects.deleteMilestone(auth, milestoneId);
  }

  @RequirePermissions('delivery.deliverables.read')
  @Get(':id/deliverables')
  deliverables(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.projects.listDeliverables(auth, id);
  }

  @RequirePermissions('delivery.deliverables.create')
  @Post(':id/deliverables')
  createDeliverable(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(deliverableBody)) body: z.infer<typeof deliverableBody>,
  ) {
    return this.projects.createDeliverable(auth, id, body);
  }

  @RequirePermissions('delivery.deliverables.update')
  @Post('deliverables/:deliverableId/status')
  updateDeliverableStatus(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('deliverableId') deliverableId: string,
    @Body(new ZodValidationPipe(z.object({ status: deliverableStatusEnum }))) body: { status: z.infer<typeof deliverableStatusEnum> },
  ) {
    return this.projects.updateDeliverableStatus(auth, meta, deliverableId, body.status);
  }

  @RequirePermissions('delivery.projects.read')
  @Get(':id/updates')
  updates(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.projects.listUpdates(auth, id);
  }

  @RequirePermissions('delivery.projects.update')
  @Post(':id/updates')
  createUpdate(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateBody)) body: z.infer<typeof updateBody>,
  ) {
    return this.projects.createUpdate(auth, id, body);
  }
}
