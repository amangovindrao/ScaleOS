export const DEFAULT_PAGE_LIMIT = 25;
export const MAX_PAGE_LIMIT = 100;

export const HEADERS = {
  requestId: 'x-request-id',
  organizationId: 'x-organization-id',
  idempotencyKey: 'idempotency-key',
} as const;

export const SESSION_COOKIE_NAME = 'scaleos_session';
export const THEME_STORAGE_KEY = 'scaleos-theme';
