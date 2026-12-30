import { expect, expectNoBrowserStorage, mockApi, test } from './fixtures';

test.describe('onboarding', () => {
  test('users without a workspace are sent to onboarding', async ({ page }) => {
    await mockApi(page, { mode: null });
    await page.goto('/today');
    await expect(page).toHaveURL(/\/welcome$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Hi Asha. How will you use ScaleOs?',
    );
  });

  test('solo freelancer can finish with the keyboard in two steps', async ({ page }) => {
    const log = await mockApi(page, { mode: null });
    const started = Date.now();
    await page.goto('/welcome');
    await expect(page.getByText('Step 1 of 2')).toBeVisible();

    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Choose one' })).toHaveText(
      'Choose one to continue.',
    );

    await page.getByRole('radio', { name: /Solo freelancer/ }).focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('radio', { name: /Solo freelancer/ })).toBeChecked();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: /Agency or team/ })).toBeChecked();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('radio', { name: /Solo freelancer/ })).toBeChecked();

    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Name your business' })).toBeFocused();
    await expect(page.getByText('Step 2 of 2')).toBeVisible();
    await expect(page.getByLabel('Invite a teammate (optional)')).toHaveCount(0);

    await page.getByRole('button', { name: 'Create my workspace' }).click();
    await expect(page.getByText('Enter a name with at least 2 characters.')).toBeVisible();

    await page.getByLabel('Business name').fill('Asha Kapoor Design');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/today$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Asha');

    const created = log.requests.find(
      (request) => request.method === 'POST' && request.path === '/organizations',
    );
    expect(created?.body).toEqual({
      name: 'Asha Kapoor Design',
      workspaceType: 'freelancer',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    });
    expect(Date.now() - started).toBeLessThan(120_000);
    await expectNoBrowserStorage(page);
  });

  test('agency can invite one teammate and lands on Home', async ({ page }) => {
    const log = await mockApi(page, { mode: null });
    await page.goto('/welcome');
    await page.getByText('Agency or team').click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Agency name').fill('Northstar Agency');
    await page.getByLabel('Invite a teammate (optional)').fill('sam@northstar.example');
    await page.getByRole('button', { name: 'Create my workspace' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    const created = log.requests.find(
      (request) => request.method === 'POST' && request.path === '/organizations',
    );
    expect((created?.body as { workspaceType: string }).workspaceType).toBe('agency');
    const invite = log.requests.find(
      (request) => request.path === '/organizations/current/invitations',
    );
    expect(invite?.body).toEqual({ email: 'sam@northstar.example', roleId: 'r-employee' });
  });

  test('a failed invite keeps the workspace and offers retry or skip', async ({ page }) => {
    await mockApi(page, { mode: null, failInvite: true });
    await page.goto('/welcome');
    await page.getByText('Agency or team').click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Agency name').fill('Northstar Agency');
    await page.getByLabel('Invite a teammate (optional)').fill('sam@northstar.example');
    await page.getByRole('button', { name: 'Create my workspace' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your workspace is ready' }),
    ).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'Invitation not sent' })).toContainText(
      'This person is already a member.',
    );
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test('a bad invite email is caught before anything is created', async ({ page }) => {
    const log = await mockApi(page, { mode: null });
    await page.goto('/welcome');
    await page.getByText('Agency or team').click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Agency name').fill('Northstar Agency');
    await page.getByLabel('Invite a teammate (optional)').fill('sam@northstar');
    await page.getByRole('button', { name: 'Create my workspace' }).click();
    await expect(page.getByText('Enter a full email address, like sam@studio.com.')).toBeVisible();
    expect(
      log.requests.some(
        (request) => request.method === 'POST' && request.path === '/organizations',
      ),
    ).toBe(false);
  });
});
