// Visual check helper, not an assertion suite: SCREENS=1 npx playwright test screens
// Writes screenshots to test-results/screens.
import { test } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import { uploadAndCut } from './helpers';

const PHOTO = existsSync('tests/fixtures/local/testimg.jpg') ? 'tests/fixtures/local/testimg.jpg' : 'tests/fixtures/landscape-1920x1080.jpg';

test.skip(!process.env.SCREENS, 'set SCREENS=1 to run');

for (const [name, viewport, scheme] of [
  ['desktop-dark', { width: 1440, height: 900 }, 'dark'],
  ['mobile-dark', { width: 390, height: 844 }, 'dark'],
  ['desktop-light', { width: 1440, height: 900 }, 'light'],
] as const) {
  test(name, async ({ page }) => {
    mkdirSync('test-results/screens', { recursive: true });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(viewport);
    await page.goto('/?backend=wasm');
    await page.screenshot({ path: `test-results/screens/${name}-hero.png` });
    await page.setInputFiles('#file-input', PHOTO);
    await page.getByRole('button', { name: 'Remove background' }).waitFor();
    await page.screenshot({ path: `test-results/screens/${name}-loaded.png`, fullPage: true });
    await page.goto('/?backend=wasm');
    await uploadAndCut(page, PHOTO);
    await page.screenshot({ path: `test-results/screens/${name}-result.png`, fullPage: true });
    await page.goto('/about/');
    await page.screenshot({ path: `test-results/screens/${name}-about.png`, fullPage: true });
  });
}
