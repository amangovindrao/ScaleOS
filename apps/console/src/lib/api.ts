export interface ApiErrorDetail {
  path?: string;
  message: string;
}

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: ApiErrorDetail[] | null = null,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Sign-in, enrollment and recovery: a 401 there does not mean the session ended. */
  anonymous?: boolean;
}

interface SessionHandlers {
  /** Resolves true once the owner confirmed with a security key. */
  reverify: () => Promise<boolean>;
  expired: () => void;
}

/** Held in memory only. A reload fetches it again from /auth/session. */
let csrfToken: string | null = null;
let handlers: SessionHandlers | null = null;
let pendingReverify: Promise<boolean> | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function setSessionHandlers(next: SessionHandlers | null): void {
  handlers = next;
}

async function send<T>(path: string, options: ApiRequestOptions): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET' && csrfToken && !options.anonymous) headers['x-csrf-token'] = csrfToken;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(`/api/v1/console${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Could not reach the Owner Console API.');
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const error = (
      payload as {
        error?: { code?: string; message?: string; details?: ApiErrorDetail[] | null };
      } | null
    )?.error;
    throw new ApiClientError(
      response.status,
      error?.code ?? 'REQUEST_FAILED',
      error?.message ?? 'The Owner Console API did not respond. Check that it is running.',
      error?.details ?? null,
    );
  }
  return payload as T;
}

function expired(error: unknown, options: ApiRequestOptions): void {
  if (!options.anonymous && error instanceof ApiClientError && error.status === 401) {
    csrfToken = null;
    handlers?.expired();
  }
}

/** On REVERIFY_REQUIRED, asks for a security key once and then repeats the request. */
export async function api<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  try {
    return await send<T>(path, options);
  } catch (error) {
    expired(error, options);
    if (!(error instanceof ApiClientError) || error.code !== 'REVERIFY_REQUIRED' || !handlers) {
      throw error;
    }
    pendingReverify ??= handlers.reverify().finally(() => {
      pendingReverify = null;
    });
    if (!(await pendingReverify)) {
      throw new ApiClientError(403, 'REVERIFY_CANCELLED', 'Cancelled. Nothing was changed.');
    }
  }
  try {
    return await send<T>(path, options);
  } catch (error) {
    expired(error, options);
    throw error;
  }
}

export function describeError(error: unknown): string {
  if (error instanceof ApiClientError && error.details?.length) {
    return error.details
      .map((detail) => (detail.path ? `${detail.path}: ${detail.message}` : detail.message))
      .join(' ');
  }
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

export function buildQuery(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}
