import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { CurrentAuth, CurrentMeta, RequirePermissions, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { IntegrationsService } from './integrations.service';
import { FEATURES } from '@scaleon/types';

const createSchema = z.object({
  providerKey: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Use letters, numbers, dashes or underscores'),
  name: z.string().trim().min(2).max(120),
  secretRef: z.string().trim().max(200).nullable().optional(),
  scopes: z.array(z.string().trim().max(80)).max(50).optional(),
});

const updateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  secretRef: z.string().trim().max(200).nullable().optional(),
  scopes: z.array(z.string().trim().max(80)).max(50).optional(),
});

@RequireFeature(FEATURES.integrationsConnectors)
@Controller('organizations/current/integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @RequirePermissions('integrations.connections.read')
  @Get()
  async list(@CurrentAuth() auth: AuthContext) {
    return this.integrations.list(auth);
  }

  @RequirePermissions('integrations.connections.create')
  @Post()
  async create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(createSchema)) body: z.infer<typeof createSchema>,
  ) {
    return this.integrations.create(auth, body, meta);
  }

  @RequirePermissions('integrations.connections.update')
  @Patch(':id')
  async update(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateSchema)) body: z.infer<typeof updateSchema>,
  ) {
    return this.integrations.update(auth, id, body, meta);
  }

  @RequirePermissions('integrations.connections.delete')
  @Delete(':id')
  async disconnect(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta, @Param('id') id: string) {
    return this.integrations.disconnect(auth, id, meta);
  }
}
