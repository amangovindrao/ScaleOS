import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { CurrentAuth, CurrentMeta, RequirePermissions, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { StructureService } from './structure.service';
import { FEATURES } from '@scaleos/types';

const listTeamsSchema = z.object({
  q: z.string().trim().max(120).optional(),
  departmentId: z.string().uuid().optional(),
  status: z.enum(['active', 'inactive', 'archived']).optional(),
});

const teamFields = {
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).nullable().optional(),
  objectives: z.string().trim().max(4000).nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  leadUserId: z.string().uuid().nullable().optional(),
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  visibility: z.enum(['organization', 'department', 'private']).optional(),
};

const createTeamSchema = z.object(teamFields);
const updateTeamSchema = z.object({
  name: teamFields.name.optional(),
  description: teamFields.description,
  objectives: teamFields.objectives,
  departmentId: teamFields.departmentId,
  leadUserId: teamFields.leadUserId,
  status: teamFields.status,
  visibility: teamFields.visibility,
});
const membersSchema = z.object({ userIds: z.array(z.string().uuid()).max(500) });

@RequireFeature(FEATURES.governanceDepartmentsTeams)
@Controller('teams')
export class TeamsController {
  constructor(private readonly structure: StructureService) {}

  @RequirePermissions('platform.teams.read')
  @Get()
  async list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(listTeamsSchema)) query: z.infer<typeof listTeamsSchema>,
  ) {
    return this.structure.listTeams(auth, query);
  }

  @RequirePermissions('platform.teams.read')
  @Get(':id')
  async get(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.structure.getTeam(auth, id);
  }

  @RequirePermissions('platform.teams.create')
  @Post()
  async create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(createTeamSchema)) body: z.infer<typeof createTeamSchema>,
  ) {
    return this.structure.createTeam(auth, body, meta);
  }

  @RequirePermissions('platform.teams.update')
  @Patch(':id')
  async update(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateTeamSchema)) body: z.infer<typeof updateTeamSchema>,
  ) {
    return this.structure.updateTeam(auth, id, body, meta);
  }

  @RequirePermissions('platform.teams.delete')
  @Delete(':id')
  async archive(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta, @Param('id') id: string) {
    return this.structure.archiveTeam(auth, id, meta);
  }

  @RequirePermissions('platform.teams.update')
  @Put(':id/members')
  async setMembers(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(membersSchema)) body: z.infer<typeof membersSchema>,
  ) {
    return this.structure.setTeamMembers(auth, id, body.userIds, meta);
  }
}
