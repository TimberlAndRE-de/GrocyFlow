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
}
async function adminRequest(page: Page, payload: unknown) {
  const response = await page.request.post('/api/standalone/users', {
    headers: {
      ...(await identityHeaders(page)),
      Origin: 'http://localhost:4273',
    },
    data: payload,
  });
  expect(response.status()).toBe(200);
  return response.json();
}
test('M2 admin creates account, forced password change, profile and device-independent preferences', async ({
  page,
  browser,
}, info) => {
  const username = `m2.${info.project.name}.${Date.now()}`,
    temp = 'Synthetic temporary password',
    permanent = 'Synthetic permanent password';
  await login(page);
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Benutzerverwaltung', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Benutzer anlegen', exact: true })
    .click();
  await page.getByLabel('Benutzername', { exact: true }).fill(username);
  await page.getByLabel('Anzeigename', { exact: true }).fill('M2 Testperson');
  await page
    .getByLabel('E-Mail-Adresse (optional)', { exact: true })
    .fill('synthetic@example.invalid');
  await page.getByLabel('Temporäres Passwort', { exact: true }).fill(temp);
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(
    page.getByText(`M2 Testperson · ${username}`, { exact: true }),
  ).toBeVisible();
  await screenshotPair(page, 'users', 'v100-m2');
  const userContext = await browser.newContext({
      baseURL: 'http://localhost:4273',
      viewport: page.viewportSize()!,
      isMobile: info.project.name === 'mobile',
      hasTouch: info.project.name === 'mobile',
    }),
    user = await userContext.newPage();
  await resetFixtureLoginBudget();
  await login(user, username, temp);
  await expect(user).toHaveURL(/\/password$/);
  await user.getByLabel('Aktuelles Passwort').fill(temp);
  await user.getByLabel('Neues Passwort', { exact: true }).fill(permanent);
  await user
    .getByLabel('Neues Passwort wiederholen', { exact: true })
    .fill(permanent);
  await user
    .getByRole('button', { name: 'Passwort speichern', exact: true })
    .click();
  await expect(user).toHaveURL(/\/login$/);
  await resetFixtureLoginBudget();
  await login(user, username, permanent);
  await expect(
    user.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  let diagnostics = 0;
  user.on('request', (r) => {
    if (r.url().includes('/diagnostics')) diagnostics++;
  });
  await user
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await expect(
    user.getByRole('button', { name: 'Benutzerverwaltung', exact: true }),
  ).toHaveCount(0);
  await expect(
    user.getByRole('button', { name: 'Datensicherung', exact: true }),
  ).toHaveCount(0);
  await user.getByRole('button', { name: 'Mein Profil', exact: true }).click();
  await expect(user.getByLabel('Benutzername', { exact: true })).toBeDisabled();
  await user.getByLabel('Anzeigename', { exact: true }).fill('Änne 🍎');
  await user.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(user.getByText('Gespeichert.', { exact: true })).toBeVisible();
  await screenshotPair(user, 'profile', 'v100-m2');
  await user
    .getByRole('button', { name: 'Persönliche Einstellungen', exact: true })
    .click();
  await user
    .getByRole('combobox', { name: /^Farbschema/ })
    .selectOption('dark');
  await expect(user.locator('html')).toHaveClass(/dark/);
  await expect(user.getByLabel('Scanner-Ton', { exact: true })).toBeEnabled();
  await user.getByLabel('Scanner-Ton', { exact: true }).uncheck();
  await expect(
    user.getByLabel('Scanner-Vibration', { exact: true }),
  ).toBeEnabled();
  await user.getByLabel('Scanner-Vibration', { exact: true }).uncheck();
  await expect(
    user.getByLabel('Scanner-Vibration', { exact: true }),
  ).toBeEnabled();
  await screenshotPair(user, 'preferences', 'v100-m2');
  expect(diagnostics).toBe(0);
  const deviceContext = await browser.newContext({
      baseURL: 'http://localhost:4273',
    }),
    device = await deviceContext.newPage();
  await resetFixtureLoginBudget();
  await login(device, username, permanent);
  await expect(device.locator('html')).toHaveClass(/dark/);
  await device
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await device
    .getByRole('button', { name: 'Persönliche Einstellungen', exact: true })
    .click();
  await expect(
    device.getByLabel('Scanner-Ton', { exact: true }),
  ).not.toBeChecked();
  await expect(
    device.getByLabel('Scanner-Vibration', { exact: true }),
  ).not.toBeChecked();
  await user
    .getByRole('button', { name: 'Meine Sitzungen', exact: true })
    .click();
  await expect(user.getByText('Diese Sitzung', { exact: false })).toBeVisible();
  await screenshotPair(user, 'sessions', 'v100-m2');
  const headers = await identityHeaders(user);
  const foreign = await user.request.get('/api/standalone/users', { headers });
  expect(foreign.status()).toBe(403);
  const list = await (
    await page.request.get('/api/standalone/users', {
      headers: await identityHeaders(page),
    })
  ).json();
  const account = list.find(
    (u: { username: string }) => u.username === username,
  );
  await adminRequest(page, {
    action: 'update',
    id: account.id,
    version: account.version,
    displayName: account.displayName,
    email: account.email,
    role: 'user',
    active: false,
  });
  expect(
    (await user.request.get('/api/standalone/account', { headers })).status(),
  ).toBe(401);
  await user.reload();
  await expect(user).toHaveURL(/\/login$/);
  await userContext.close();
  await deviceContext.close();
});

test('M2 profile APIs require Origin/CSRF, reject foreign identifiers and hide credentials', async ({
  page,
}) => {
  await login(page);
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  const headers = await identityHeaders(page);
  const profile = await (
    await page.request.get('/api/standalone/account', { headers })
  ).json();
  expect(JSON.stringify(profile)).not.toMatch(
    /password_hash|token_hash|sessionHash|csrf|generation/,
  );
  const payload = {
    action: 'update',
    version: profile.version,
    displayName: profile.displayName,
    email: profile.email,
  };
  for (const endpoint of ['account', 'users']) {
    expect(
      (
        await page.request.post('/api/standalone/' + endpoint, {
          headers: { ...headers, Origin: 'https://evil.invalid' },
          data: payload,
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post('/api/standalone/' + endpoint, {
          headers: {
            ...headers,
            Origin: 'http://localhost:4273',
            'X-CSRF-Token': 'wrong',
          },
          data: payload,
        })
      ).status(),
    ).toBe(403);
  }
  expect(
    (
      await page.request.post('/api/standalone/account', {
        headers: { ...headers, Origin: 'http://localhost:4273' },
        data: { ...payload, id: profile.id },
      })
    ).status(),
  ).toBe(400);
  const sessions = await (
    await page.request.get('/api/standalone/sessions', { headers })
  ).json();
  expect(JSON.stringify(sessions)).not.toMatch(
    /token_hash|sessionHash|csrf|generation|context/,
  );
});

test('M2 role downgrade fences existing administrator tabs', async ({
  page,
  browser,
}, info) => {
  await login(page);
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  const username = `m2.admin.${info.project.name}.${Date.now()}`,
    temp = 'Synthetic admin temporary password',
    permanent = 'Synthetic admin permanent password';
  await adminRequest(page, {
    action: 'create',
    username,
    displayName: 'Synthetic temporary admin',
    role: 'admin',
    password: temp,
  });
  const ctx = await browser.newContext({
      baseURL: 'http://localhost:4273',
      viewport: page.viewportSize()!,
    }),
    admin = await ctx.newPage();
  await resetFixtureLoginBudget();
  await login(admin, username, temp);
  await expect(admin).toHaveURL(/\/password$/);
  await admin.getByLabel('Aktuelles Passwort').fill(temp);
  await admin.getByLabel('Neues Passwort', { exact: true }).fill(permanent);
  await admin
    .getByLabel('Neues Passwort wiederholen', { exact: true })
    .fill(permanent);
  await admin
    .getByRole('button', { name: 'Passwort speichern', exact: true })
    .click();
  await resetFixtureLoginBudget();
  await login(admin, username, permanent);
  await expect(
    admin.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  const other = await ctx.newPage();
  await other.goto('/');
  await expect(
    other.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  await admin
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await admin
    .getByRole('button', { name: 'Benutzerverwaltung', exact: true })
    .click();
  await expect(
    admin.getByRole('button', { name: 'Benutzer anlegen', exact: true }),
  ).toBeVisible();
  const list = await (
    await page.request.get('/api/standalone/users', {
      headers: await identityHeaders(page),
    })
  ).json();
  const account = list.find(
    (u: { username: string }) => u.username === username,
  );
  await adminRequest(page, {
    action: 'update',
    id: account.id,
    version: account.version,
    displayName: account.displayName,
    email: account.email,
    role: 'user',
    active: true,
  });
  await admin.getByRole('button', { name: 'Mein Profil', exact: true }).click();
  await expect(admin).toHaveURL(/\/login$/);
  await expect(other).toHaveURL(/\/login$/);
  await expect(
    other.getByText('Synthetic temporary admin', { exact: true }),
  ).toHaveCount(0);
  await ctx.close();
});

test('M2 delayed personal profile response is discarded on account switch', async ({
  page,
  context,
}) => {
  await login(page, 'synthetic-user', 'Synthetic user password');
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  let captured!: () => void, release!: () => void;
  const held = new Promise<void>((r) => (captured = r)),
    resume = new Promise<void>((r) => (release = r));
  await page.route('**/api/standalone/account', async (route) => {
    const response = await route.fetch();
    captured();
    await resume;
    await route.fulfill({ response }).catch(() => {});
  });
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await page.getByRole('button', { name: 'Mein Profil', exact: true }).click();
  await held;
  const other = await context.newPage();
  await other.goto('/');
  await other.locator('form[action="/logout"] button').click();
  await expect(other).toHaveURL(/\/login$/);
  await expect(page).toHaveURL(/\/login$/);
  await resetFixtureLoginBudget();
  await login(other);
  await expect(
    other.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  release();
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole('heading', { name: 'Mein Profil', exact: true }),
  ).toHaveCount(0);
  await expect(other.locator('body')).not.toContainText('Synthetic User');
});

test('M2 unconfirmed account changes never show success or retry automatically', async ({
  page,
}) => {
  await login(page);
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await page.getByRole('button', { name: 'Mein Profil', exact: true }).click();
  await expect(page.getByLabel('Anzeigename', { exact: true })).toBeVisible();
  let requests = 0;
  await page.route('**/api/standalone/account', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    requests++;
    await route.fulfill({
      status: 503,
      headers: {
        'Content-Type': 'application/json',
        'X-GrocyFlow-Context': route.request().headers()['x-grocyflow-context'],
      },
      body: JSON.stringify({
        status: 'rejected',
        message: 'Synthetic account change not confirmed',
      }),
    });
  });
  await page
    .getByLabel('Anzeigename', { exact: true })
    .fill('Unconfirmed synthetic name');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Synthetic account change not confirmed',
  );
  await expect(page.getByText('Gespeichert.', { exact: true })).toHaveCount(0);
  expect(requests).toBe(1);
  const own = await (
    await page.request.get('/api/standalone/account', {
      headers: await identityHeaders(page),
    })
  ).json();
  expect(own.displayName).not.toBe('Unconfirmed synthetic name');
});
