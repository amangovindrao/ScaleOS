import type { ApiErrorCode, ApiErrorDetail, ApiErrorEnvelope } from '@scaleos/types';

export interface AppErrorOptions {
  details?: ApiErrorDetail[] | null;
  cause?: unknown;
  /** Safe hints for the client, e.g. Retry-After seconds. */
  headers?: Record<string, string>;
}

export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details: ApiErrorDetail[] | null;
  readonly headers: Record<string, string>;

  constructor(code: ApiErrorCode, status: number, message: string, options: AppErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.details = options.details ?? null;
    this.headers = options.headers ?? {};
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Request validation failed', details: ApiErrorDetail[] | null = null) {
    super('VALIDATION_FAILED', 400, message, { details });
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = 'Authentication required') {
    super('UNAUTHENTICATED', 401, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action') {
    super('FORBIDDEN', 403, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super('NOT_FOUND', 404, message);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'The request conflicts with the current state', details: ApiErrorDetail[] | null = null) {
    super('CONFLICT', 409, message, { details });
  }
}

export class PreconditionFailedError extends AppError {
  constructor(message = 'The request could not be completed because a condition was not met') {
    super('PRECONDITION_FAILED', 422, message);
  }
}

export class IdempotencyKeyReusedError extends AppError {
  constructor() {
    super(
      'IDEMPOTENCY_KEY_REUSED',
      409,
      'This idempotency key was already used with a different request payload',
    );
  }
}

export class RateLimitedError extends AppError {
  constructor(retryAfterSeconds?: number) {
    super('RATE_LIMITED', 429, 'Too many requests. Please try again later.', {
      headers: retryAfterSeconds ? { 'Retry-After': String(retryAfterSeconds) } : {},
    });
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'The service is temporarily unavailable. Please try again shortly.') {
    super('SERVICE_UNAVAILABLE', 503, message);
  }
}

export class FeatureNotEntitledError extends AppError {
  constructor(message = 'This feature is not included in your current plan') {
    super('FEATURE_NOT_ENTITLED', 403, message);
  }
}

/** A plan limit (seats, clients, projects, storage, AI requests) would be exceeded. */
export class LimitReachedError extends AppError {
  constructor(message = 'Your plan limit has been reached. Upgrade or archive something to continue.') {
    super('LIMIT_REACHED', 403, message);
  }
}

export class AiProviderError extends AppError {
  constructor(message = 'The AI assistant is temporarily unavailable. Please try again shortly.') {
    super('AI_PROVIDER_ERROR', 502, message);
  }
}

export class InternalError extends AppError {
  constructor(message = 'An unexpected error occurred') {
    super('INTERNAL_ERROR', 500, message);
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/**
 * Convert any thrown value into the API error envelope.
 * Unknown errors become INTERNAL_ERROR with a generic message so internals never leak.
 */
export function toErrorEnvelope(error: unknown, requestId: string): ApiErrorEnvelope {
  if (isAppError(error)) {
    return {
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
        requestId,
      },
    };
  }
  return {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
      details: null,
      requestId,
    },
  };
}
