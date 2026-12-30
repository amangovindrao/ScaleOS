import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { APP_CONFIG, type AppConfig } from './config/app-config';
import { AppConfigModule } from './config/config.module';
import { CoreModule } from './core/core.module';
import { HealthModule } from './health/health.module';
import { SystemModule } from './system/system.module';
import { AuthGuard } from './auth/auth.guard';
import { AuthModule } from './auth/auth.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { MembersModule } from './members/members.module';
import { RbacModule } from './rbac/rbac.module';
import { StructureModule } from './structure/structure.module';
import { UsersModule } from './users/users.module';
import { PlatformModule } from './platform/platform.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { CrmModule } from './crm/crm.module';
import { ProjectsModule } from './projects/projects.module';
import { FilesModule } from './files/files.module';
import { HrModule } from './hr/hr.module';
import { FinanceModule } from './finance/finance.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { AiModule } from './ai/ai.module';
import { SalesModule } from './sales/sales.controller';
import { BradModule } from './brad/brad.module';
import { InternsModule } from './interns/interns.module';
import { MailboxModule } from './mail/mail.module';
import { FeatureGuard } from './features/feature.guard';
import { FeaturesModule } from './features/features.module';

@Module({
  imports: [
    AppConfigModule,
    ThrottlerModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => [
        { ttl: config.RATE_LIMIT_TTL_MS, limit: config.RATE_LIMIT_LIMIT },
      ],
    }),
    CoreModule,
    FeaturesModule,
    HealthModule,
    SystemModule,
    AuthModule,
    MembersModule,
    // Must come before OrganizationsModule, whose current/:id route would swallow these paths.
    SubscriptionsModule,
    OrganizationsModule,
    RbacModule,
    StructureModule,
    UsersModule,
    PlatformModule,
    IntegrationsModule,
    CrmModule,
    ProjectsModule,
    FilesModule,
    HrModule,
    FinanceModule,
    AnalyticsModule,
    AiModule,
    SalesModule,
    BradModule,
    MailboxModule,
    InternsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: FeatureGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
