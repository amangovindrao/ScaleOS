import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { mockApi, test, type Scenario } from './fixtures';

/**
 * Captures review screenshots at 1280px (desktop project) and 360px (mobile project) into
 * docs/screenshots/panel-ui. Run with: pnpm --filter @scaleos/web e2e:screenshots
 */
const OUT_DIR = path.resolve(__dirname, '../../../docs/screenshots/panel-ui');
mkdirSync(OUT_DIR, { recursive: true });

interface Shot {
  name: string;
  scenario: Scenario;
  url: string;
  prepare?: (page: Page) => Promise<void>;
  fullPage?: boolean;
  mobileOnly?: boolean;
}

const freelancer: Scenario = { mode: 'freelancer' };
const agency: Scenario = { mode: 'agency' };

const SHOTS: Shot[] = [
  {
    name: '01-onboarding-choice',
    scenario: { mode: null },
    url: '/welcome',
    prepare: async (page) => {
      await page.getByText('Solo freelancer').click();
    },
  },
  {
    name: '02-onboarding-details-agency',
    scenario: { mode: null },
    url: '/welcome',
    prepare: async (page) => {
      await page.getByText('Agency or team').click();
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByLabel('Agency name').fill('Northstar Agency');
    },
  },
  { name: '03-today', scenario: freelancer, url: '/today', fullPage: true },
  {
    name: '04-today-invoiced-open',
    scenario: freelancer,
    url: '/today',
    fullPage: true,
    prepare: async (page) => {
      await page.locator('[data-stage="invoiced"]').click();
    },
  },
  {
    name: '05-today-empty',
    scenario: { mode: 'freelancer', emptyRecords: true },
    url: '/today',
    fullPage: true,
  },
  { name: '06-clients', scenario: freelancer, url: '/clients', fullPage: true },
  { name: '07-client-detail', scenario: freelancer, url: '/clients/northwind', fullPage: true },
  {
    name: '08-client-detail-money-tab',
    scenario: freelancer,
    url: '/clients/lumen',
    fullPage: true,
    prepare: async (page) => {
      await page.getByRole('tab', { name: 'Money' }).click();
    },
  },
  { name: '09-add-client', scenario: freelancer, url: '/clients/new' },
  {
    name: '10-search',
    scenario: freelancer,
    url: '/today',
    prepare: async (page) => {
      await page.keyboard.press('Control+K');
      await page.getByRole('combobox', { name: 'Search clients and pages' }).fill('no');
    },
  },
  {
    name: '11-new-menu',
    scenario: freelancer,
    url: '/today',
    prepare: async (page) => {
      await page.getByRole('button', { name: 'New' }).click();
    },
  },
  { name: '12-money', scenario: freelancer, url: '/money' },
  { name: '13-agency-home', scenario: agency, url: '/dashboard', fullPage: true },
  { name: '14-agency-clients', scenario: agency, url: '/clients' },
  { name: '15-clients-loading', scenario: freelancer, url: '/clients' },
  {
    name: '16-clients-error',
    scenario: { mode: 'freelancer', failClients: true },
    url: '/clients',
  },
  {
    name: '17-clients-empty',
    scenario: { mode: 'freelancer', emptyRecords: true },
    url: '/clients',
  },
  {
    name: '18-workspace-error',
    scenario: { mode: 'freelancer', failOrganizationLoad: true },
    url: '/today',
  },
  {
    name: '19-mobile-menu',
    scenario: freelancer,
    url: '/today',
    mobileOnly: true,
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Open menu' }).click();
    },
  },
  {
    name: '20-agency-mobile-menu',
    scenario: agency,
    url: '/dashboard',
    mobileOnly: true,
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Open menu' }).click();
    },
  },
];

for (const shot of SHOTS) {
  test(`screenshot ${shot.name}`, async ({ page }, testInfo) => {
    test.skip(Boolean(shot.mobileOnly) && testInfo.project.name !== 'mobile', 'mobile only');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockApi(page, shot.scenario);
    await page.goto(shot.url);
    await page.locator('main, h1').first().waitFor();
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    if (shot.prepare) await shot.prepare(page);
    await page.waitForTimeout(250);
    await page.screenshot({
      path: path.join(OUT_DIR, `${shot.name}-${testInfo.project.name}.png`),
      fullPage: shot.fullPage ?? false,
    });
  });
}
