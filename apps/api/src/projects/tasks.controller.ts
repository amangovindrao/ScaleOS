import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { TasksService } from './tasks.service';
import { FEATURES } from '@scaleon/types';

const taskStatusEnum = z.enum([
  'backlog',
  'todo',
  'in_progress',
  'under_review',
  'changes_requested',
  'blocked',
  'completed',
  'cancelled',
]);
const taskPriorityEnum = z.enum(['low', 'medium', 'high', 'urgent']);
const visibilityEnum = z.enum(['internal', 'client_visible', 'management_private']);
const recurrenceEnum = z.enum(['none', 'daily', 'weekly', 'biweekly', 'monthly']);

const listQuery = z.object({
  projectId: z.string().uuid().optional(),
  assigneeUserId: z.string().uuid().optional(),
  status: taskStatusEnum.optional(),
  priority: taskPriorityEnum.optional(),
  parentTaskId: z.string().uuid().optional(),
  search: z.string().trim().max(160).optional(),
  overdue: z.enum(['true', 'false', '1', '0']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const taskBody = z.object({
  title: z.string().trim().min(1).max(240),
  description: z.string().max(20000).optional().nullable(),
  projectId: z.string().uuid().optional().nullable(),
  parentTaskId: z.string().uuid().optional().nullable(),
  milestoneId: z.string().uuid().optional().nullable(),
  clientId: z.string().uuid().optional().nullable(),
  priority: taskPriorityEnum.optional(),
  status: taskStatusEnum.optional(),
  assigneeUserId: z.string().uuid().optional().nullable(),
  reviewerUserId: z.string().uuid().optional().nullable(),
  startDate: z.string().optional().nullable(),
  dueDate: z.string().optional().nullable(),
  estimatedMinutes: z.number().int().min(0).max(100000).optional().nullable(),
  tags: z.array(z.string().trim().max(40)).max(30).optional(),
  customFields: z.record(z.string(), z.unknown()).optional(),
  isClientVisible: z.boolean().optional(),
});

const transitionBody = z.object({
  status: taskStatusEnum,
  blockedReason: z.string().trim().max(2000).optional().nullable(),
});

const assignBody = z.object({
  assigneeUserId: z.string().uuid().nullable(),
  reviewerUserId: z.string().uuid().optional().nullable(),
  ownerUserId: z.string().uuid().optional().nullable(),
});

const dependencyBody = z.object({
  dependsOnTaskId: z.string().uuid(),
  type: z.enum(['blocks', 'related']).optional(),
});

const checklistBody = z.object({
  title: z.string().trim().min(1).max(240),
  isRequired: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

const commentBody = z.object({
  body: z.string().trim().min(1).max(10000),
  visibility: visibilityEnum.optional(),
  parentCommentId: z.string().uuid().optional().nullable(),
  mentionedUserIds: z.array(z.string().uuid()).max(50).optional(),
});

const followUpBody = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional().nullable(),
  dueAt: z.string(),
  ownerUserId: z.string().uuid().optional().nullable(),
  recurrence: recurrenceEnum.optional(),
});

const reviewRequestBody = z.object({
  reviewerUserId: z.string().uuid(),
});

const reviewDecisionBody = z.object({
  decision: z.enum(['approved', 'changes_requested', 'rejected']),
  comments: z.string().max(10000).optional().nullable(),
});

@RequireFeature(FEATURES.deliveryProjects)
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @RequirePermissions('delivery.tasks.read')
  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodValidationPipe(listQuery)) query: z.infer<typeof listQuery>) {
    return this.tasks.list(auth, {
      ...query,
      overdue: query.overdue === 'true' || query.overdue === '1',
    });
  }

  @RequirePermissions('delivery.tasks.read')
  @Get('my-work')
  myWork(@CurrentAuth() auth: AuthContext) {
    return this.tasks.myWork(auth);
  }

  @RequirePermissions('delivery.tasks.create')
  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(taskBody)) body: z.infer<typeof taskBody>,
  ) {
    return this.tasks.create(auth, meta, body);
  }

  @RequirePermissions('delivery.tasks.read')
  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.tasks.get(auth, id);
  }

  @RequirePermissions('delivery.tasks.update')
  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(taskBody.partial())) body: Partial<z.infer<typeof taskBody>>,
  ) {
    return this.tasks.update(auth, meta, id, body);
  }

  @RequirePermissions('delivery.tasks.update')
  @Post(':id/status')
  transition(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(transitionBody)) body: z.infer<typeof transitionBody>,
  ) {
    return this.tasks.transition(auth, meta, id, body.status, body.blockedReason);
  }

  @RequirePermissions('delivery.tasks.assign')
  @Post(':id/assign')
  assign(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(assignBody)) body: z.infer<typeof assignBody>,
  ) {
    return this.tasks.assign(auth, meta, id, body);
  }

  @RequirePermissions('delivery.tasks.update')
  @Post(':id/dependencies')
  addDependency(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(dependencyBody)) body: z.infer<typeof dependencyBody>,
  ) {
    return this.tasks.addDependency(auth, meta, id, body);
  }

  @RequirePermissions('delivery.tasks.update')
  @Delete(':id/dependencies/:dependencyId')
  removeDependency(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Param('dependencyId') dependencyId: string,
  ) {
    return this.tasks.removeDependency(auth, id, dependencyId);
  }

  @RequirePermissions('delivery.tasks.update')
  @Post(':id/checklist')
  addChecklistItem(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(checklistBody)) body: z.infer<typeof checklistBody>,
  ) {
    return this.tasks.addChecklistItem(auth, id, body);
  }

  @RequirePermissions('delivery.tasks.update')
  @Patch(':id/checklist/:itemId')
  toggleChecklistItem(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body(new ZodValidationPipe(z.object({ isCompleted: z.boolean() }))) body: { isCompleted: boolean },
  ) {
    return this.tasks.toggleChecklistItem(auth, id, itemId, body.isCompleted);
  }

  @RequirePermissions('delivery.tasks.read')
  @Post(':id/comments')
  addComment(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(commentBody)) body: z.infer<typeof commentBody>,
  ) {
    return this.tasks.addComment(auth, id, body);
  }

  @RequirePermissions('delivery.tasks.update')
  @Delete(':id/comments/:commentId')
  deleteComment(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Param('commentId') commentId: string,
  ) {
    return this.tasks.deleteComment(auth, id, commentId);
  }

  @RequirePermissions('delivery.tasks.update')
  @Post(':id/follow-ups')
  addFollowUp(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(followUpBody)) body: z.infer<typeof followUpBody>,
  ) {
    return this.tasks.addFollowUp(auth, id, body);
  }

  @RequirePermissions('delivery.tasks.update')
  @Post('follow-ups/:followUpId/complete')
  completeFollowUp(@CurrentAuth() auth: AuthContext, @Param('followUpId') followUpId: string) {
    return this.tasks.completeFollowUp(auth, followUpId);
  }

  @RequirePermissions('delivery.tasks.update')
  @Post(':id/reviews')
  requestReview(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewRequestBody)) body: z.infer<typeof reviewRequestBody>,
  ) {
    return this.tasks.requestReview(auth, id, body);
  }

  @RequirePermissions('delivery.tasks.update')
  @Post('reviews/:reviewId/decision')
  decideReview(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('reviewId') reviewId: string,
    @Body(new ZodValidationPipe(reviewDecisionBody)) body: z.infer<typeof reviewDecisionBody>,
  ) {
    return this.tasks.decideReview(auth, meta, reviewId, body);
  }

  @RequirePermissions('delivery.tasks.read')
  @Get(':id/activity')
  activity(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.tasks.listActivity(auth, id);
  }
}
