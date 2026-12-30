import { describe, expect, it } from 'vitest';
import {
  creationOptions,
  fromBase64Url,
  passkeysSupported,
  requestOptions,
  toBase64Url,
} from './webauthn';

describe('webauthn helper', () => {
  it('round-trips base64url without padding', () => {
    const bytes = new Uint8Array([251, 255, 254, 0, 1]);
    const encoded = toBase64Url(bytes.buffer);
    expect(encoded).toBe(Buffer.from(bytes).toString('base64url'));
    expect(new Uint8Array(fromBase64Url(encoded))).toEqual(bytes);
  });

  it('decodes binary fields in options', () => {
    const created = creationOptions({
      rp: { id: 'localhost', name: 'Test' },
      user: { id: 'AQI', name: 'a@b.test', displayName: 'A' },
      challenge: 'AwQ',
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      excludeCredentials: [{ id: 'BQY', type: 'public-key' }],
    });
    expect(toBase64Url(created.user.id as ArrayBuffer)).toBe('AQI');
    expect(toBase64Url(created.excludeCredentials![0]!.id as ArrayBuffer)).toBe('BQY');
    const requested = requestOptions({ challenge: 'AwQ' });
    expect(requested.userVerification).toBe('required');
    expect(requested.allowCredentials).toEqual([]);
  });

  it('reports no support outside a browser', () => {
    expect(passkeysSupported()).toBe(false);
  });
});
