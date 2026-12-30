import 'reflect-metadata';
import '../load-env';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { APP_LOGGER, createLogger, type AppLogger } from '../common/logger';
import { getConsoleConfig } from './console-config';
import { ConsoleModule } from './console.module';
import { configureConsoleApp } from './console.setup';

async function bootstrap(): Promise<void> {
  const config = getConsoleConfig();
  const app = await NestFactory.create<NestExpressApplication>(ConsoleModule, {
    logger: ['error', 'warn'],
    bodyParser: false,
  });
  const logger = app.get<AppLogger>(APP_LOGGER);
  configureConsoleApp(app);
  app.enableShutdownHooks();
  if (!process.env.DATABASE_URL_CONSOLE) {
    logger.warn('console_using_fallback_database_url');
  }
  await app.listen(config.port, config.host);
  logger.info(
    {
      port: config.port,
      host: config.host,
      ipAllowlistEntries: config.ipAllowlist.length,
      auditExportFile: Boolean(config.auditExportFile),
    },
    'console_api_started',
  );
}

void bootstrap().catch((error: unknown) => {
  createLogger('error', 'scaleos-console-bootstrap').fatal(
    { err: error },
    'console_failed_to_start',
  );
  process.exitCode = 1;
});
