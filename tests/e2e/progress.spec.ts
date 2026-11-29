// The overlay shows one percentage that only goes up while the background is removed.
import { expect, test } from '@playwright/test';

test('progress overlay shows a rising percentage over the photo', async ({ page }) => {
  await page.goto('/?backend=wasm');
  await page.setInputFiles('#file-input', 'tests/fixtures/landscape-1920x1080.jpg');
  await page.getByRole('button', { name: 'Remove background' }).click();
  const samples: { label: string; pct: number }[] = [];
  const app = page.locator('.app');
  while ((await app.getAttribute('data-state')) !== 'ready') {
    const busy = page.getByTestId('busy');
    if (await busy.isVisible().catch(() => false)) {
      const pct = await page.getByTestId('busy-percent').textContent().catch(() => null);
      const label = (await busy.locator('p').first().textContent().catch(() => '')) ?? '';
      if (pct) samples.push({ label, pct: Number(pct.replace('%', '')) });
    }
    await page.waitForTimeout(150);
  }
  console.log(samples.map((s) => `${s.pct}% ${s.label}`).filter((v, i, a) => a.indexOf(v) === i).join(' | '));
  const running = samples.filter((s) => !s.label.startsWith('Downloading'));
  expect(running.length).toBeGreaterThan(2);
  for (let i = 1; i < running.length; i++) expect(running[i]!.pct).toBeGreaterThanOrEqual(running[i - 1]!.pct);
  expect(Math.max(...running.map((s) => s.pct))).toBeLessThan(100);
});
