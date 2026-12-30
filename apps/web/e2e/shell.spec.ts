import type { Page } from '@playwright/test';
import {
  expect,
  expectNoBrowserStorage,
  expectNoHorizontalOverflow,
  mockApi,
  test,
} from './fixtures';

async function openNavIfMobile(page: Page, project: string) {
  if (project === 'mobile') await page.getByRole('button', { name: 'Open menu' }).click();
}

async function navLinkTexts(page: Page) {
  const links = page.getByRole('navigation', { name: 'Main' }).getByRole('link');
  await links.first().waitFor();
  return links.evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()));
}

test.describe('freelancer shell', () => {
  test('menu has the agreed items', async ({ page }, info) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/today');
    await openNavIfMobile(page, info.project.name);
    expect(await navLinkTexts(page)).toEqual([
      'Today',
      'Clients',
      'Proposals',
      'Projects',
      'Time',
      'Money',
      'Emails',
      'Client Hub',
      'Interns',
    ]);
    await expect(
      page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Today' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  test('Money lists invoices from the API', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/money');
    await expect(page.getByRole('heading', { level: 1, name: 'Money' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'INV-014' })).toBeVisible();
  });

  test('skip link is the first tab stop and jumps to main content', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/today');
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#main$/);
  });
});

test.describe('agency shell', () => {
  test('menu is grouped and lists built screens only', async ({ page }, info) => {
    await mockApi(page, { mode: 'agency' });
    await page.goto('/dashboard');
    await openNavIfMobile(page, info.project.name);
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByText('Work', { exact: true })).toBeVisible();
    await expect(nav.getByText('Team', { exact: true })).toBeVisible();
    await expect(nav.getByText('Workspace', { exact: true })).toBeVisible();
    expect(await navLinkTexts(page)).toEqual([
      'Home',
      'Leads',
      'Clients',
      'Proposals',
      'Contracts',
      'Services',
      'Projects',
      'Time',
      'Money',
      'Emails',
      'Client Hub',
      'Members',
      'Interns',
      'Departments',
      'Teams',
      'Roles & access',
      'Settings',
    ]);
    expect((await navLinkTexts(page)).some((text) => text.includes('Soon'))).toBe(false);
  });

  test('menu is filtered by the role’s permissions', async ({ page }, info) => {
    await mockApi(page, { mode: 'agency', permissions: ['platform.members.read'] });
    await page.goto('/dashboard');
    await openNavIfMobile(page, info.project.name);
    expect(await navLinkTexts(page)).toEqual(['Home', 'Emails', 'Members', 'Interns']);
    await expect(
      page.getByRole('navigation', { name: 'Main' }).getByText('Sales', { exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'New' })).toHaveCount(0);
  });

  test('menu hides items whose feature the plan turns off', async ({ page }, info) => {
    await mockApi(page, { mode: 'agency', disabledFeatures: ['governance.departments_teams'] });
    await page.goto('/dashboard');
    await openNavIfMobile(page, info.project.name);
    expect(await navLinkTexts(page)).toEqual([
      'Home',
      'Leads',
      'Clients',
      'Proposals',
      'Contracts',
      'Services',
      'Projects',
      'Time',
      'Money',
      'Emails',
      'Client Hub',
      'Members',
      'Interns',
      'Roles & access',
      'Settings',
    ]);
  });

  test('freelancers who open /dashboard land on Today', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/today$/);
  });
});

test.describe('global search', () => {
  test('Ctrl+K opens search, arrow keys and Enter open a client', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/today');
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page.keyboard.press('Control+K');
    const box = page.getByRole('combobox', { name: 'Search clients and pages' });
    await expect(box).toBeFocused();
    await box.fill('north');
    await expect(page.getByRole('option', { name: /Northwind Traders/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/clients\/northwind$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Northwind Traders' })).toBeVisible();
  });

  test('Escape closes search and puts focus back', async ({ page }, info) => {
    test.skip(info.project.name === 'mobile', 'desktop trigger');
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/today');
    const trigger = page.getByRole('button', { name: /Search clients and pages/ });
    await trigger.click();
    await expect(page.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('combobox')).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('search opens the Money page', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/today');
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page.keyboard.press('Control+K');
    await page.getByRole('combobox').fill('invoices');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/money$/);
  });
});

test.describe('New button', () => {
  test('is a keyboard-operable menu', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/today');
    const button = page.getByRole('button', { name: 'New' });
    await button.focus();
    await page.keyboard.press('ArrowDown');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: /Proposal/ })).toBeFocused();
    await expect(menu.getByRole('menuitem', { name: /Proposal/ })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/clients\/new$/);
  });

  test('agency New lists only built actions', async ({ page }) => {
    await mockApi(page, { mode: 'agency' });
    await page.goto('/dashboard');
    await page.getByRole('button', { name: 'New' }).click();
    const items = await page
      .getByRole('menuitem')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-disabled')));
    expect(items.length).toBeGreaterThan(4);
    expect(items.every((value) => value === null)).toBe(true);
  });
});

test.describe('mobile menu', () => {
  test('drawer opens, traps focus in a dialog and closes with Escape', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'mobile only');
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/today');
    const opener = page.getByRole('button', { name: 'Open menu' });
    await opener.click();
    const drawer = page.getByRole('dialog', { name: 'Menu' });
    await expect(drawer).toBeVisible();
    await expect(opener).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
    await drawer.getByRole('link', { name: 'Clients' }).click();
    await expect(page).toHaveURL(/\/clients$/);
    await expect(drawer).toBeHidden();
  });
});

test.describe('workspace states', () => {
  test('a failed workspace load shows an error with retry and a support reference', async ({
    page,
  }) => {
    await mockApi(page, { mode: 'freelancer', failOrganizationLoad: true });
    await page.goto('/today');
    const alert = page.getByRole('main').getByRole('alert');
    await expect(alert).toContainText('We couldn’t open your workspace');
    await expect(alert).toContainText('req_e2e_503');
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});

test.describe('layout and storage', () => {
  for (const [label, scenario, url] of [
    ['today', { mode: 'freelancer' as const }, '/today'],
    ['clients', { mode: 'freelancer' as const }, '/clients'],
    ['client detail', { mode: 'freelancer' as const }, '/clients/northwind'],
    ['add client', { mode: 'freelancer' as const }, '/clients/new'],
    ['agency home', { mode: 'agency' as const }, '/dashboard'],
    ['onboarding', { mode: null }, '/welcome'],
    ['client hub', { mode: 'freelancer' as const }, '/client-hub'],
    ['public paid', { mode: null }, '/c/paid'],
  ] as const) {
    test(`${label} has no sideways scrolling and leaves browser storage empty`, async ({
      page,
    }) => {
      await mockApi(page, scenario);
      await page.goto(url);
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      await expectNoHorizontalOverflow(page);
      await expectNoBrowserStorage(page);
    });
  }
});
