import { RequestMethod } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { json, urlencoded } from 'express';
import helmet from 'helmet';
import { GLOBAL_PREFIX } from './common/constants';
import type { AppLogger } from './common/logger';
import { requestContextMiddleware } from './common/request-context.middleware';
import type { AppConfig } from './config/app-config';

export function configureApp(
  app: NestExpressApplication,
  config: AppConfig,
  logger: AppLogger,
): void {
  app.disable('x-powered-by');
  app.use(helmet());
  app.set('trust proxy', config.TRUST_PROXY);
  app.enableCors({
    origin: config.corsOrigins.length > 0 ? config.corsOrigins : false,
    credentials: true,
    exposedHeaders: ['x-request-id'],
  });
  app.use(requestContextMiddleware(logger));
  app.use(json({ limit: '1mb' }));
  app.use(urlencoded({ extended: false, limit: '1mb' }));
  app.setGlobalPrefix(GLOBAL_PREFIX, {
    exclude: [
      { path: 'healthz', method: RequestMethod.GET },
      { path: 'readyz', method: RequestMethod.GET },
    ],
  });
}
