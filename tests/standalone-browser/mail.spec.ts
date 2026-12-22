import { test, expect, type Page } from '@playwright/test';
import { resetFixtureLoginBudget, identityHeaders } from './auth';
import { screenshotPair } from './screenshots';
test.beforeEach(async () => resetFixtureLoginBudget());
async function login(
  page: Page,
  name = 'synthetic-admin',
  password = 'synthetic-m4-password',
) {
  await page.goto('/login');
  await page.getByLabel('Benutzername').fill(name);
  await page.getByLabel('Passwort', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
}
async function post(page: Page, path: string, data: unknown) {
  return page.request.post('/api/standalone/' + path, {
    headers: {
      ...(await identityHeaders(page)),
      Origin: 'http://localhost:4273',
    },
    data,
  });
}
async function settings(page: Page, name: string) {
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await page.getByRole('button', { name, exact: true }).click();
}
test('M4 own recipient, explicit consent, SMTP separation and light/dark screenshots', async ({
  page,
}) => {
  await login(page);
  const headers = await identityHeaders(page);
  const user = await (
    await page.request.get('/api/standalone/account', { headers })
  ).json();
  expect(
    (
      await post(page, 'account', {
        action: 'update',
        version: user.version,
        displayName: user.displayName,
        email: 'synthetic-admin@example.invalid',
      })
    ).status(),
  ).toBe(200);
  await settings(page, 'E-Mail-Benachrichtigungen');
  const view = page.getByRole('dialog');
  await expect(view).toContainText('synthetic-admin@example.invalid');
  await view
    .getByLabel('Persönliche E-Mail-Benachrichtigungen aktivieren', {
      exact: true,
    })
    .check();
  await view
    .getByLabel('Bestandsänderungen per E-Mail', { exact: true })
    .check();
  await view
    .getByRole('button', {
      name: 'E-Mail-Einstellungen speichern',
      exact: true,
    })
    .click();
  await expect(view.getByRole('status')).toContainText('gespeichert');
  await view
    .getByRole('button', {
      name: 'Gespeicherte Einstellungen und Zieladresse bestätigen',
      exact: true,
    })
    .click();
  await expect(view).toContainText(
    'Aktuelle Adresse und Einstellungen sind bestätigt.',
  );
  await screenshotPair(page, 'personal-confirmed', 'v100-m4');
  await view
    .getByRole('heading', {
      name: 'Persönliche E-Mail-Benachrichtigungen',
      exact: true,
    })
    .scrollIntoViewIfNeeded();
  await screenshotPair(page, 'personal-target', 'v100-m4');
  await view.getByRole('button', { name: 'SMTP', exact: true }).click();
  await expect(
    view.getByRole('heading', { name: 'SMTP und Versandstatus', exact: true }),
  ).toBeVisible();
  await screenshotPair(page, 'smtp-initial', 'v100-m4');
  await view
    .getByRole('combobox', { name: /^TLS-Modus/ })
    .scrollIntoViewIfNeeded();
  await screenshotPair(page, 'smtp-connection', 'v100-m4');
  await view.getByLabel('SMTP-Host', { exact: true }).fill('localhost');
  await view.getByLabel('Benutzername', { exact: true }).fill('synthetic');
  await view
    .getByLabel('SMTP-Passwort', { exact: true })
    .fill('Synthetic local test password');
  await view
    .getByLabel('Absenderadresse', { exact: true })
    .fill('sender@example.invalid');
  await view
    .getByRole('button', { name: 'Konfiguration speichern', exact: true })
    .click();
  await expect(view.getByRole('status')).toContainText(
    'Versand bleibt pausiert',
  );
  await expect(view.getByLabel('SMTP-Passwort', { exact: true })).toHaveValue(
    '',
  );
  const config = await (
    await page.request.get('/api/standalone/smtp', {
      headers: await identityHeaders(page),
    })
  ).json();
  expect(config.config.enabled).toBe(false);
  expect(config.config.passwordConfigured).toBe(true);
  expect(JSON.stringify(config)).not.toMatch(
    /Synthetic local test password|ciphertext|password_cipher/,
  );
  await screenshotPair(page, 'smtp-saved', 'v100-m4');
  const scroll = await view.evaluate((el) => ({
    width: el.clientWidth,
    scroll: el.scrollWidth,
  }));
  expect(scroll.scroll).toBeLessThanOrEqual(scroll.width + 1);
  // No verify or testmail action: browser evidence must not connect externally.
});
test('M4 APIs preserve Origin, CSRF, strict DTO and normal-user isolation', async ({
  page,
}) => {
  await login(page);
  const headers = await identityHeaders(page);
  for (const path of [
    'smtp',
    'smtp-verify',
    'smtp-test',
    'mail-control',
    'mail-profile',
    'mail-confirm',
  ]) {
    expect(
      (
        await page.request.post('/api/standalone/' + path, {
          headers: { ...headers, Origin: 'https://evil.invalid' },
          data: {},
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post('/api/standalone/' + path, {
          headers: {
            ...headers,
            Origin: 'http://localhost:4273',
            'X-CSRF-Token': 'wrong',
          },
          data: {},
        })
      ).status(),
    ).toBe(403);
  }
  expect(
    (
      await post(page, 'smtp-test', {
        requestId: crypto.randomUUID(),
        to: 'other@example.invalid',
      })
    ).status(),
  ).toBe(400);
  await page.getByRole('button', { name: 'Abmelden', exact: true }).click();
  await resetFixtureLoginBudget();
  await login(page, 'synthetic-user', 'Synthetic user password');
  await settings(page, 'E-Mail-Benachrichtigungen');
  await expect(
    page.getByRole('button', { name: 'SMTP', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByLabel('Backup fehlgeschlagen per E-Mail', { exact: true }),
  ).toHaveCount(0);
  const own = await identityHeaders(page);
  for (const path of ['smtp', 'smtp-verify', 'smtp-test', 'mail-control'])
    expect(
      (
        await page.request.get('/api/standalone/' + path, { headers: own })
      ).status(),
    ).toBe(403);
  const prefs = await (
    await page.request.get('/api/standalone/mail-profile', { headers: own })
  ).json();
  expect(
    (
      await post(page, 'mail-profile', {
        revision: prefs.revision,
        enabled: true,
        events: { backupFailure: true },
        frequency: 'daily',
        time: '08:00',
        timezone: 'Europe/Berlin',
        weekday: 1,
      })
    ).status(),
  ).toBe(403);
});
for (const endpoint of ['smtp', 'mail-profile'])
  test(`M4 delayed ${endpoint} response is discarded on account switch`, async ({
    page,
    context,
  }) => {
    await login(page);
    let captured!: () => void, release!: () => void;
    const held = new Promise<void>((resolve) => {
        captured = resolve;
      }),
      resume = new Promise<void>((resolve) => {
        release = resolve;
      });
    await page.route('**/api/standalone/' + endpoint, async (route) => {
      const response = await route.fetch();
      captured();
      await resume;
      await route.fulfill({ response }).catch(() => {});
    });
    await settings(
      page,
      endpoint === 'smtp' ? 'SMTP' : 'E-Mail-Benachrichtigungen',
    );
    await held;
    const other = await context.newPage();
    await other.goto('/');
    await other.locator('form[action="/logout"] button').click();
    await expect(page).toHaveURL(/\/login$/);
    await resetFixtureLoginBudget();
    await login(other, 'synthetic-user', 'Synthetic user password');
    release();
    await expect(
      page.getByRole('heading', {
        name: 'SMTP und Versandstatus',
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('heading', {
        name: 'Persönliche E-Mail-Benachrichtigungen',
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(other.locator('body')).not.toContainText(
      'Synthetic local test password',
    );
  });
