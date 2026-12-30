import type { NestExpressApplication } from '@nestjs/platform-express';
import { json, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { ForbiddenError, toErrorEnvelope } from '@scaleos/shared';
import { GLOBAL_PREFIX } from '../common/constants';
import { APP_LOGGER, type AppLogger } from '../common/logger';
import { getRequestId, requestContextMiddleware } from '../common/request-context.middleware';
import { getConsoleConfig, isIpAllowed } from './console-config';
import { clientIp } from './console.guard';

/** Applies to every request, including paths that match no route. */
function consoleHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!isIpAllowed(clientIp(req), getConsoleConfig().ipAllowlist)) {
    res.status(403).json(toErrorEnvelope(new ForbiddenError(), getRequestId(res, req)));
    return;
  }
  next();
}

/** Shared by console/main.ts and the tests. No CORS: the console web app proxies same-origin. */
export function configureConsoleApp(app: NestExpressApplication): void {
  const config = getConsoleConfig();
  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('trust proxy', config.trustProxyHops);
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );
  app.use(requestContextMiddleware(app.get<AppLogger>(APP_LOGGER)));
  app.use(consoleHeaders);
  app.use(json({ limit: '64kb' }));
  app.setGlobalPrefix(GLOBAL_PREFIX);
}
