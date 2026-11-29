// Backend and model benchmark. Not part of the normal run. Needs the dev server (it serves
// every model variant): npx vite --port 5173, then BENCH=1 npx playwright test bench
// Results go to test-results/bench.txt. One machine only: not proof WebGPU works elsewhere.
import { expect, test } from '@playwright/test';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { uploadAndCut } from './helpers';

const PHOTO = existsSync('tests/fixtures/local/testimg.jpg') ? 'tests/fixtures/local/testimg.jpg' : 'tests/fixtures/landscape-1920x1080.jpg';
const OUT = 'test-results/bench.txt';
const CONFIGS: [string, string][] = [
  ['wasm', 'isnet-w8'],
  ['wasm', 'isnet-uint8'],
  ['webgpu', 'isnet-w8'],
  ['webgpu', 'isnet-uint8'],
  ['webgpu', 'isnet-fp16'],
];

test.skip(!process.env.BENCH, 'set BENCH=1 to run');
test.use({ baseURL: 'http://localhost:5173', launchOptions: { args: ['--enable-unsafe-webgpu'] } });

for (const [backend, model] of CONFIGS) {
  test(`${backend} ${model}`, async ({ page }) => {
    mkdirSync('test-results', { recursive: true });
    const logs: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text().slice(0, 160)}`);
    });
    const fmt = (s: string) => s.replace(/\n(\d)/g, ' $1').split('\n').slice(1).join(', ');
    let line = `=== ${backend} ${model}`;
    try {
      await page.goto(`/?backend=${backend}&model=${model}&perf=1`);
      await uploadAndCut(page, PHOTO);
      const first = fmt(await page.getByTestId('perf').innerText());
      await uploadAndCut(page, PHOTO); // warm run, same session
      const warm = fmt(await page.getByTestId('perf').innerText());
      const active = await page.getByTestId('active-backend').textContent();
      const notes = await page.locator('.settings .note').allTextContents();
      const backendLine = await page.locator('#model-help').textContent();
      line += ` | active=${active} | ${backendLine}\n  first: ${first}\n  warm:  ${warm}\n  notes: ${notes.join(' | ') || 'none'}`;
    } catch (e) {
      line += ` | FAILED: ${(e as Error).message.split('\n')[0]}`;
    }
    line += `\n  console: ${logs.slice(0, 4).join(' || ') || 'none'}\n`;
    appendFileSync(OUT, line);
    expect(true).toBe(true);
  });
}

test('webgpu sam encoder', async ({ page }) => {
  mkdirSync('test-results', { recursive: true });
  let line = '=== webgpu sam';
  try {
    await page.goto('/?backend=webgpu&perf=1');
    await page.setInputFiles('#file-input', PHOTO);
    await page.getByRole('tab', { name: 'Select regions' }).click();
    await expect(page.locator('.app')).toHaveAttribute('data-state', /selecting|error/, { timeout: 200_000 });
    const box = (await page.getByTestId('region-editor').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.12, { steps: 15 });
    await page.mouse.up();
    await expect.poll(async () => Number(await page.locator('.app').getAttribute('data-decodes')), { timeout: 60_000 }).toBeGreaterThan(0);
    const perf = (await page.getByTestId('perf').innerText()).replace(/\n(\d)/g, ' $1').split('\n').slice(1).join(', ');
    const notes = await page.locator('.settings .note').allTextContents();
    line += `\n  perf: ${perf}\n  notes: ${notes.join(' | ') || 'none (encoder on WebGPU)'}`;
  } catch (e) {
    line += ` | FAILED: ${(e as Error).message.split('\n')[0]}`;
  }
  appendFileSync(OUT, line + '\n');
});

test('fast gpu option loads the fp16 model on WebGPU', async ({ page }) => {
  mkdirSync('test-results', { recursive: true });
  await page.goto('/?backend=webgpu&perf=1');
  await page.setInputFiles('#file-input', PHOTO);
  await page.locator('input[value="fast-gpu"]').check();
  await page.getByRole('button', { name: 'Remove background' }).click();
  await expect(page.locator('.app')).toHaveAttribute('data-state', /ready|error/, { timeout: 200_000 });
  const line = await page.locator('#model-help').textContent();
  const perf = (await page.getByTestId('perf').innerText()).replace(/\n(\d)/g, ' $1').split('\n').slice(1).join(', ');
  appendFileSync(OUT, `=== fast gpu option\n  ${line}\n  ${perf}\n`);
  expect(line).toContain('fp16');
});

test('high quality (BiRefNet) on WebGPU', async ({ page }) => {
  mkdirSync('test-results', { recursive: true });
  const errors: string[] = [];
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text().slice(0, 200)));
  await page.goto('/?backend=webgpu&perf=1');
  await page.setInputFiles('#file-input', PHOTO);
  await page.locator('input[value="hq"]').check();
  await page.getByRole('button', { name: 'Remove background' }).click();
  await expect(page.locator('.app')).toHaveAttribute('data-state', /ready|error/, { timeout: 240_000 });
  const state = await page.locator('.app').getAttribute('data-state');
  const err = state === 'error' ? await page.locator('.error').first().textContent() : '';
  const line = state === 'ready' ? await page.locator('#model-help').textContent() : '';
  const notes = await page.locator('.settings .note').allTextContents();
  const perf = state === 'ready' ? (await page.getByTestId('perf').innerText()).replace(/\n(\d)/g, ' $1').split('\n').slice(1).join(', ') : '';
  let warm = '';
  if (state === 'ready') {
    await page.getByRole('button', { name: 'Run again' }).click();
    await expect(page.locator('.app')).toHaveAttribute('data-runs', '2', { timeout: 120_000 });
    warm = (await page.getByTestId('perf').innerText()).match(/inferMs\s+(\d+)/)?.[1] ?? '';
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Download full quality/ }).click()]);
    await dl.saveAs('test-results/hq-cutout.png');
  }
  appendFileSync(OUT, `=== high quality\n  state=${state} ${err}\n  ${line}\n  notes: ${notes.join(' | ') || 'none'}\n  first: ${perf}\n  warm inferMs: ${warm}\n  console: ${errors.slice(0, 5).join(' || ') || 'none'}\n`);
});
