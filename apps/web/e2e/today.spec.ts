import { expect, mockApi, test } from './fixtures';

test.describe('Today and the money path', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
  });

  test('shows four labelled blocks whose heights follow the amounts', async ({ page }) => {
    await page.goto('/today');
    const blocks = page.getByRole('list', { name: 'Money path stages' }).getByRole('button');
    await expect(blocks).toHaveCount(4);
    await expect(blocks.nth(0)).toHaveAccessibleName(
      /^Proposed\s+₹18,500\s+4 items\s+Waiting for a yes$/,
    );
    await expect(blocks.nth(1)).toHaveAccessibleName(
      /^Signed\s+₹12,000\s+3 items\s+Agreed, not billed yet$/,
    );
    await expect(blocks.nth(2)).toHaveAccessibleName(
      /^Invoiced\s+₹9,400\s+5 items\s+Waiting to be paid$/,
    );
    await expect(blocks.nth(3)).toHaveAccessibleName(/^Paid\s+₹6,200\s+7 items\s+Last 30 days$/);
    await expect(page.getByText('Sample data')).toHaveCount(0);

    const heights = await page
      .locator('[data-stage] span[style]')
      .evaluateAll((boxes) => boxes.map((box) => (box as HTMLElement).offsetHeight));
    expect(heights).toHaveLength(4);
    expect(heights[0]).toBeGreaterThan(heights[1]!);
    expect(heights[1]).toBeGreaterThan(heights[2]!);
    expect(heights[2]).toBeGreaterThan(heights[3]!);
  });

  test('clicking a block lists its items, clicking again hides them', async ({ page }) => {
    await page.goto('/today');
    const invoiced = page.locator('[data-stage="invoiced"]');
    await invoiced.click();
    await expect(invoiced).toHaveAttribute('aria-expanded', 'true');
    const region = page.getByRole('region', { name: /Invoiced: 5 items/ });
    await expect(region).toBeVisible();
    const rows = region.getByRole('link');
    await expect(rows).toHaveCount(5);
    await expect(rows.first()).toContainText('INV-011');
    await expect(rows.first()).toContainText('12 days late');
    await invoiced.click();
    await expect(invoiced).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText('Pick a block to see what’s in it.')).toBeVisible();
  });

  test('blocks work from the keyboard and items link to the invoice', async ({ page }) => {
    await page.goto('/today');
    const paid = page.locator('[data-stage="paid"]');
    await paid.focus();
    await page.keyboard.press('Enter');
    await expect(paid).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Space');
    await expect(paid).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Space');
    const invoiced = page.locator('[data-stage="invoiced"]');
    await expect(invoiced).toHaveAttribute('aria-expanded', 'true');
    await page
      .getByRole('region', { name: /Invoiced/ })
      .getByRole('link')
      .first()
      .click();
    await expect(page).toHaveURL(/\/money\/inv-011$/);
  });

  test('needs-you list puts late payers first', async ({ page }) => {
    await page.goto('/today');
    const list = page
      .getByRole('region', { name: 'Needs you today' })
      .or(page.locator('section[aria-labelledby="attention-title"]'));
    const items = list.getByRole('link');
    await expect(items).toHaveCount(3);
    await expect(items.first()).toContainText('Monsoon Films is 12 days late paying INV-011');
    await expect(page.getByText('3 things need you today')).toBeVisible();
  });

  test('respects reduced motion: no rise animation or transitions', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/today');
    const box = page.locator('[data-stage="proposed"] span[style]');
    const motion = await box.evaluate((node) => {
      const style = getComputedStyle(node);
      return { animation: style.animationName, transition: style.transitionDuration };
    });
    expect(motion.animation).toBe('none');
    expect(['0s', '1e-05s']).toContain(motion.transition);
  });

  test('animates the blocks when motion is allowed', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/today');
    const name = await page
      .locator('[data-stage="proposed"] span[style]')
      .evaluate((node) => getComputedStyle(node).animationName);
    expect(name).not.toBe('none');
  });

  test('empty state explains how the path fills up', async ({ page }) => {
    await page.unrouteAll();
    await mockApi(page, { mode: 'freelancer', emptyRecords: true });
    await page.goto('/today');
    await expect(page.getByText('Your money path is empty')).toBeVisible();
    await expect(page.locator('[data-stage="proposed"]')).toHaveAccessibleName(
      /^Proposed\s+₹0\s+0 items\s+Waiting for a yes$/,
    );
  });

  test('loading and error states', async ({ page }) => {
    await page.goto('/today');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.unrouteAll();
    await mockApi(page, { mode: 'freelancer', failToday: true });
    await page.goto('/today');
    await expect(page.getByRole('main').getByRole('alert')).toContainText(
      'We couldn’t load your money path',
    );
    await page.getByRole('button', { name: 'Try again' }).click();
  });

  test('agency workspaces do not use Today', async ({ page }) => {
    await page.unrouteAll();
    await mockApi(page, { mode: 'agency' });
    await page.goto('/today');
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});
