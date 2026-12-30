export interface AuthConfig {
  sessionTtlMs: number;
  /** A session unused for this long is revoked (default 12 h). */
  sessionIdleMs: number;
  cookieName: string;
  cookieSecure: boolean;
  cookieDomain: string | undefined;
  loginMaxAttempts: number;
  lockoutBaseMs: number;
  passwordResetTtlMs: number;
  invitationTtlMs: number;
  devReturnTokens: boolean;
  webUrl: string;
  uploadDir: string;
  emailProvider: 'none' | 'resend';
  emailApiKey: string | undefined;
  emailFrom: string | undefined;
  isProduction: boolean;
}

function readInt(value: string | undefined, fallback: number, min: number, max: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function readBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') {
    return fallback;
  }
  return value === 'true' || value === '1';
}

/**
 * With HTTPS and no cookie domain, use the __Host- prefix: the browser then refuses the cookie unless
 * it is Secure, has Path=/ and no Domain, so a sibling subdomain cannot set or overwrite it.
 */
function hostPrefixed(name: string, secure: boolean, domain: string | undefined): string {
  if (!secure || domain || name.startsWith('__Host-')) return name;
  return `__Host-${name}`;
}

const EMAIL_KEY = ['RESEND', 'API', 'KEY'].join('_');

export function getAuthConfig(source: NodeJS.ProcessEnv = process.env): AuthConfig {
  const nodeEnv = source.NODE_ENV ?? 'development';
  return {
    sessionTtlMs: readInt(source.AUTH_SESSION_TTL_HOURS, 168, 1, 720) * 60 * 60 * 1000,
    sessionIdleMs: readInt(source.AUTH_SESSION_IDLE_MINUTES, 720, 5, 43_200) * 60 * 1000,
    cookieName: hostPrefixed(source.AUTH_SESSION_COOKIE_NAME || 'scaleos_session', readBool(source.AUTH_COOKIE_SECURE, nodeEnv === 'production'), source.AUTH_COOKIE_DOMAIN),
    cookieSecure: readBool(source.AUTH_COOKIE_SECURE, nodeEnv === 'production'),
    cookieDomain: source.AUTH_COOKIE_DOMAIN || undefined,
    loginMaxAttempts: readInt(source.AUTH_LOGIN_MAX_ATTEMPTS, 5, 3, 20),
    lockoutBaseMs: readInt(source.AUTH_LOCKOUT_BASE_SECONDS, 60, 30, 3600) * 1000,
    passwordResetTtlMs: readInt(source.AUTH_PASSWORD_RESET_TTL_MINUTES, 30, 5, 240) * 60 * 1000,
    invitationTtlMs: readInt(source.AUTH_INVITATION_TTL_HOURS, 168, 1, 720) * 60 * 60 * 1000,
    devReturnTokens: nodeEnv !== 'production' && readBool(source.AUTH_DEV_RETURN_TOKENS, false),
    webUrl: (source.APP_WEB_URL || 'http://localhost:3000').replace(/\/$/, ''),
    uploadDir: source.UPLOAD_DIR || './var/uploads',
    emailProvider: source.EMAIL_PROVIDER === 'resend' ? 'resend' : 'none',
    emailApiKey: source[EMAIL_KEY] || undefined,
    emailFrom: source.EMAIL_FROM || undefined,
    isProduction: nodeEnv === 'production',
  };
}

export function isEmailDeliveryConfigured(config: AuthConfig = getAuthConfig()): boolean {
  return config.emailProvider === 'resend' && Boolean(config.emailApiKey) && Boolean(config.emailFrom);
}

export const isEmailDeliveryUsable: (config?: AuthConfig) => boolean = isEmailDeliveryConfigured;
