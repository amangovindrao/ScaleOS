import type { Response } from 'express';
import { getAuthConfig } from './auth-config';
import type { SessionResult } from './auth.service';
import { csrfTokenFor, hashToken } from './crypto';

export function setSessionCookie(response: Response, token: string, expiresAt: string): void {
  if (!token) {
    return;
  }
  const config = getAuthConfig();
  response.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    domain: config.cookieDomain,
    path: '/',
    expires: new Date(expiresAt),
  });
}

/** Sets the session cookie and returns the same body as POST /auth/login. */
export function respondWithSession(response: Response, result: SessionResult) {
  setSessionCookie(response, result.sessionToken, result.sessionExpiresAt);
  return {
    user: result.user,
    activeOrganizationId: result.activeOrganizationId,
    csrfToken: result.sessionToken ? csrfTokenFor(hashToken(result.sessionToken)) : null,
  };
}
