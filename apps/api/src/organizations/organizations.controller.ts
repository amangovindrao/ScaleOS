import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { CurrentAuth, CurrentMeta, OrganizationOptional, CoreFeature, MemberAccess, RequireFeature } from '../auth/auth.types';
import { RequirePermissions } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { OrganizationsService } from './organizations.service';
import { FEATURES } from '@scaleos/types';

const workingDaysSchema = z.array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']));

const TIME_FORMAT_VALUES = ['12h', '24h'] as const;
const timeFormatSchema = z.enum(TIME_FORMAT_VALUES).optional();

const optionalText = (max: number) => z.string().trim().max(max).optional().nullable();

const createOrganizationSchema = z.object({
  name: z.string().trim().min(2, 'Organization name is required').max(200),
  workspaceType: z.enum(['freelancer', 'agency']).optional(),
  description: optionalText(2000),
  businessType: optionalText(80),
  website: optionalText(300),
  contactEmail: optionalText(320),
  contactPhone: optionalText(32),
  timezone: z.string().trim().max(64).optional(),
  currency: z.string().trim().max(3).optional(),
  dateFormat: z.string().trim().max(40).optional(),
  timeFormat: timeFormatSchema,
  workingDays: workingDaysSchema.optional(),
});

const updateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  description: optionalText(2000),
  businessType: optionalText(80),
  website: optionalText(300),
  contactEmail: optionalText(320),
  contactPhone: optionalText(32),
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  city: optionalText(120),
  state: optionalText(120),
  postalCode: optionalText(20),
  country: optionalText(2),
  logoUrl: optionalText(500),
  workingDays: workingDaysSchema.nullable().optional(),
});

const updateSettingsSchema = z.object({
  general: updateOrganizationSchema.optional(),
  localization: z
    .object({
      timezone: z.string().trim().max(64).optional(),
      locale: z.string().trim().max(35).optional(),
      currency: z.string().trim().max(3).optional(),
      dateFormat: z.string().trim().max(40).optional(),
      timeFormat: timeFormatSchema,
    })
    .optional(),
  branding: z
    .object({
      brandName: optionalText(120),
      brandPrimaryColor: z.string().trim().max(9).optional().nullable(),
      brandSecondaryColor: z.string().trim().max(9).optional().nullable(),
    })
    .optional(),
  teamDefaults: z
    .object({
      defaultRoleKey: z.string().trim().max(80).optional().nullable(),
    })
    .optional(),
  notifications: z
    .object({
      emailEnabled: z.boolean().optional(),
      inAppEnabled: z.boolean().optional(),
      digestFrequency: z.enum(['instant', 'daily', 'weekly']).optional(),
      slackWebhookUrl: z.string().trim().url().max(500).optional().nullable(),
      telegramBotToken: z.string().trim().max(200).optional().nullable(),
      telegramChatId: z.string().trim().max(80).optional().nullable(),
    })
    .optional(),
});

const updateSecuritySchema = z.object({
  passwordPolicy: z
    .object({
      minLength: z.number().int().min(8).max(128).optional(),
      requireUppercase: z.boolean().optional(),
      requireLowercase: z.boolean().optional(),
      requireNumber: z.boolean().optional(),
      requireSymbol: z.boolean().optional(),
    })
    .optional(),
  session: z
    .object({
      ttlHours: z.number().int().min(1).max(720).optional(),
      idleTimeoutMinutes: z.number().int().min(5).max(10080).optional(),
      singleSession: z.boolean().optional(),
    })
    .optional(),
  loginRestrictions: z
    .object({
      allowedEmailDomains: z.array(z.string().trim().max(120)).max(50).optional(),
      requireStrongPassword: z.boolean().optional(),
    })
    .optional(),
});

const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  action: z.string().trim().max(120).optional(),
  resourceType: z.string().trim().max(80).optional(),
  securityOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

@CoreFeature()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @OrganizationOptional()
  @Get()
  async list(@CurrentAuth() auth: AuthContext) {
    const items = await this.organizationsService.listForUser(auth);
    return { items };
  }

  @OrganizationOptional()
  @Post()
  async create(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(createOrganizationSchema))
    body: z.infer<typeof createOrganizationSchema>,
  ) {
    const organization = await this.organizationsService.createOrganization(auth, body, meta);
    return { organization };
  }

  @MemberAccess()
  @Get('current')
  async current(@CurrentAuth() auth: AuthContext) {
    const organization = await this.organizationsService.getCurrent(auth);
    return { organization };
  }

  @RequirePermissions('platform.organization.manage')
  @Post('current/workspace-type')
  async changeWorkspaceType(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(z.object({ workspaceType: z.enum(['freelancer', 'agency']) })))
    body: { workspaceType: 'freelancer' | 'agency' },
  ) {
    const organization = await this.organizationsService.changeWorkspaceType(auth, body.workspaceType, meta);
    return { organization };
  }

  @RequirePermissions('platform.organization.manage')
  @Patch('current')
  async updateCurrent(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(updateOrganizationSchema))
    body: z.infer<typeof updateOrganizationSchema>,
  ) {
    const organization = await this.organizationsService.updateCurrent(auth, body, meta);
    return { organization };
  }

  @MemberAccess()
  @Get('current/dashboard')
  async dashboard(@CurrentAuth() auth: AuthContext) {
    return this.organizationsService.getDashboard(auth);
  }

  @RequirePermissions('platform.organization.read')
  @Get('current/settings')
  async settings(@CurrentAuth() auth: AuthContext) {
    return this.organizationsService.getSettings(auth);
  }

  @RequirePermissions('platform.organization.manage')
  @Patch('current/settings')
  async updateSettings(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(updateSettingsSchema))
    body: z.infer<typeof updateSettingsSchema>,
  ) {
    return this.organizationsService.updateSettings(auth, body, meta);
  }

  @RequirePermissions('platform.security.manage')
  @Patch('current/security')
  async updateSecurity(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(updateSecuritySchema))
    body: z.infer<typeof updateSecuritySchema>,
  ) {
    return this.organizationsService.updateSecurity(auth, body, meta);
  }

  @RequirePermissions('platform.audit.read')
  @RequireFeature(FEATURES.governanceAuditViewer)
  @Get('current/audit-logs')
  async auditLogs(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(auditQuerySchema))
    query: z.infer<typeof auditQuerySchema>,
  ) {
    return this.organizationsService.listAuditLogs(auth, query);
  }

  @RequirePermissions('platform.audit.read')
  @RequireFeature(FEATURES.governanceAuditViewer)
  @Get('current/security-logs')
  async securityLogs(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(auditQuerySchema))
    query: z.infer<typeof auditQuerySchema>,
  ) {
    return this.organizationsService.listAuditLogs(auth, { ...query, securityOnly: true });
  }

  @MemberAccess()
  @Get('current/:id')
  async byId(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    const current = await this.organizationsService.getCurrent(auth);
    if (current.id !== id) {
      return { organization: null };
    }
    return { organization: current };
  }
}

