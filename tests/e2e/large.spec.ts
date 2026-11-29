// A 48 MP photo exports at exactly its size: the PNG is built strip by strip, never on one
// full-size canvas, so browser canvas limits do not force a downscale.
import { expect, test } from '@playwright/test';
import { downloadPng, waitForState } from './helpers';

test('48 MP photo exports at exactly 8000 x 6000', async ({ page }) => {
  test.setTimeout(400_000);
  await page.goto('/?backend=wasm&perf=1');
  await page.evaluate(async () => {
    const c = new OffscreenCanvas(8000, 6000);
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 6000);
    g.addColorStop(0, '#7ab8f5');
    g.addColorStop(0.6, '#cfe6ff');
    g.addColorStop(0.61, '#4a4a50');
    g.addColorStop(1, '#2e2e33');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 8000, 6000);
    ctx.fillStyle = '#b3261e';
    ctx.beginPath();
    ctx.ellipse(4000, 3300, 900, 1500, 0, 0, Math.PI * 2);
    ctx.fill();
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'big-8000x6000.jpg', { type: 'image/jpeg' }));
    const input = document.querySelector<HTMLInputElement>('#file-input')!;
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.getByTestId('image-size')).toContainText('8000 x 6000');
  await page.getByRole('button', { name: 'Remove background' }).click();
  await waitForState(page, 'ready', 200_000);
  const png = await downloadPng(page);
  expect(png.info).toEqual({ width: 8000, height: 6000, bitDepth: 8, colorType: 6 });
  console.log(`48 MP export: ${(png.bytes.length / 1e6).toFixed(1)} MB, ${(await page.getByTestId('perf').innerText()).match(/exportMs\s+(\d+)/)?.[1]} ms`);
});
