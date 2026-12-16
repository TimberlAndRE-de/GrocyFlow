import { test, type Page } from '@playwright/test';
export async function screenshotPair(
  page: Page,
  name: string,
  prefix = 'v050',
) {
  const original = await page.evaluate(() =>
    document.documentElement.classList.contains('dark'),
  );
  try {
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (dark) => document.documentElement.classList.toggle('dark', dark),
        theme === 'dark',
      );
      await page.screenshot({
        path: `test-results/${prefix}-${name}-${test.info().project.name}-${theme}.png`,
        fullPage: false,
      });
    }
  } finally {
    await page.evaluate(
      (dark) => document.documentElement.classList.toggle('dark', dark),
      original,
    );
  }
}
