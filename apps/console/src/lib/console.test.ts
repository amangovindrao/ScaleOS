import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCsp } from '../proxy';
import { api, setCsrfToken, setSessionHandlers } from './api';
import { parseLimit } from './format';
import { enrollmentTokenFromHash, fromBase64Url, toBase64Url } from './webauthn';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const reverifyRequired = () => reply(403, { error: { code: 'REVERIFY_REQUIRED', message: 'x' } });

afterEach(() => {
  vi.unstubAllGlobals();
  setSessionHandlers(null);
  setCsrfToken(null);
});

describe('console client', () => {
  it('asks for re-verification and retries once with the CSRF token', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reverifyRequired())
      .mockResolvedValueOnce(reply(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const reverify = vi.fn(() => Promise.resolve(true));
    setSessionHandlers({ reverify, expired: () => undefined });
    setCsrfToken('csrf');
    await expect(api('/x', { method: 'POST' })).resolves.toEqual({ ok: true });
    expect(reverify).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({ 'x-csrf-token': 'csrf' });
  });

  it('does not retry when re-verification is cancelled', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(reverifyRequired());
    vi.stubGlobal('fetch', fetchMock);
    setSessionHandlers({ reverify: () => Promise.resolve(false), expired: () => undefined });
    await expect(api('/x', { method: 'POST' })).rejects.toMatchObject({
      code: 'REVERIFY_CANCELLED',
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('reports an expired session only for signed-in calls', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(reply(401, { error: { code: 'UNAUTHENTICATED' } })),
    );
    const expired = vi.fn();
    setSessionHandlers({ reverify: () => Promise.resolve(false), expired });
    await expect(api('/x', { anonymous: true })).rejects.toThrow();
    expect(expired).not.toHaveBeenCalled();
    await expect(api('/x')).rejects.toThrow();
    expect(expired).toHaveBeenCalledOnce();
  });
});

describe('helpers', () => {
  it('round-trips base64url', () => {
    const bytes = new Uint8Array([251, 255, 254, 0, 1]);
    const encoded = toBase64Url(bytes.buffer);
    expect(encoded).toBe(Buffer.from(bytes).toString('base64url'));
    expect(new Uint8Array(fromBase64Url(encoded))).toEqual(bytes);
  });

  it('reads only well-formed enrollment tokens', () => {
    const token = 'a'.repeat(43);
    expect(enrollmentTokenFromHash(`#token=${token}`)).toBe(token);
    expect(enrollmentTokenFromHash('#token=short')).toBeNull();
  });

  it('parses limits', () => {
    expect(parseLimit('')).toBeNull();
    expect(parseLimit('12')).toBe(12);
    expect(parseLimit('-1')).toBeUndefined();
    expect(parseLimit('1.5')).toBeUndefined();
  });

  it('serves a strict production CSP', () => {
    const csp = buildCsp('n0nce', false);
    expect(csp).toContain("script-src 'self' 'nonce-n0nce' 'strict-dynamic'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe');
  });
});
