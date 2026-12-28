import { expect, mockApi, test } from './fixtures';

test.describe('agency Home', () => {
  test('shows real workspace data with one main action', async ({ page }) => {
    await mockApi(page, { mode: 'agency' });
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Asha');
    await expect(
      page.getByText('Northstar Agency is 4 of 6 steps from fully set up.'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Invite a teammate' })).toHaveAttribute(
      'href',
      '/members?tab=invitations',
    );

    const glance = page.getByRole('region', { name: 'Team at a glance' });
    await expect(glance.getByRole('link')).toHaveCount(4);
    await expect(glance).toContainText('Members');
    await expect(glance).toContainText('Invites waiting');

    await expect(page.getByRole('progressbar', { name: 'Setup progress' })).toHaveAttribute(
      'aria-valuenow',
      '4',
    );
    await expect(page.getByText('Member invited')).toBeVisible();
    await expect(page.getByText('1 hour ago')).toBeVisible();
    await expect(page.getByText('Trial', { exact: true })).toBeVisible();
  });

  test('setup steps link to where the work is done', async ({ page }) => {
    await mockApi(page, { mode: 'agency' });
    await page.goto('/dashboard');
    await page.getByRole('link', { name: 'Start: Add your logo and brand colors' }).click();
    await expect(page).toHaveURL(/\/settings\?tab=branding$/);
  });

  test('roles without access see fewer links and no invite button', async ({ page }) => {
    await mockApi(page, { mode: 'agency', permissions: ['platform.members.read'] });
    await page.goto('/dashboard');
    await page.getByRole('heading', { level: 1 }).waitFor();
    await expect(page.getByRole('link', { name: 'Invite a teammate' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^Start/ })).toHaveCount(0);
    await expect(
      page.getByRole('region', { name: 'Team at a glance' }).getByRole('link'),
    ).toHaveCount(2);
  });

  test('a failed load explains itself and can be retried', async ({ page }) => {
    await mockApi(page, { mode: 'agency', failDashboard: true });
    await page.goto('/dashboard');
    const alert = page.getByRole('main').getByRole('alert');
    await expect(alert).toContainText('We couldn’t load your home screen');
    await expect(alert).toContainText('req_e2e_500');
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
