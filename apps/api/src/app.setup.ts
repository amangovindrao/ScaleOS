import { RequestMethod } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { json, urlencoded, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { GLOBAL_PREFIX } from './common/constants';
import type { AppLogger } from './common/logger';
import { requestContextMiddleware } from './common/request-context.middleware';
import type { AppConfig } from './config/app-config';

const UPLOAD_PATH =
  /^\/api\/v1\/(files|users\/me\/avatar|crm\/leads\/import|crm\/leads\/[0-9a-fA-F-]{36}\/attachments)\/?$/;

export function configureApp(
  app: NestExpressApplication,
  config: AppConfig,
  logger: AppLogger,
): void {
  app.disable('x-powered-by');
  app.use(helmet());
  // Trust exactly one proxy hop. `true` would let any caller choose their own IP address.
  app.set('trust proxy', config.TRUST_PROXY ? 1 : false);
  app.enableCors({
    origin: config.corsOrigins.length > 0 ? config.corsOrigins : false,
    credentials: true,
    exposedHeaders: ['x-request-id'],
  });
  app.use(requestContextMiddleware(logger));
  // Gateway signatures cover the exact bytes received, so keep them for webhook routes only.
  app.use(
    `/${GLOBAL_PREFIX}/finance/webhooks`,
    json({
      limit: '1mb',
      verify: (req, _res, buffer) => {
        (req as { rawBody?: Buffer }).rawBody = buffer;
      },
    }),
  );
  // Base64 uploads: 5 MB of file is about 6.7 MB of JSON.
  const uploadJson = json({ limit: '8mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'POST' && req.headers.cookie && UPLOAD_PATH.test(req.path)) uploadJson(req, res, next);
    else next();
  });
  app.use(json({ limit: '1mb' }));
  app.use(urlencoded({ extended: false, limit: '1mb' }));
  app.setGlobalPrefix(GLOBAL_PREFIX, {
    exclude: [
      { path: 'healthz', method: RequestMethod.GET },
      { path: 'readyz', method: RequestMethod.GET },
    ],
  });
}
