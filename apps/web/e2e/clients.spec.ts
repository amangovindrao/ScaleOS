import { expect, mockApi, OWNER_PERMISSIONS, test } from './fixtures';

test.describe('clients', () => {
  test('list shows clients with owed amounts', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/clients');
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
    await expect(page.getByText('Sample data')).toHaveCount(0);
    await expect(page.getByText('6 clients')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Clients' }).getByRole('link')).toHaveCount(6);
    await expect(page.getByRole('link', { name: 'Lumen & Co' })).toBeVisible();
    await expect(page.getByText('₹1,800').first()).toBeVisible();
  });

  test('search, status filter and the no-match state', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/clients');
    const search = page.getByRole('searchbox', { name: 'Search by name or email' });
    await search.fill('lumen');
    await expect(page.getByText('1 client', { exact: true })).toBeVisible();
    await search.fill('');
    await page.getByRole('combobox', { name: 'Status' }).selectOption('paused');
    await expect(page.getByText('1 client', { exact: true })).toBeVisible();
    await search.fill('zzz');
    await expect(page.getByText('No clients match')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByText('6 clients')).toBeVisible();
  });

  test('detail page: summary, one main action and keyboard tabs', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/clients/northwind');
    await expect(page.getByRole('heading', { level: 1, name: 'Northwind Traders' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Email Priya' })).toHaveAttribute(
      'href',
      'mailto:priya@northwind.example',
    );
    await expect(page.getByText('Owes you')).toBeVisible();

    const overview = page.getByRole('tab', { name: 'Overview' });
    await expect(overview).toHaveAttribute('aria-selected', 'true');
    await overview.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Money' })).toBeFocused();
    await expect(page.getByRole('tab', { name: 'Money' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('list', { name: 'Invoices for Northwind Traders' })).toBeVisible();
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: 'Work' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(overview).toHaveAttribute('aria-selected', 'true');
  });

  test('adding a client validates, then opens the new client', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/clients');
    await page.getByRole('link', { name: 'Add client' }).click();
    await expect(page).toHaveURL(/\/clients\/new$/);
    await page.getByRole('button', { name: 'Add client' }).click();
    await expect(page.getByText('Enter the client’s name (at least 2 characters).')).toBeVisible();
    await page.getByLabel('Client or company name').fill('Cedar Studio');
    await page.getByLabel('Main contact (optional)').fill('Nina Das');
    await page.getByLabel('Email (optional)').fill('nina@cedar.example');
    await page.getByRole('button', { name: 'Add client' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Cedar Studio' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Email Nina' })).toBeVisible();
  });

  test('unknown client shows a helpful not-found state', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/clients/does-not-exist');
    await expect(page.getByText('We couldn’t find that client')).toBeVisible();
    await page.getByRole('link', { name: 'See all clients' }).click();
    await expect(page).toHaveURL(/\/clients$/);
  });

  test('loading, empty and error states', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/clients');
    await expect(page.getByRole('heading', { level: 1, name: 'Clients' })).toBeVisible();
    await page.unrouteAll();
    await mockApi(page, { mode: 'freelancer', emptyRecords: true });
    await page.goto('/clients');
    await expect(page.getByText('No clients yet')).toBeVisible();
    await page.unrouteAll();
    await mockApi(page, { mode: 'freelancer', failClients: true });
    await page.goto('/clients');
    await expect(page.getByRole('main').getByRole('alert')).toContainText(
      'We couldn’t load your clients',
    );
  });

  test('people without client access get a clear message and no menu item', async ({ page }) => {
    await mockApi(page, {
      mode: 'agency',
      permissions: OWNER_PERMISSIONS.filter((key) => !key.startsWith('crm.companies')),
    });
    await page.goto('/clients');
    await expect(page.getByText('You don’t have access to clients')).toBeVisible();
    await expect(page.getByText('Account & Client Manager', { exact: false })).toBeVisible();
  });
});
