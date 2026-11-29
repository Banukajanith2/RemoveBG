// Smoke tests on the WASM path (the only path asserted automatically).
import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { alphaAt, downloadPng, setColor, uploadAndCut } from './helpers';

const LOCAL_PHOTO = 'tests/fixtures/local/testimg.jpg';

test('WASM cut-out exports a PNG with alpha at exactly the original size (1920x1080)', async ({ page }) => {
  await page.goto('/?backend=wasm&perf=1');
  await expect(page.getByText('Your photos never leave this device.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Banuka Janith' })).toHaveAttribute('href', 'https://github.com/Banukajanith2');
  await uploadAndCut(page, 'tests/fixtures/landscape-1920x1080.jpg');
  await expect(page.getByTestId('image-size')).toContainText('1920 x 1080');
  await expect(page.getByTestId('active-backend')).toHaveText('WASM');

  const png = await downloadPng(page);
  expect(png.info).toEqual({ width: 1920, height: 1080, bitDepth: 8, colorType: 6 });
  await expect(page.getByTestId('exported')).toContainText('1920 x 1080');

  const mask = await downloadPng(page, 'Download mask');
  expect([mask.info.width, mask.info.height]).toEqual([1920, 1080]);

  const solid = await downloadPng(page, 'Download with color');
  expect([solid.info.width, solid.info.height]).toEqual([1920, 1080]);
});

test('EXIF orientation is respected and kept in the export', async ({ page }) => {
  await page.goto('/?backend=wasm');
  // Stored as 300x200 with Orientation 6, so it displays as 200x300.
  await uploadAndCut(page, 'tests/fixtures/exif-rotate-90.jpg');
  await expect(page.getByTestId('image-size')).toContainText('200 x 300');
  const png = await downloadPng(page);
  expect([png.info.width, png.info.height]).toEqual([200, 300]);
});

test('real photo (local only): subject kept, sky removed', async ({ page }) => {
  test.skip(!existsSync(LOCAL_PHOTO), `put a photo at ${LOCAL_PHOTO} to run this test`);
  await page.goto('/?backend=wasm&perf=1');
  await uploadAndCut(page, LOCAL_PHOTO);
  const [, w, h] = /(\d+) x (\d+)/.exec((await page.getByTestId('image-size').textContent()) ?? '')!;
  const png = await downloadPng(page);
  expect([png.info.width, png.info.height]).toEqual([Number(w), Number(h)]);
  // Top corners are sky in the test photo, so they should be transparent.
  const [tl, tr] = await alphaAt(page, png.bytes, [
    [0.02, 0.02],
    [0.98, 0.02],
  ]);
  expect(tl).toBeLessThan(20);
  expect(tr).toBeLessThan(20);
  console.log(`local photo ${w}x${h}: ${(await page.getByTestId('perf').innerText()).replace(/\n(\d)/g, ' $1').split('\n').join(', ')}`);
  // Saved for manual inspection only (test-results is git-ignored).
  await writeFile('test-results/local-cutout.png', png.bytes);
  await setColor(page, '#e0322b');
  await writeFile('test-results/local-on-red.png', (await downloadPng(page, 'Download with color')).bytes);
});

test('About page is reachable and lists the model license', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Remove background' })).toHaveCount(0); // no photo yet
  await expect(page.getByText('Settings')).toHaveCount(0); // settings appear only with a photo
  await expect(page.getByRole('navigation').getByRole('link', { name: 'About' })).toHaveCount(0); // footer only
  await page.getByRole('contentinfo').getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL(/\/about\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Private by design');
  await expect(page.getByRole('cell', { name: 'Apache-2.0' })).toHaveCount(4); // ISNet x2, SAM encoder, SAM decoder
  await expect(page.getByRole('cell', { name: 'MIT', exact: true })).toHaveCount(3); // BiRefNet, ORT, React
  await expect(page.getByText('MobileSAM image encoder (TinyViT)')).toBeVisible();
  await page.getByRole('link', { name: 'Remove a background' }).click();
  await expect(page.getByRole('button', { name: 'Choose photo' })).toBeVisible();
});

for (const vp of [
  { width: 1920, height: 880 },
  { width: 1366, height: 657 },
  { width: 1280, height: 600 },
  { width: 390, height: 664 },
]) {
  test(`home page fits ${vp.width}x${vp.height} without scrolling`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.goto('/');
    const { scroll, client } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight,
      client: document.documentElement.clientHeight,
    }));
    expect(scroll).toBeLessThanOrEqual(client);
  });
}

test('GPU-only models are disabled on the CPU backend', async ({ page }) => {
  await page.goto('/?backend=wasm');
  await page.setInputFiles('#file-input', 'tests/fixtures/landscape-1920x1080.jpg');
  await expect(page.locator('input[value="hq"]')).toBeDisabled();
  await expect(page.locator('input[value="fast-gpu"]')).toBeDisabled();
  await expect(page.locator('input[value="fast"]')).toBeEnabled();
});

test('a GPU-only model is never run on the CPU, even when forced in the URL', async ({ page }) => {
  await page.goto('/?backend=wasm&model=birefnet-lite-fp16&perf=1');
  await page.setInputFiles('#file-input', 'tests/fixtures/exif-rotate-90.jpg');
  await page.getByRole('button', { name: 'Remove background' }).click();
  await expect(page.locator('.app')).toHaveAttribute('data-state', 'ready', { timeout: 200_000 });
  await expect(page.getByTestId('active-backend')).toHaveText('WASM');
  await expect(page.locator('#model-help')).toContainText('Fast (ISNet, int8 weights)');
});
