import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, RequirePermissions, type AuthContext, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AnalyticsService } from './analytics.service';
import { FEATURES } from '@scaleos/types';

const periodSchema = z.object({
  preset: z.enum(['today', '7d', '30d', 'month', 'quarter', 'year', 'custom']).optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
});

@RequireFeature(FEATURES.analyticsDashboards)
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('overview')
  @RequirePermissions('analytics.dashboards.read')
  overview(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(periodSchema)) query: z.infer<typeof periodSchema>,
  ) {
    return this.analytics.financeOverview(auth, query);
  }

  @Get('receivables')
  @RequirePermissions('analytics.dashboards.read')
  receivables(@CurrentAuth() auth: AuthContext) {
    return this.analytics.outstandingInvoices(auth);
  }

  @Get('expenses')
  @RequirePermissions('analytics.dashboards.read')
  expenses(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(periodSchema)) query: z.infer<typeof periodSchema>,
  ) {
    return this.analytics.expenseSummary(auth, query);
  }

  @Get('revenue-forecast')
  @RequirePermissions('analytics.dashboards.read')
  revenueForecast(@CurrentAuth() auth: AuthContext) {
    return this.analytics.revenueForecast(auth);
  }

  @Get('sales-pipeline')
  @RequirePermissions('analytics.dashboards.read')
  salesPipeline(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(periodSchema)) query: z.infer<typeof periodSchema>,
  ) {
    return this.analytics.salesPipeline(auth, query);
  }

  @Get('clients')
  @RequirePermissions('analytics.dashboards.read')
  clients(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(periodSchema)) query: z.infer<typeof periodSchema>,
  ) {
    return this.analytics.clientSummary(auth, query);
  }

  @Get('projects')
  @RequirePermissions('analytics.dashboards.read')
  projects(@CurrentAuth() auth: AuthContext) {
    return this.analytics.projectStatus(auth);
  }

  @Get('team')
  @RequirePermissions('analytics.dashboards.read')
  team(@CurrentAuth() auth: AuthContext) {
    return this.analytics.teamSummary(auth);
  }
}
