// Region selection with MobileSAM on the WASM path, using the synthetic landscape fixture:
// gradient sky (top 65%), gray ground, and a red subject in the middle.
import { expect, test, type Page } from '@playwright/test';
import { alphaAt, downloadPng, waitForState } from './helpers';

const PHOTO = 'tests/fixtures/landscape-1920x1080.jpg';

async function openRegions(page: Page) {
  await page.goto('/?backend=wasm&perf=1');
  await page.setInputFiles('#file-input', PHOTO);
  await waitForState(page, 'loaded');
  await page.getByRole('tab', { name: 'Select regions' }).click();
  await waitForState(page, 'selecting', 200_000);
}

/** Drags across the editor between fractional points of the photo. */
async function paint(page: Page, from: [number, number], to: [number, number], button: 'left' | 'right' = 'left') {
  const box = (await page.getByTestId('region-editor').boundingBox())!;
  const before = Number(await page.locator('.app').getAttribute('data-decodes'));
  const at = (f: [number, number]) => [box.x + f[0] * box.width, box.y + f[1] * box.height] as const;
  const [x0, y0] = at(from);
  const [x1, y1] = at(to);
  await page.mouse.move(x0, y0);
  await page.mouse.down({ button });
  for (let i = 1; i <= 20; i++) await page.mouse.move(x0 + ((x1 - x0) * i) / 20, y0 + ((y1 - y0) * i) / 20);
  await page.mouse.up({ button });
  await expect.poll(async () => Number(await page.locator('.app').getAttribute('data-decodes')), { timeout: 60_000 }).toBeGreaterThan(before);
}

test('paint the sky, confirm, Remove selected: sky transparent, ground kept, original size', async ({ page }) => {
  await openRegions(page);
  await paint(page, [0.1, 0.15], [0.9, 0.2]);
  await expect(page.getByRole('radiogroup', { name: 'Candidate selections' }).getByRole('radio')).toHaveCount(3);
  await page.getByRole('button', { name: 'Confirm region' }).click();
  await expect(page.getByText('Region 1')).toBeVisible();
  await page.getByRole('button', { name: 'Remove selected' }).click();
  await expect(page.getByTestId('applied')).toContainText('Removed 1 region');

  const png = await downloadPng(page);
  expect([png.info.width, png.info.height]).toEqual([1920, 1080]);
  const [sky, sky2, ground, subject] = await alphaAt(page, png.bytes, [
    [0.05, 0.05],
    [0.8, 0.3],
    [0.5, 0.92],
    [0.5, 0.55],
  ]);
  expect(sky).toBeLessThan(20);
  expect(sky2).toBeLessThan(20);
  expect(ground).toBe(255);
  expect(subject).toBe(255);
});

test('Keep selected keeps only the subject, and undo restores the photo', async ({ page }) => {
  await openRegions(page);
  await paint(page, [0.47, 0.5], [0.53, 0.6]);
  await page.getByRole('button', { name: 'Confirm region' }).click();
  await page.getByRole('button', { name: 'Keep selected' }).click();
  await expect(page.getByTestId('applied')).toContainText('Kept 1 region');

  const png = await downloadPng(page);
  const [sky, ground, subject] = await alphaAt(page, png.bytes, [
    [0.05, 0.05],
    [0.5, 0.92],
    [0.5, 0.55],
  ]);
  expect(sky).toBeLessThan(20);
  expect(ground).toBeLessThan(20);
  expect(subject).toBe(255);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('applied')).toHaveCount(0);
  await expect(page.getByText('Region 1')).toBeVisible(); // the region comes back, unapplied
});

test('real photo (local only): remove sky and road, keep the rider', async ({ page }) => {
  const LOCAL = 'tests/fixtures/local/testimg.jpg';
  test.skip(!(await import('node:fs')).existsSync(LOCAL), 'needs the local test photo');
  await page.goto('/?backend=wasm&perf=1');
  await page.setInputFiles('#file-input', LOCAL);
  await waitForState(page, 'loaded');
  await page.getByRole('tab', { name: 'Select regions' }).click();
  await waitForState(page, 'selecting', 200_000);
  // Sky: across the top.
  await paint(page, [0.05, 0.08], [0.95, 0.12]);
  await page.screenshot({ path: 'test-results/screens/regions-sky-candidate.png', fullPage: true });
  await page.getByRole('button', { name: 'Confirm region' }).click();
  // Road: across the bottom.
  await paint(page, [0.05, 0.93], [0.95, 0.95]);
  await page.getByRole('button', { name: 'Confirm region' }).click();
  await page.screenshot({ path: 'test-results/screens/regions-two-confirmed.png', fullPage: true });
  await page.getByRole('button', { name: 'Remove selected' }).click();
  await expect(page.getByTestId('applied')).toContainText('Removed 2 regions');
  await page.screenshot({ path: 'test-results/screens/regions-applied.png', fullPage: true });
  const png = await downloadPng(page);
  expect([png.info.width, png.info.height]).toEqual([1920, 1280]);
  const [sky, road, rider] = await alphaAt(page, png.bytes, [
    [0.5, 0.05],
    [0.5, 0.97],
    [0.38, 0.45],
  ]);
  console.log(`alpha sky=${sky} road=${road} rider=${rider}`);
  console.log((await page.getByTestId('perf').innerText()).replace(/\n(\d)/g, ' $1').split('\n').join(', '));
  (await import('node:fs')).writeFileSync('test-results/regions-local.png', png.bytes);
  expect(sky).toBeLessThan(20);
  expect(road).toBeLessThan(20);
  expect(rider).toBe(255);
});
