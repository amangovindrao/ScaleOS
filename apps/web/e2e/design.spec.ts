import { expect, mockApi, test } from './fixtures';

test.describe('design requirements', () => {
  test('fonts are self-hosted, loaded, and no request leaves this server', async ({
    page,
    baseURL,
  }) => {
    const origins = new Set<string>();
    page.on('request', (request) => origins.add(new URL(request.url()).origin));
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/today');
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page.evaluate(() => document.fonts.ready);

    expect([...origins]).toEqual([new URL(baseURL!).origin]);

    const fonts = await page.evaluate(() => {
      const loaded = [...document.fonts]
        .filter((face) => face.status === 'loaded')
        .map((face) => face.family.replace(/"/g, ''));
      return {
        figtree: loaded.includes('Figtree'),
        bricolage: loaded.includes('Bricolage Grotesque'),
        heading: getComputedStyle(document.querySelector('h1')!).fontFamily,
        body: getComputedStyle(document.body).fontFamily,
      };
    });
    expect(fonts.figtree).toBe(true);
    expect(fonts.bricolage).toBe(true);
    expect(fonts.heading.startsWith('"Bricolage Grotesque"')).toBe(true);
    expect(fonts.body.startsWith('Figtree')).toBe(true);
  });

  test('money uses tabular figures', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/clients');
    await page.getByRole('heading', { level: 1 }).waitFor();
    const values = await page
      .locator('.money')
      .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).fontVariantNumeric));
    expect(values.length).toBeGreaterThan(0);
    expect(values.every((value) => value.includes('tabular-nums'))).toBe(true);
  });

  test('page uses the requested light palette', async ({ page }) => {
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/today');
    await page.getByRole('heading', { level: 1 }).waitFor();
    const colors = await page.evaluate(() => ({
      background: getComputedStyle(document.body).backgroundColor,
      ink: getComputedStyle(document.querySelector('h1')!).color,
      scheme: getComputedStyle(document.documentElement).colorScheme,
      dark: document.documentElement.classList.contains('dark'),
    }));
    expect(colors).toEqual({
      background: 'rgb(244, 247, 252)',
      ink: 'rgb(23, 33, 58)',
      scheme: 'light',
      dark: false,
    });
  });

  test('primary buttons press in while held', async ({ page }, info) => {
    test.skip(info.project.name === 'mobile', 'pointer hold is a desktop check');
    await mockApi(page, { mode: 'freelancer' });
    await page.goto('/today');
    const button = page.getByRole('link', { name: 'Add a client' });
    await button.waitFor();
    const rest = await button.evaluate((node) => getComputedStyle(node).boxShadow);
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(300);
    const pressed = await button.evaluate((node) => ({
      shadow: getComputedStyle(node).boxShadow,
      translate: getComputedStyle(node).translate,
    }));
    await page.mouse.up();
    expect(pressed.shadow).not.toBe(rest);
    expect(pressed.shadow).toContain('inset');
    expect(pressed.translate).toBe('0px 1px');
  });
});
