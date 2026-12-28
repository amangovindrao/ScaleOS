import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PipelineService } from './pipeline.service';
import { FEATURES } from '@scaleon/types';

const stageSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional().nullable(),
  color: z.string().trim().max(20).optional().nullable(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  isWon: z.boolean().optional(),
  isLost: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

const reorderSchema = z.object({ stageIds: z.array(z.string().uuid()).min(1).max(100) });

const boardSchema = z.object({
  search: z.string().trim().max(200).optional(),
  assignedToUserId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  priority: z.string().trim().max(20).optional(),
  perStageLimit: z.coerce.number().int().min(1).max(100).optional(),
});

const pageSchema = z.object({
  search: z.string().trim().max(200).optional(),
  stageId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

@RequireFeature(FEATURES.crmBasic)
@Controller('crm/pipeline')
export class PipelineController {
  constructor(private readonly pipeline: PipelineService) {}

  @RequirePermissions('crm.leads.read')
  @Get('stages')
  stages(@CurrentAuth() auth: AuthContext) {
    return this.pipeline.listStages(auth);
  }

  @RequirePermissions('crm.pipeline.manage')
  @Post('stages')
  createStage(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(stageSchema)) body: z.infer<typeof stageSchema>,
  ) {
    return this.pipeline.createStage(auth, meta, body);
  }

  @RequirePermissions('crm.pipeline.manage')
  @Patch('stages/:id')
  updateStage(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(stageSchema.partial())) body: z.infer<typeof stageSchema>,
  ) {
    return this.pipeline.updateStage(auth, meta, id, body);
  }

  @RequirePermissions('crm.pipeline.manage')
  @Post('stages/reorder')
  reorder(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(reorderSchema)) body: z.infer<typeof reorderSchema>,
  ) {
    return this.pipeline.reorderStages(auth, meta, body.stageIds);
  }

  @RequirePermissions('crm.pipeline.manage')
  @Delete('stages/:id')
  deactivate(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Query('reassignToStageId') reassignToStageId?: string,
  ) {
    return this.pipeline.deactivateStage(auth, meta, id, reassignToStageId);
  }

  @RequirePermissions('crm.leads.read')
  @Get('board')
  board(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(boardSchema)) query: z.infer<typeof boardSchema>,
  ) {
    return this.pipeline.board(auth, query);
  }

  @RequirePermissions('crm.leads.read')
  @Get('leads')
  leadsPage(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(pageSchema)) query: z.infer<typeof pageSchema>,
  ) {
    return this.pipeline.listLeadsPage(auth, query);
  }
}
