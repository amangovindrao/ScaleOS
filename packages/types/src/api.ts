export const API_ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PRECONDITION_FAILED',
  'IDEMPOTENCY_KEY_REUSED',
  'RATE_LIMITED',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'ORGANIZATION_SUSPENDED',
  'FEATURE_NOT_ENTITLED',
  'LIMIT_REACHED',
  'REVERIFY_REQUIRED',
  'SERVICE_UNAVAILABLE',
  'AI_PROVIDER_ERROR',
  'INTERNAL_ERROR',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export interface ApiErrorDetail {
  path: string;
  message: string;
}

export interface ApiErrorBody {
  code: ApiErrorCode;
  message: string;
  details: ApiErrorDetail[] | null;
  requestId: string;
}

export interface ApiErrorEnvelope {
  error: ApiErrorBody;
}

export interface PageInfo {
  nextCursor: string | null;
  hasNextPage: boolean;
  limit: number;
}

export interface Paginated<T> {
  data: T[];
  pageInfo: PageInfo;
}

export interface Money {
  /** Decimal string, e.g. "1250.50". Never a float. */
  amount: string;
  /** ISO 4217 currency code, e.g. "INR". */
  currency: string;
}

export interface HealthResponse {
  status: 'ok';
  version: string;
  uptimeSeconds: number;
}

export type CheckStatus = 'up' | 'down' | 'configured' | 'not_configured';

export interface ReadinessCheck {
  status: CheckStatus;
  latencyMs?: number;
  message?: string;
}

export interface ReadinessResponse {
  status: 'ok' | 'unavailable';
  checks: {
    database: ReadinessCheck;
    queue: ReadinessCheck;
  };
}

export interface SystemInfoResponse {
  productName: string;
  apiVersion: 'v1';
  release: string;
  environment: string;
  defaults: {
    locale: string;
    timezone: string;
    currency: string;
  };
  capabilities: {
    queueConfigured: boolean;
  };
}
