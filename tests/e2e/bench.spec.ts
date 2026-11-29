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
