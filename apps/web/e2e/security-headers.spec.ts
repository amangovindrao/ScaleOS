import { expect, mockApi, test, type Scenario } from './fixtures';

const PAGES: Array<[string, Scenario]> = [
  ['/login', { mode: null }],
  ['/welcome', { mode: null }],
  ['/today', { mode: 'freelancer' }],
  ['/clients', { mode: 'freelancer' }],
  ['/clients/northwind', { mode: 'freelancer' }],
  ['/dashboard', { mode: 'agency' }],
  ['/c', { mode: null }],
];

test.describe('security headers', () => {
  for (const [path, scenario] of PAGES) {
    test(`${path} has a nonce CSP and no CSP violations`, async ({ page }) => {
      const violations: string[] = [];
      page.on('console', (message) => {
        if (/Content Security Policy|Refused to (execute|load|apply)/i.test(message.text()))
          violations.push(message.text());
      });
      await mockApi(page, scenario);
      const response = await page.goto(path);
      const headers = response!.headers();
      const csp = headers['content-security-policy'] ?? '';
      expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['x-frame-options']).toBe('DENY');
      expect(headers['referrer-policy']).toBe(
        path === '/c' || path.startsWith('/c/') ? 'no-referrer' : 'strict-origin-when-cross-origin',
      );
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      expect(violations).toEqual([]);
    });
  }

  test('each request gets a different nonce', async ({ page }) => {
    await mockApi(page, { mode: null });
    const first = (await page.goto('/login'))!.headers()['content-security-policy'];
    const second = (await page.goto('/login'))!.headers()['content-security-policy'];
    expect(first).not.toBe(second);
  });
});
