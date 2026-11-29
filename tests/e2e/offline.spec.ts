// After one visit the app works with no network at all: the page comes from the service
// worker, the runtime from its cache, and the model from the app's model cache.
import { expect, test } from '@playwright/test';
import { downloadPng, uploadAndCut } from './helpers';

test('works fully offline after the first visit', async ({ page, context }) => {
  await page.goto('/?backend=wasm');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload(); // now controlled by the service worker
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await uploadAndCut(page, 'tests/fixtures/landscape-1920x1080.jpg'); // caches runtime and model

  await context.setOffline(true);
  const failed: string[] = [];
  page.on('requestfailed', (r) => failed.push(r.url()));
  await page.reload();
  await uploadAndCut(page, 'tests/fixtures/exif-rotate-90.jpg');
  const png = await downloadPng(page);
  expect([png.info.width, png.info.height]).toEqual([200, 300]);
  expect(failed).toEqual([]);

  // The About page too.
  await page.goto('/about/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Private by design');
  await context.setOffline(false);
});
