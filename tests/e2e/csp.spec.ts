// The production build runs under the strict CSP from public/_headers (vite preview sends the
// same policy). Nothing in the main flows may trigger a CSP violation.
import { expect, test } from '@playwright/test';
import { downloadPng, uploadAndCut, waitForState } from './helpers';

test('strict CSP and isolation headers are sent and never violated', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (m) => /Content Security Policy|CSP/i.test(m.text()) && violations.push(m.text()));
  await page.exposeFunction('reportCsp', (v: string) => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { reportCsp: (v: string) => void }).reportCsp(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  const res = await page.goto('/?backend=wasm');
  const h = res!.headers();
  expect(h['content-security-policy']).toContain("connect-src 'self'");
  expect(h['cross-origin-opener-policy']).toBe('same-origin');
  expect(h['cross-origin-embedder-policy']).toBe('require-corp');
  expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);

  await uploadAndCut(page, 'tests/fixtures/landscape-1920x1080.jpg');
  await downloadPng(page);
  await page.getByRole('tab', { name: 'Select regions' }).click();
  await waitForState(page, 'selecting', 200_000);
  await page.goto('/about/');
  expect(violations).toEqual([]);
});
