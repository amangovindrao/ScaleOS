import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CustomFieldsService } from './custom-fields.service';
import { FEATURES } from '@scaleos/types';

const fieldTypes = z.enum(['text', 'textarea', 'number', 'date', 'boolean', 'select', 'multi_select', 'email', 'phone', 'url']);

const fieldSchema = z.object({
  key: z.string().trim().max(50).optional(),
  label: z.string().trim().min(1).max(120),
  fieldType: fieldTypes,
  options: z.array(z.string().trim().min(1).max(120)).max(60).optional(),
  helpText: z.string().trim().max(400).optional().nullable(),
  isRequired: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
});

@RequireFeature(FEATURES.crmBasic)
@Controller('crm/custom-fields')
export class CustomFieldsController {
  constructor(private readonly customFields: CustomFieldsService) {}

  @RequirePermissions('crm.leads.read')
  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query('includeInactive') includeInactive?: string) {
    return this.customFields.list(auth, includeInactive === 'true' || includeInactive === '1');
  }

  @RequirePermissions('crm.settings.manage')
  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(fieldSchema)) body: z.infer<typeof fieldSchema>,
  ) {
    return this.customFields.create(auth, meta, body);
  }

  @RequirePermissions('crm.settings.manage')
  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(fieldSchema.omit({ key: true }).partial())) body: Partial<z.infer<typeof fieldSchema>>,
  ) {
    return this.customFields.update(auth, meta, id, body);
  }

  @RequirePermissions('crm.settings.manage')
  @Delete(':id')
  deactivate(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta, @Param('id') id: string) {
    return this.customFields.deactivate(auth, meta, id);
  }
}
