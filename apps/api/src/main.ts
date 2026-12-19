import 'reflect-metadata';
import './load-env';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { APP_LOGGER, createLogger, type AppLogger } from './common/logger';
import { APP_CONFIG, type AppConfig } from './config/app-config';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn'],
    bodyParser: false,
  });
  const config = app.get<AppConfig>(APP_CONFIG);
  const logger = app.get<AppLogger>(APP_LOGGER);

  configureApp(app, config, logger);
  app.enableShutdownHooks();

  await app.listen(config.API_PORT, config.API_HOST);
  logger.info(
    { port: config.API_PORT, host: config.API_HOST, environment: config.NODE_ENV },
    'api_started',
  );
}

void bootstrap().catch((error: unknown) => {
  const fallbackLogger = createLogger('error', 'scaleon-api-bootstrap');
  fallbackLogger.fatal({ err: error }, 'api_failed_to_start');
  process.exitCode = 1;
});
