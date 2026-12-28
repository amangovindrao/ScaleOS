import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { CurrentAuth, CurrentMeta, RequirePermissions, CoreFeature, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { RolesService } from './roles.service';
import { FEATURES } from '@scaleon/types';

const createRoleSchema = z.object({
  name: z.string().trim().min(2, 'Role name is required').max(120),
  description: z.string().trim().max(500).optional().nullable(),
  permissionKeys: z.array(z.string().trim().min(3).max(120)).max(500),
});

const updateRoleSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  permissionKeys: z.array(z.string().trim().min(3).max(120)).max(500).optional(),
});

@CoreFeature()
@Controller('roles')
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @RequirePermissions('platform.roles.read')
  @Get()
  async list(@CurrentAuth() auth: AuthContext) {
    return this.rolesService.listRoles(auth);
  }

  @RequirePermissions('platform.roles.read')
  @Get('permissions')
  async permissions(@CurrentAuth() auth: AuthContext) {
    return this.rolesService.listPermissions(auth);
  }

  @RequirePermissions('platform.roles.manage')
  @RequireFeature(FEATURES.governanceCustomRbac)
  @Post()
  async create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(createRoleSchema)) body: z.infer<typeof createRoleSchema>,
  ) {
    return this.rolesService.createRole(auth, body, meta);
  }

  @RequirePermissions('platform.roles.manage')
  @RequireFeature(FEATURES.governanceCustomRbac)
  @Patch(':id')
  async update(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateRoleSchema)) body: z.infer<typeof updateRoleSchema>,
  ) {
    return this.rolesService.updateRole(auth, id, body, meta);
  }

  @RequirePermissions('platform.roles.manage')
  @RequireFeature(FEATURES.governanceCustomRbac)
  @Delete(':id')
  async remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
  ) {
    return this.rolesService.deleteRole(auth, id, meta);
  }
}
