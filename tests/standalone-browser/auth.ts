import type { Page } from '@playwright/test';
import pg from 'pg';
/** Ordinary UX regressions are independent scenarios; rate-limit behavior has dedicated tests. */
export async function resetFixtureLoginBudget() {
  if (process.env.GF_PG_DISPOSABLE !== '1' || !process.env.GF_TEST_RUNTIME_URL)
    throw Error('Disposable browser fixture required');
  const c = new pg.Client({
    connectionString: process.env.GF_TEST_RUNTIME_URL,
  });
  await c.connect();
  try {
    await c.query('DELETE FROM gf.login_rate_limits');
  } finally {
    await c.end();
  }
}
export async function identityHeaders(page: Page) {
  return page.evaluate(() => ({
    'X-GrocyFlow-Context': document
      .querySelector('form[action="/logout"]')!
      .getAttribute('data-session-context')!,
    'X-CSRF-Token': (
      document.querySelector(
        'form[action="/logout"] input[name="csrf"]',
      ) as HTMLInputElement
    ).value,
    'X-GrocyFlow-Protocol': '2',
  }));
}
