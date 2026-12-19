import { isAppError } from './errors';

/** Error codes that will never succeed on retry without a change. */
const PERMANENT_ERROR_CODES = new Set([
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PRECONDITION_FAILED',
  'IDEMPOTENCY_KEY_REUSED',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'ORGANIZATION_SUSPENDED',
  'FEATURE_NOT_ENTITLED',
]);

/**
 * Classify an error thrown by a background job handler.
 * Returns false for permanent (business) failures that should go straight to dead-letter,
 * true for transient failures (network, dependency outages, unknown errors) worth retrying.
 */
export function isRetryableError(error: unknown): boolean {
  if (isAppError(error)) {
    return !PERMANENT_ERROR_CODES.has(error.code);
  }
  return true;
}
