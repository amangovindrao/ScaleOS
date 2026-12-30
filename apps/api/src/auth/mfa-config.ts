import { getAuthConfig } from './auth-config';

export interface MfaConfig {
  /** Lifetime of the token issued between the password and the second factor. */
  challengeTtlMs: number;
  /** Wrong codes allowed on one challenge. */
  challengeMaxAttempts: number;
  /** Wrong codes allowed per user across all challenges before a lockout. */
  userMaxAttempts: number;
  lockoutMs: number;
  enrollmentTtlMs: number;
  issuer: string;
  rpId: string;
  rpName: string;
  origin: string;
  webauthnChallengeTtlMs: number;
}

function readInt(value: string | undefined, fallback: number, min: number, max: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function getMfaConfig(source: NodeJS.ProcessEnv = process.env): MfaConfig {
  const web = new URL(getAuthConfig(source).webUrl);
  const product = source.PLATFORM_PRODUCT_NAME?.trim() || 'ScaleOs';
  return {
    challengeTtlMs: readInt(source.MFA_CHALLENGE_TTL_SECONDS, 300, 60, 900) * 1000,
    challengeMaxAttempts: readInt(source.MFA_CHALLENGE_MAX_ATTEMPTS, 5, 3, 10),
    userMaxAttempts: readInt(source.MFA_USER_MAX_ATTEMPTS, 10, 5, 20),
    lockoutMs: readInt(source.MFA_LOCKOUT_MINUTES, 15, 1, 240) * 60_000,
    enrollmentTtlMs: 15 * 60_000,
    issuer: source.MFA_ISSUER?.trim() || product,
    rpId: source.WEBAUTHN_RP_ID?.trim() || web.hostname,
    rpName: product,
    origin: web.origin,
    webauthnChallengeTtlMs: 5 * 60_000,
  };
}
