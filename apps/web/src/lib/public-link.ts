import { ApiClientError, type ApiErrorDetail } from './api';
import type { PublicLinkView } from './flow-types';

/** Calls the public client-link API. The token stays in a header and cookies are never sent. */
export async function publicLink<T>(
  token: string,
  action: '' | 'otp' | 'sign' | 'decline' | 'pay' = '',
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-client-link': token,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(`/api/v1/public/client-link${action ? `/${action}` : ''}`, {
      method: action ? 'POST' : 'GET',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Could not reach the server. Check your connection and try again.',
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

export const loadPublicLink = (token: string) => publicLink<PublicLinkView>(token);

/** Token from `/c#…`. Empty when the hash is missing. */
export function tokenFromHash(hash: string): string {
  return decodeURIComponent(hash.replace(/^#/, '')).trim();
}
