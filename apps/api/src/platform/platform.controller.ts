import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { CurrentAuth, CurrentMeta, RequirePlatformPermissions } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PlatformService } from './platform.service';

const listOrganizationsSchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['pending', 'active', 'suspended', 'archived']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const setStatusSchema = z.object({ status: z.enum(['active', 'suspended']) });

const listUsersSchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['pending_verification', 'active', 'suspended', 'deactivated']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const listAuditSchema = z.object({
  action: z.string().trim().max(120).optional(),
  resourceType: z.string().trim().max(80).optional(),
  organizationId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

@Controller('platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @RequirePlatformPermissions('platform.tenants.read')
  @Get('overview')
  async overview() {
    return this.platform.overview();
  }

  @RequirePlatformPermissions('platform.tenants.read')
  @Get('organizations')
  async listOrganizations(
    @Query(new ZodValidationPipe(listOrganizationsSchema)) query: z.infer<typeof listOrganizationsSchema>,
  ) {
    return this.platform.listOrganizations(query);
  }

  @RequirePlatformPermissions('platform.tenants.read')
  @Get('organizations/:id')
  async getOrganization(@Param('id') id: string) {
    return this.platform.getOrganization(id);
  }

  @RequirePlatformPermissions('platform.tenants.manage')
  @Post('organizations/:id/status')
  async setOrganizationStatus(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(setStatusSchema)) body: z.infer<typeof setStatusSchema>,
  ) {
    return this.platform.setOrganizationStatus(auth, id, body.status, meta);
  }

  @RequirePlatformPermissions('platform.tenants.read')
  @Get('users')
  async listUsers(@Query(new ZodValidationPipe(listUsersSchema)) query: z.infer<typeof listUsersSchema>) {
    return this.platform.listUsers(query);
  }

  @RequirePlatformPermissions('platform.tenant_audit.read')
  @Get('audit-logs')
  async listAuditLogs(@Query(new ZodValidationPipe(listAuditSchema)) query: z.infer<typeof listAuditSchema>) {
    return this.platform.listAuditLogs(query);
  }
}
