import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { EmailService } from '../auth/email.service';
import { AllExceptionsFilter } from '../common/http-exception.filter';
import { APP_LOGGER, createLogger } from '../common/logger';
import { ConsoleBradService } from './console-brad.service';
import { ConsoleControlsService } from './console-controls.service';
import { ConsoleDatabase } from './console-db';
import { ConsoleAuthController, ConsoleControlsController } from './console.controller';
import { ConsoleGuard } from './console.guard';
import { OwnerAuditService } from './owner-audit.service';
import { OwnerAuthService } from './owner-auth.service';

/** Root module of the separate Owner Console process. Never import it into AppModule. */
@Module({
  controllers: [ConsoleAuthController, ConsoleControlsController],
  providers: [
    {
      provide: APP_LOGGER,
      useFactory: () => createLogger(process.env.LOG_LEVEL || 'info', 'scaleos-console-api'),
    },
    ConsoleDatabase,
    EmailService,
    OwnerAuditService,
    OwnerAuthService,
    ConsoleControlsService,
    ConsoleBradService,
    { provide: APP_GUARD, useClass: ConsoleGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class ConsoleModule {}
