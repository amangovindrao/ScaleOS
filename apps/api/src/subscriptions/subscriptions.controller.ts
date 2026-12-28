import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { CurrentAuth, CurrentMeta, RequirePermissions, RequirePlatformPermissions, CoreFeature, MemberAccess } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SubscriptionsService } from './subscriptions.service';

const listSubscriptionsSchema = z.object({
  status: z.enum(['trialing', 'active', 'past_due', 'cancelled', 'suspended']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const updateSubscriptionSchema = z.object({
  planId: z.string().uuid(),
  status: z.enum(['trialing', 'active', 'past_due', 'cancelled', 'suspended']).optional(),
  trialEndsAt: z.string().datetime().nullable().optional(),
  currentPeriodStart: z.string().datetime().nullable().optional(),
  currentPeriodEnd: z.string().datetime().nullable().optional(),
  providerRef: z.string().trim().max(200).nullable().optional(),
});

@CoreFeature()
@Controller('organizations/current')
export class OrganizationSubscriptionController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @RequirePermissions('billing.subscription.read')
  @Get('subscription')
  async getSubscription(@CurrentAuth() auth: AuthContext) {
    return this.subscriptions.getCurrentSubscription(auth);
  }

  @MemberAccess()
  @Get('entitlements')
  async getEntitlements(@CurrentAuth() auth: AuthContext) {
    return this.subscriptions.getCurrentEntitlements(auth);
  }
}

@Controller('platform')
export class PlatformSubscriptionController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @RequirePlatformPermissions('platform.plans.read')
  @Get('plans')
  async listPlans() {
    return this.subscriptions.listPlans();
  }

  @RequirePlatformPermissions('platform.plans.read')
  @Get('subscriptions')
  async listSubscriptions(
    @Query(new ZodValidationPipe(listSubscriptionsSchema)) query: z.infer<typeof listSubscriptionsSchema>,
  ) {
    return this.subscriptions.listSubscriptions(query);
  }

  @RequirePlatformPermissions('platform.plans.manage')
  @Post('organizations/:id/subscription')
  async updateSubscription(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') organizationId: string,
    @Body(new ZodValidationPipe(updateSubscriptionSchema)) body: z.infer<typeof updateSubscriptionSchema>,
  ) {
    return this.subscriptions.updateOrganizationSubscription(auth, organizationId, body, meta);
  }
}
