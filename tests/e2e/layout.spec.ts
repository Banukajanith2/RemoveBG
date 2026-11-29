// The settings sidebar must never clip its controls at common desktop widths.
import { expect, test } from '@playwright/test';
import { waitForState } from './helpers';
for (const width of [1280, 1440, 1920]) {
  test(`sidebar content fits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.goto('/?backend=wasm');
    await page.setInputFiles('#file-input', 'tests/fixtures/landscape-1920x1080.jpg');
    await waitForState(page, 'loaded');
    await page.getByRole('tab', { name: 'Select regions' }).click();
    await waitForState(page, 'selecting', 200_000);
    const box = (await page.getByTestId('region-editor').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.12, { steps: 12 });
    await page.mouse.up();
    await page.getByRole('button', { name: 'Confirm region' }).click();
    await page.getByRole('button', { name: 'Keep selected' }).waitFor();
    const over = await page.evaluate(() => {
      const aside = document.querySelector('aside.settings')!.getBoundingClientRect();
      return [...document.querySelectorAll('aside.settings button, aside.settings label.opt')]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.right > aside.right - 1).length;
    });
    expect(over).toBe(0);
  });
}
for (const vp of [{ width: 357, height: 771 }, { width: 390, height: 844 }, { width: 412, height: 915 }]) {
  test(`stickers above the headline at ${vp.width}x${vp.height}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize(vp);
    await page.goto('/');
    const h1 = (await page.locator('h1').boundingBox())!;
    const header = (await page.locator('header').boundingBox())!;
    for (const sel of ['.hero-stickers .deco-card-left', '.hero-stickers .deco-card-right']) {
      const b = (await page.locator(sel).boundingBox())!;
      expect(b.y).toBeGreaterThan(header.y + header.height + 40); // clear space under the navbar
      expect(b.y + b.height).toBeLessThan(h1.y);
    }
  });
}

for (const vp of [{ width: 320, height: 700 }, { width: 357, height: 771 }, { width: 412, height: 915 }]) {
  test(`card buttons stay inside the card at ${vp.width}px`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.goto('/?backend=wasm');
    await page.setInputFiles('#file-input', 'tests/fixtures/landscape-1920x1080.jpg');
    await page.getByRole('button', { name: 'Remove background' }).click();
    await waitForState(page, 'ready', 200_000);
    const outside = await page.evaluate(() => {
      const card = document.querySelector('.card')!.getBoundingClientRect();
      return [...document.querySelectorAll('.card-bar > *')]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.left < card.left - 0.5 || r.right > card.right + 0.5).length;
    });
    expect(outside).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('phones get no backend choice (Auto is used)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.setInputFiles('#file-input', 'tests/fixtures/landscape-1920x1080.jpg');
  await expect(page.getByRole('group', { name: 'Model' })).toBeVisible();
  await expect(page.getByText('Backend', { exact: true })).toHaveCount(0);
});
