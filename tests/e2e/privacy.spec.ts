// Proves the privacy claims on the production build:
// 1. Every request goes to our own origin and is a plain GET with no body (no image data).
// 2. Once the model is cached, processing and exporting again makes zero network requests,
//    and a fresh page load does not request the model again.
import { expect, test, type Request } from '@playwright/test';
import { downloadPng, uploadAndCut } from './helpers';

const PHOTO = 'tests/fixtures/landscape-1920x1080.jpg';

test('no request carries image data, and nothing is fetched once the model is cached', async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const seen: Request[] = [];
  context.on('request', (r) => {
    if (!r.url().startsWith('blob:') && !r.url().startsWith('data:')) seen.push(r);
  });

  await page.goto('/?backend=wasm');
  await uploadAndCut(page, PHOTO);
  await downloadPng(page);

  expect(seen.length).toBeGreaterThan(0);
  for (const r of seen) {
    expect(new URL(r.url()).origin, r.url()).toBe(origin);
    expect(['GET', 'HEAD'], r.url()).toContain(r.method());
    expect(r.postDataBuffer(), r.url()).toBeNull();
    expect(r.url().length, r.url()).toBeLessThan(300);
  }
  // The model arrives in 8 MB parts (46.5 MB -> 6 parts), each requested exactly once.
  const parts = seen.filter((r) => r.url().includes('/models/')).map((r) => new URL(r.url()).pathname);
  expect(parts).toEqual(Array.from({ length: 6 }, (_, i) => `/models/isnet-general-use.w8.onnx.p00${i}`));
  const engine = seen.filter((r) => r.url().includes('/ort/')).map((r) => new URL(r.url()).pathname);
  expect(engine).toEqual(['/ort/1.31.1/ort-wasm-simd-threaded.wasm.p000', '/ort/1.31.1/ort-wasm-simd-threaded.wasm.p001']);

  // Same page: process another photo and export. Nothing may touch the network.
  const before = seen.length;
  await uploadAndCut(page, 'tests/fixtures/exif-rotate-90.jpg');
  await downloadPng(page);
  expect(seen.slice(before).map((r) => r.url())).toEqual([]);

  // New page load in the same profile: the model comes from the Cache API, not the network.
  // (Page assets are still requested until the Stage 4 service worker makes them offline.)
  const beforeReload = seen.length;
  await page.reload();
  await uploadAndCut(page, PHOTO);
  const after = seen.slice(beforeReload).map((r) => r.url());
  expect(after.filter((u) => u.includes('/models/') || u.includes('/ort/'))).toEqual([]);
});

test('the selection model is downloaded once and nothing leaves the device', async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const seen: Request[] = [];
  context.on('request', (r) => {
    if (!r.url().startsWith('blob:') && !r.url().startsWith('data:')) seen.push(r);
  });
  const open = async () => {
    await page.setInputFiles('#file-input', PHOTO);
    await page.getByRole('tab', { name: 'Select regions' }).click();
    await expect(page.locator('.app')).toHaveAttribute('data-state', 'selecting', { timeout: 200_000 });
  };
  await page.goto('/?backend=wasm');
  await open();
  for (const r of seen) {
    expect(new URL(r.url()).origin, r.url()).toBe(origin);
    expect(r.postDataBuffer(), r.url()).toBeNull();
  }
  const files = new Set(seen.filter((r) => r.url().includes('/models/')).map((r) => new URL(r.url()).pathname.replace(/\.p\d{3}$/, '')));
  expect([...files].sort()).toEqual(['/models/mobile_sam_image_encoder.onnx', '/models/sam_mask_decoder_multi.onnx']);
  const before = seen.length;
  await page.reload();
  await open();
  expect(seen.slice(before).filter((r) => r.url().includes('/models/'))).toEqual([]);
});
