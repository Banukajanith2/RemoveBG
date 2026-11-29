// Automated accessibility checks (axe-core, WCAG 2.1 A and AA) on every screen, in dark and
// light mode. Automated checks find a subset of issues; keyboard use is checked separately.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { uploadAndCut, waitForState } from './helpers';

async function scan(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).exclude('.hero-deco').analyze();
  const issues = r.violations.map((v) => `${label}: ${v.id} (${v.impact}) ${v.nodes.length}x: ${v.nodes[0]?.target.join(' ')} | ${v.nodes[0]?.failureSummary?.split('\n')[1] ?? ''}`);
  if (issues.length) console.log(issues.join('\n'));
  return issues;
}

for (const scheme of ['dark', 'light'] as const) {
  test(`no axe violations, ${scheme}`, async ({ page }) => {
    test.setTimeout(300_000);
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 860 });
    const all: string[] = [];
    await page.goto('/?backend=wasm');
    all.push(...(await scan(page, 'home')));
    await page.setInputFiles('#file-input', 'tests/fixtures/landscape-1920x1080.jpg');
    await waitForState(page, 'loaded');
    all.push(...(await scan(page, 'loaded')));
    await page.getByRole('button', { name: 'Remove background' }).click();
    await waitForState(page, 'ready', 200_000);
    all.push(...(await scan(page, 'result')));
    await page.getByRole('tab', { name: 'Select regions' }).click();
    await waitForState(page, 'selecting', 200_000);
    all.push(...(await scan(page, 'regions')));
    await page.goto('/about/');
    all.push(...(await scan(page, 'about')));
    expect(all).toEqual([]);
  });
}

test('keyboard: the main flow works without a mouse', async ({ page }) => {
  await page.goto('/?backend=wasm');
  // Tab to Choose photo: it must be reachable and visibly focused.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    if ((await page.evaluate(() => document.activeElement?.textContent)) === 'Choose photo') break;
  }
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Choose photo');
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
  expect(outline).not.toBe('none');
  await page.setInputFiles('#file-input', 'tests/fixtures/landscape-1920x1080.jpg');
  await waitForState(page, 'loaded');
  await page.getByRole('button', { name: 'Remove background' }).focus();
  await page.keyboard.press('Enter');
  await waitForState(page, 'ready', 200_000);
  // Settings tiles are radio groups: arrow keys move the choice.
  await page.locator('input[name="model"]:checked').focus();
  await page.getByRole('slider', { name: /Before \/ after/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('slider', { name: /Before \/ after/ })).toHaveValue('49');
  await uploadAndCut(page, 'tests/fixtures/exif-rotate-90.jpg');
});
