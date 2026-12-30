import { describe, expect, it } from 'vitest';
import { getMfaConfig } from '../src/auth/mfa-config';
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  hotp,
  matchTotpStep,
  normalizeRecoveryCode,
  otpauthUrl,
  totpCode,
  totpStep,
} from '../src/auth/totp';

const RFC_KEY = Buffer.from('12345678901234567890');

describe('TOTP', () => {
  it('matches the RFC 6238 SHA-1 test vectors', () => {
    const vectors: Array<[number, string]> = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [seconds, expected] of vectors) {
      expect(hotp(RFC_KEY, totpStep(seconds * 1000), 8)).toBe(expected);
    }
    expect(totpCode(base32Encode(RFC_KEY), 59_000)).toBe('287082');
  });

  it('round-trips base32', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('mzxw6ytboi').toString()).toBe('foobar');
    expect(base32Decode(generateTotpSecret())).toHaveLength(20);
    expect(() => base32Decode('0189')).toThrow();
  });

  it('accepts one step of drift and refuses replayed steps', () => {
    const secret = base32Encode(RFC_KEY);
    const nowMs = 1_800_000_000_000;
    const step = totpStep(nowMs);
    const at = (offset: number) => hotp(RFC_KEY, step + offset);
    expect(matchTotpStep(secret, at(0), { nowMs })).toBe(step);
    expect(matchTotpStep(secret, at(-1), { nowMs })).toBe(step - 1);
    expect(matchTotpStep(secret, at(1), { nowMs })).toBe(step + 1);
    expect(matchTotpStep(secret, at(3), { nowMs })).toBeNull();
    expect(matchTotpStep(secret, at(0), { nowMs, lastUsedStep: step })).toBeNull();
    expect(matchTotpStep(secret, at(-1), { nowMs, lastUsedStep: step })).toBeNull();
    expect(matchTotpStep(secret, at(1), { nowMs, lastUsedStep: step })).toBe(step + 1);
    expect(matchTotpStep(secret, 'abcdef', { nowMs })).toBeNull();
  });

  it('builds an otpauth URL', () => {
    const url = otpauthUrl('ABC', 'a@b.test', 'ScaleOs');
    expect(url.startsWith('otpauth://totp/ScaleOs:a%40b.test?secret=ABC')).toBe(true);
  });

  it('generates distinct recovery codes', () => {
    const codes = generateRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[a-z2-7]{4}(-[a-z2-7]{4}){3}$/);
    expect(normalizeRecoveryCode(' ABCD-efgh ')).toBe('abcdefgh');
  });

  it('derives WebAuthn settings from APP_WEB_URL', () => {
    const derived = getMfaConfig({ APP_WEB_URL: 'https://app.example.test/' });
    expect(derived.rpId).toBe('app.example.test');
    expect(derived.origin).toBe('https://app.example.test');
    expect(
      getMfaConfig({ APP_WEB_URL: 'https://app.example.test', WEBAUTHN_RP_ID: 'example.test' })
        .rpId,
    ).toBe('example.test');
  });
});
