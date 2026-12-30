import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AppLogger } from './logger';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,80}$/;

export function resolveRequestId(incoming: string | undefined): string {
  return incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
}

export function getRequestId(res: Response, req?: Request): string {
  const local: unknown = res.locals.requestId;
  if (typeof local === 'string' && local.length > 0) {
    return local;
  }
  const header = req?.header('x-request-id');
  return typeof header === 'string' && header.length > 0 ? header : 'unknown';
}

/** Routes that carry a secret in the path. */
const SECRET_PATHS = /(\/(?:invitations|public\/careers|public\/links)\/)[^/]+/i;

export function safeLogPath(url: string): string {
  return (url.split('?')[0] ?? '').replace(SECRET_PATHS, '$1[redacted]');
}

export function requestContextMiddleware(logger: AppLogger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const requestId = resolveRequestId(req.header('x-request-id'));
    res.locals.requestId = requestId;
    res.setHeader('x-request-id', requestId);

    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      logger.info(
        {
          requestId,
          method: req.method,
          path: safeLogPath(req.originalUrl),
          statusCode: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
          organizationId: req.header('x-organization-id') ?? undefined,
        },
        'http_request',
      );
    });

    next();
  };
}
