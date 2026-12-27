import { test, expect } from '@playwright/test';
import { resetFixtureLoginBudget, identityHeaders } from './auth';
test.beforeEach(async () => resetFixtureLoginBudget());
test('M1 account switch fences old tabs, payloads and private pending state', async ({
  page,
  context,
}) => {
  await page.goto('/login');
  await page.getByLabel('Benutzername').fill('synthetic-admin');
  await page
    .getByLabel('Passwort', { exact: true })
    .fill('synthetic-m4-password');
  await page.getByLabel('Angemeldet bleiben').check();
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  const old = await identityHeaders(page);
  const cookies = await context.cookies();
  expect(
    cookies.find((c) => c.name === '__Host-grocyflow-v1')!.expires,
  ).toBeGreaterThan(Date.now() / 1000 + 29 * 86400);
  await page.evaluate(() => {
    sessionStorage.setItem(
      'grocyflow-pending-v4',
      JSON.stringify([
        {
          protocol: 1,
          commandId: 'legacy',
          epoch: 'old',
          action: 'inventory.purchase',
        },
      ]),
    );
  });
  const other = await context.newPage();
  await other.goto('/');
  await other.locator('form[action="/logout"] button').click();
  await expect(
    other.getByRole('button', { name: 'Anmelden', exact: true }),
  ).toBeVisible();
  await other.getByLabel('Benutzername').fill('synthetic-user');
  await other
    .getByLabel('Passwort', { exact: true })
    .fill('Synthetic user password');
  await other.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(
    other.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  await page.bringToFront();
  await expect.poll(() => page.url()).not.toContain('/password');
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem('grocyflow-active-context')),
    )
    .not.toBe(old['X-GrocyFlow-Context']);
  const stale = await context.request.get('/api/standalone/stock', {
    headers: old,
  });
  expect(stale.status()).toBe(409);
  const userHeaders = await identityHeaders(other);
  expect(
    (
      await context.request.get('/api/standalone/diagnostics', {
        headers: userHeaders,
      })
    ).status(),
  ).toBe(403);
  await expect(other.locator('body')).not.toContainText('Buchungsstatus offen');
  expect(
    (await context.cookies()).find((c) => c.name === '__Host-grocyflow-v1')!
      .expires,
  ).toBe(-1);
});
test('M1 CSRF failure never books and same-session reload keeps authentication', async ({
  page,
  context,
}) => {
  await page.goto('/login');
  await page.getByLabel('Benutzername').fill('synthetic-admin');
  await page
    .getByLabel('Passwort', { exact: true })
    .fill('synthetic-m4-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  const headers = await identityHeaders(page);
  const denied = await context.request.post('/api/standalone/command', {
    headers: {
      ...headers,
      Origin: 'http://localhost:4273',
      'X-CSRF-Token': 'wrong',
    },
    data: {},
  });
  expect(denied.status()).toBe(403);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
});
