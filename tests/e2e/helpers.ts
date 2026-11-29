import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readPngInfo, type PngInfo } from '../../src/core/export/png';

/** Waits until the app settles on `state`, failing fast with the visible error text. */
export async function waitForState(page: Page, state: string, timeout = 200_000) {
  const app = page.locator('.app');
  await expect(app).toHaveAttribute('data-state', new RegExp(`^(${state}|error)$`), { timeout });
  if ((await app.getAttribute('data-state')) === 'error') {
    throw new Error(`App error: ${await page.locator('.error').first().textContent()}`);
  }
}

/** Uploads a photo, presses Remove background, and resolves when the new cut-out is ready. */
export async function uploadAndCut(page: Page, file: string) {
  const app = page.locator('.app');
  const before = Number((await app.getAttribute('data-runs')) ?? 0);
  await page.setInputFiles('#file-input', file);
  await waitForState(page, 'loaded');
  await page.getByRole('button', { name: 'Remove background' }).click();
  // Wait for a NEW completed run, not the previous one.
  await expect(async () => {
    const state = await app.getAttribute('data-state');
    if (state === 'error') throw new Error('error');
    expect(Number(await app.getAttribute('data-runs'))).toBeGreaterThan(before);
  }).toPass({ timeout: 200_000, intervals: [100, 250, 500] }).catch(async () => {
    throw new Error(`Cut-out did not finish: ${await page.locator('.error').first().textContent().catch(() => 'no error text')}`);
  });
  await waitForState(page, 'ready');
}

export async function downloadPng(page: Page, button: string | RegExp = /^Download full quality/): Promise<{ info: PngInfo; bytes: Buffer }> {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
  const bytes = await readFile((await dl.path())!);
  await waitForState(page, 'exported');
  return { info: readPngInfo(new Uint8Array(bytes)), bytes };
}

/** Decodes a PNG in the page and returns the alpha values at the given fractional points. */
export async function alphaAt(page: Page, png: Buffer, points: [number, number][]): Promise<number[]> {
  return page.evaluate(
    async ({ b64, points }) => {
      // No fetch(): the page CSP (connect-src 'self') correctly blocks data: URLs.
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'image/png' });
      const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none' });
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0);
      return points.map(([fx, fy]) => ctx.getImageData(Math.floor(fx * bmp.width), Math.floor(fy * bmp.height), 1, 1).data[3]!);
    },
    { b64: png.toString('base64'), points },
  );
}

/** Sets the background color input (React listens to the native input event). */
export async function setColor(page: Page, hex: string) {
  await page.locator('input[type=color]').evaluate((el: HTMLInputElement, v: string) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, hex);
}
