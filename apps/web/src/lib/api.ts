export interface ApiErrorDetail {
  path?: string;
  message: string;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: ApiErrorDetail[] | null;
  readonly requestId: string | null;

  constructor(
    status: number,
    code: string,
    message: string,
    details: ApiErrorDetail[] | null,
    requestId: string | null,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  fieldErrors(): Record<string, string> {
    const map: Record<string, string> = {};
    for (const detail of this.details ?? []) {
      if (detail.path) map[detail.path] = detail.message;
    }
    return map;
  }
}

const SESSION_INVALID_STATUSES: ReadonlySet<number> = new Set([401, 403]);

export function isSessionInvalidError(error: unknown): boolean {
  return error instanceof ApiClientError && SESSION_INVALID_STATUSES.has(error.status);
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

/**
 * CSRF token for the current session, held in memory only (never in browser storage).
 * SessionProvider sets it from /auth/me; the API requires it on every state-changing request.
 */
let csrfToken: string | null = null;

/** Header for requests that cannot use `api()`, such as audio downloads. */
export function csrfHeader(): Record<string, string> {
  return csrfToken ? { 'x-csrf-token': csrfToken } : {};
}

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export async function api<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET' && csrfToken) headers['x-csrf-token'] = csrfToken;
  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers,
      body,
      credentials: 'include',
      cache: 'no-store',
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Could not reach the ScaleOs API. Check that the server is running.',
      null,
      null,
    );
  }
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const envelope = (
      payload as {
        error?: {
          code?: string;
          message?: string;
          details?: ApiErrorDetail[] | null;
          requestId?: string | null;
        };
      } | null
    )?.error;
    throw new ApiClientError(
      response.status,
      envelope?.code ?? 'REQUEST_FAILED',
      envelope?.message ?? 'The request could not be completed.',
      envelope?.details ?? null,
      envelope?.requestId ?? response.headers.get('x-request-id'),
    );
  }
  return payload as T;
}

export function describeError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.details && error.details.length > 0) {
      return error.details.map((detail) => detail.message).join(' ');
    }
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}

export function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}
