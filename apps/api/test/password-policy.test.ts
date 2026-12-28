import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword, generateToken, hashToken, safeEqualText } from '../src/auth/crypto';
import { DEFAULT_PASSWORD_POLICY, resolvePasswordPolicy, validatePasswordStrength } from '../src/auth/password-policy';

describe('password hashing', () => {
  it('produces a verifiable scrypt hash with a unique salt', async () => {
    const first = await hashPassword('Str0ng-Password!');
    const second = await hashPassword('Str0ng-Password!');
    expect(first).not.toBe(second);
    expect(first.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('Str0ng-Password!', first)).toBe(true);
    expect(await verifyPassword('Wrong-Password1', first)).toBe(false);
  });

  it('rejects malformed stored hashes', async () => {
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('anything', 'scrypt$1$2$3$4$5$6')).toBe(false);
  });
});

describe('tokens', () => {
  it('hashes tokens deterministically and compares safely', () => {
    const token = generateToken();
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toBe(token);
    expect(safeEqualText(hashToken(token), hashToken(token))).toBe(true);
    expect(safeEqualText('a', 'b')).toBe(false);
  });
});

describe('password policy', () => {
  it('uses secure defaults when no settings exist', () => {
    const policy = resolvePasswordPolicy(null);
    expect(policy).toEqual(DEFAULT_PASSWORD_POLICY);
  });

  it('validates strength against the resolved policy', () => {
    expect(validatePasswordStrength('weak', DEFAULT_PASSWORD_POLICY).length).toBeGreaterThan(0);
    expect(validatePasswordStrength('Str0ngPassword', DEFAULT_PASSWORD_POLICY)).toEqual([]);
  });

  it('honours organization-level policy overrides', () => {
    const policy = resolvePasswordPolicy({ passwordPolicy: { minLength: 16, requireSymbol: true } });
    expect(policy.minLength).toBe(16);
    expect(policy.requireSymbol).toBe(true);
    const violations = validatePasswordStrength('Str0ngPassword123', policy);
    expect(violations.length).toBeGreaterThan(0);
  });
});
