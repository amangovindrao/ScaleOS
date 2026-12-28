import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Inject,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '@scaleon/database';
import { isAppError, toErrorEnvelope } from '@scaleon/shared';
import type { ApiErrorCode, ApiErrorEnvelope } from '@scaleon/types';
import { APP_LOGGER, type AppLogger } from './logger';
import { getRequestId } from './request-context.middleware';

const STATUS_TO_CODE: Readonly<Record<number, ApiErrorCode>> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'PRECONDITION_FAILED',
  429: 'RATE_LIMITED',
  502: 'AI_PROVIDER_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

const CODE_MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  VALIDATION_FAILED: 'Request validation failed',
  UNAUTHENTICATED: 'Authentication required',
  FORBIDDEN: 'You do not have permission to perform this action',
  NOT_FOUND: 'Resource not found',
  CONFLICT: 'The request conflicts with the current state',
  PRECONDITION_FAILED: 'The request could not be completed because a condition was not met',
  PAYLOAD_TOO_LARGE: 'Request payload is too large',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported media type',
  RATE_LIMITED: 'Too many requests. Please try again later.',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable. Please try again shortly.',
  INTERNAL_ERROR: 'An unexpected error occurred',
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(@Inject(APP_LOGGER) private readonly logger: AppLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    const requestId = getRequestId(res, req);

    if (isAppError(exception)) {
      for (const [name, value] of Object.entries(exception.headers)) {
        res.setHeader(name, value);
      }
      res.status(exception.status).json(toErrorEnvelope(exception, requestId));
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code =
        STATUS_TO_CODE[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_FAILED');
      const envelope: ApiErrorEnvelope = {
        error: {
          code,
          message: CODE_MESSAGES[code] ?? 'Request failed',
          details: null,
          requestId,
        },
      };
      if (status >= 500) {
        this.logger.error({ requestId, err: exception }, 'http_exception');
      }
      res.status(status).json(envelope);
      return;
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError && exception.code === 'P2003') {
      // A referenced record does not exist in this workspace (tenant-scoped foreign keys).
      res.status(422).json({
        error: {
          code: 'PRECONDITION_FAILED',
          message: 'A linked record was not found in this workspace.',
          details: null,
          requestId,
        },
      } satisfies ApiErrorEnvelope);
      return;
    }

    this.logger.error({ requestId, err: exception }, 'unhandled_exception');
    res.status(500).json(toErrorEnvelope(null, requestId));
  }
}
