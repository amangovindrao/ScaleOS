import { expect, test } from '@playwright/test';

const stamp = Date.now();
const email = `live-${stamp}@scaleos.test`;
const password = 'LiveFlow1!x';

test('register through mark paid', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('First name').fill('Live');
  await page.getByLabel('Last name').fill('Owner');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/welcome/);
  await page.getByText('Solo freelancer').click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Business name').fill(`Live Studio ${stamp}`);
  await page.getByRole('button', { name: 'Create my workspace' }).click();
  const skip = page.getByRole('button', { name: 'Skip for now' });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  await expect(page).toHaveURL(/\/today/);

  await page.goto('/leads/new');
  await page.getByLabel('Contact name').fill('Casey Client');
  await page.getByLabel('Company (optional)').fill('Fictional Co');
  await page.getByLabel('Email (optional)').fill(`casey-${stamp}@example.test`);
  await page.getByRole('button', { name: 'Add lead' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Fictional Co' })).toBeVisible();
  await page.getByRole('link', { name: 'Create proposal' }).click();
  await page.getByLabel('Title').fill('Website build');
  await page.getByRole('textbox', { name: 'Item' }).fill('Website');
  await page.getByRole('textbox', { name: /Price/ }).fill('10000.00');
  await page.getByLabel('Deposit %').fill('50');
  await page.getByLabel('Agreement (optional)').fill('Test agreement text.');
  await page.getByRole('button', { name: 'Create proposal' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Website build' })).toBeVisible();

  await page.getByRole('button', { name: 'Send proposal' }).click();
  await page.getByRole('button', { name: 'Create link and send' }).click();
  const link = await page.getByLabel('Client link').inputValue();
  await page.getByRole('button', { name: 'Done' }).click();

  await page.goto(link);
  await expect(page.getByRole('heading', { level: 1, name: 'Website build' })).toBeVisible();
  await page.getByRole('button', { name: 'Email me a code' }).click();
  const code = (await page.getByText(/^\d{6}$/).textContent())?.trim() ?? '';
  expect(code).toMatch(/^\d{6}$/);
  await page.getByLabel('Your full name').fill('Casey Client');
  await page.getByLabel('6-digit code').fill(code);
  await page.getByLabel('I have read this document and agree to it.').check();
  await page.getByRole('button', { name: 'Sign' }).click();
  await expect(page.getByRole('heading', { name: 'Signed' })).toBeVisible();

  await page.goto('/proposals');
  await page.getByRole('link', { name: 'Website build' }).click();
  await page.getByRole('button', { name: 'Record deposit' }).click();
  await page.getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByText('Paid').first()).toBeVisible();

  await page.getByRole('button', { name: 'Start project' }).click();
  await page.getByRole('button', { name: 'Start project' }).last().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Website build' })).toBeVisible();

  await page.goto('/time/new');
  await page.getByLabel('Project').selectOption({ label: 'Website build' });
  await page.getByLabel('Hours').fill('1');
  await page.getByLabel('Minutes').fill('30');
  await page.getByRole('button', { name: 'Save time' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Time' })).toBeVisible();
  await page.getByRole('button', { name: 'Submit' }).click();
  await page.getByRole('button', { name: 'Submit' }).last().click();
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('button', { name: 'Approve' }).last().click();

  await page.goto('/projects');
  await page.getByRole('link', { name: 'Website build' }).click();
  await page.getByRole('button', { name: 'Create invoice' }).click();
  await page.getByLabel('Hourly rate for time (optional)').fill('1000.00');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/money\//);
  await page.getByRole('button', { name: 'Issue' }).click();
  await page.getByRole('button', { name: 'Issue' }).last().click();
  await page.getByRole('button', { name: 'Mark as paid' }).click();
  await page.getByRole('button', { name: 'Mark as paid' }).last().click();
  await expect(page.getByText('Paid').first()).toBeVisible();
});
