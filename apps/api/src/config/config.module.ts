import { Global, Module } from '@nestjs/common';
import { APP_LOGGER, createLogger } from '../common/logger';
import { DatabaseService, DB_CLIENT, PLATFORM_DB_CLIENT } from '../database/database.service';
import { APP_CONFIG, loadAppConfig, type AppConfig } from './app-config';

@Global()
@Module({
  providers: [
    {
      provide: APP_CONFIG,
      useFactory: (): AppConfig => loadAppConfig(process.env),
    },
    {
      provide: APP_LOGGER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => createLogger(config.LOG_LEVEL),
    },
    DatabaseService,
    {
      provide: DB_CLIENT,
      inject: [DatabaseService],
      useFactory: (database: DatabaseService) => database.client,
    },
    {
      provide: PLATFORM_DB_CLIENT,
      inject: [DatabaseService],
      useFactory: (database: DatabaseService) => database.platformClient,
    },
  ],
  exports: [APP_CONFIG, APP_LOGGER, DB_CLIENT, PLATFORM_DB_CLIENT],
})
export class AppConfigModule {}
