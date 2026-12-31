import { describe, expect, it } from 'vitest';
import { buildCsp } from '../proxy';

describe('Content Security Policy', () => {
  const production = buildCsp('abc123', false);
  const development = buildCsp('abc123', true);

  it('production scripts and styles need the per-request nonce', () => {
    expect(production).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic' 'wasm-unsafe-eval'");
    expect(production).toContain("style-src 'self' 'nonce-abc123'");
    expect(production).not.toContain("'unsafe-eval'");
    expect(production).not.toMatch(/style-src [^;]*'unsafe-inline'/);
    expect(production).not.toMatch(/script-src [^;]*'unsafe-inline'/);
  });

  it('blocks framing, plugins, foreign forms and base hijacking, and upgrades http', () => {
    for (const directive of [
      "frame-ancestors 'none'",
      "object-src 'none'",
      "form-action 'self'",
      "base-uri 'self'",
      'upgrade-insecure-requests',
    ]) {
      expect(production).toContain(directive);
    }
  });

  it('only loads from this origin', () => {
    expect(production).toContain("default-src 'self'");
    expect(production).toContain("connect-src 'self'");
    expect(production).toContain("font-src 'self'");
  });

  it('development relaxes only what the dev overlay and hot reload need', () => {
    expect(development).toContain("'unsafe-eval'");
    expect(development).toContain("style-src 'self' 'unsafe-inline'");
    expect(development).not.toContain('upgrade-insecure-requests');
  });
});
