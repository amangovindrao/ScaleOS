import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, mockApi, test, type Scenario } from './fixtures';

/** axe-core rules for WCAG 2.0, 2.1 and 2.2 levels A and AA. */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function audit(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const summary = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    targets: violation.nodes.slice(0, 5).map((node) => node.target.join(' ')),
  }));
  expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
}

interface Check {
  name: string;
  scenario: Scenario;
  url: string;
  prepare?: (page: Page) => Promise<void>;
}

const CHECKS: Check[] = [
  { name: 'onboarding step 1', scenario: { mode: null }, url: '/welcome' },
  {
    name: 'onboarding step 2 (agency)',
    scenario: { mode: null },
    url: '/welcome',
    prepare: async (page) => {
      await page.getByText('Agency or team').click();
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByRole('button', { name: 'Create my workspace' }).click();
    },
  },
  { name: 'today', scenario: { mode: 'freelancer' }, url: '/today' },
  {
    name: 'today with a block open',
    scenario: { mode: 'freelancer' },
    url: '/today',
    prepare: async (page) => {
      await page.locator('[data-stage="invoiced"]').click();
    },
  },
  { name: 'today empty', scenario: { mode: 'freelancer', emptyRecords: true }, url: '/today' },
  { name: 'clients', scenario: { mode: 'freelancer' }, url: '/clients' },
  { name: 'clients empty', scenario: { mode: 'freelancer', emptyRecords: true }, url: '/clients' },
  { name: 'clients error', scenario: { mode: 'freelancer', failClients: true }, url: '/clients' },
  { name: 'client detail', scenario: { mode: 'freelancer' }, url: '/clients/northwind' },
  {
    name: 'client detail money tab',
    scenario: { mode: 'freelancer' },
    url: '/clients/lumen',
    prepare: async (page) => {
      await page.getByRole('tab', { name: 'Money' }).click();
    },
  },
  {
    name: 'client detail work tab',
    scenario: { mode: 'freelancer' },
    url: '/clients/northwind',
    prepare: async (page) => {
      await page.getByRole('tab', { name: 'Work' }).click();
    },
  },
  { name: 'add client', scenario: { mode: 'freelancer' }, url: '/clients/new' },
  { name: 'proposals', scenario: { mode: 'freelancer' }, url: '/proposals' },
  { name: 'public invalid link', scenario: { mode: null }, url: '/c' },
  { name: 'agency home', scenario: { mode: 'agency' }, url: '/dashboard' },
  { name: 'agency clients', scenario: { mode: 'agency' }, url: '/clients' },
  {
    name: 'search open',
    scenario: { mode: 'freelancer' },
    url: '/today',
    prepare: async (page) => {
      await page.keyboard.press('Control+K');
      await page.getByRole('combobox').fill('c');
    },
  },
  {
    name: 'New menu open',
    scenario: { mode: 'freelancer' },
    url: '/today',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'New' }).click();
    },
  },
  {
    name: 'workspace error',
    scenario: { mode: 'freelancer', failOrganizationLoad: true },
    url: '/today',
  },
];

test.describe('WCAG 2.2 AA (axe-core)', () => {
  for (const check of CHECKS) {
    test(check.name, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await mockApi(page, check.scenario);
      await page.goto(check.url);
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      if (check.prepare) await check.prepare(page);
      await audit(page);
    });
  }

  test('mobile menu open', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'mobile only');
    await mockApi(page, { mode: 'agency' });
    await page.goto('/dashboard');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await audit(page);
  });
});
