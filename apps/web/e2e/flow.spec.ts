import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, expectNoHorizontalOverflow, mockApi, test } from './fixtures';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function audit(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
}

test.describe('lead to payment screens', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
  });

  for (const [name, url, heading] of [
    ['leads', '/leads', 'Leads'],
    ['lead detail', '/leads/lead-1', 'Fictional Co'],
    ['services', '/services', 'Services'],
    ['proposals', '/proposals', 'Proposals'],
    ['proposal detail', '/proposals/p-wait-1', 'Website refresh'],
    ['contracts', '/contracts', 'Contracts'],
    ['contract detail', '/contracts/k-1', 'Website agreement'],
    ['projects', '/projects', 'Projects'],
    ['project detail', '/projects/proj-1', 'Northwind website'],
    ['time', '/time', 'Time'],
    ['money', '/money', 'Money'],
    ['invoice detail', '/money/inv-014', 'INV-014'],
    ['billing settings', '/money/settings', 'Billing settings'],
    ['tax rules', '/money/tax-rules', 'Tax rules'],
    ['reminders', '/money/reminders', 'Reminders'],
    ['client hub', '/client-hub', 'Client Hub'],
  ] as const) {
    test(`${name} loads without sideways scroll and passes axe`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(url);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await audit(page);
    });
  }

  test('sending a proposal shows the one-time link', async ({ page }) => {
    await page.goto('/proposals/p-wait-1');
    await page.getByRole('button', { name: 'Send again' }).click();
    await page.getByRole('button', { name: 'Create link and send' }).click();
    await expect(page.getByRole('dialog', { name: 'Your link is ready' })).toBeVisible();
    await expect(page.getByLabel('Client link')).toHaveValue(/\/c#/);
    await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
  });
});

test.describe('public client page', () => {
  test('invalid hash shows a friendly state', async ({ page }) => {
    await mockApi(page, { mode: null });
    await page.goto('/c');
    await expect(
      page.getByRole('heading', { level: 1, name: 'This link isn’t valid' }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await audit(page);
  });

  test('opens a proposal from the hash and can request a code', async ({ page }) => {
    await mockApi(page, { mode: null });
    await page.goto('/c#good-token');
    await expect(page.getByRole('heading', { level: 1, name: 'Website refresh' })).toBeVisible();
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await expect(page.getByText('123456')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await audit(page);
  });

  test('paid return page is neutral', async ({ page }) => {
    await page.goto('/c/paid');
    await expect(page.getByRole('heading', { name: 'Thanks' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
