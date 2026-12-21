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
async function open(page: Page) {
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Aktivitätshistorie', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Aktivitätshistorie', exact: true }),
  ).toBeVisible();
}
async function add(page: Page, text: string) {
  const commandId = crypto.randomUUID();
  const r = await page.request.post('/api/standalone/command', {
    headers: {
      ...(await identityHeaders(page)),
      Origin: 'http://localhost:4273',
    },
    data: {
      protocol: 1,
      commandId,
      epoch: process.env.GF_BROWSER_EPOCH,
      action: 'shopping.text',
      payload: { text },
    },
  });
  expect(r.status()).toBe(200);
  return commandId;
}
test('M3 history is lazy, readable, filtered, paginated and supports both themes', async ({
  page,
}, info) => {
  let requests = 0;
  page.on('request', (r) => {
    if (r.url().includes('/api/standalone/history')) requests++;
  });
  await login(page);
  expect(requests).toBe(0);
  const text = `Synthetic journal basket ${info.project.name} ${Date.now()}`,
    command = await add(page, text);
  await open(page);
  const article = page
    .getByRole('dialog')
    .getByRole('article')
    .filter({ hasText: text });
  await expect(article).toBeVisible();
  await expect(article).toContainText('Einkaufsartikel hinzugefügt');
  await expect(article).not.toContainText(command);
  await article.locator('summary').first().click();
  await screenshotPair(page, 'journal', 'v100-m3');
  const own = await (
    await page.request.get('/api/standalone/account', {
      headers: await identityHeaders(page),
    })
  ).json();
  await page.getByRole('combobox', { name: /^Benutzer/ }).selectOption(own.id);
  await page
    .getByRole('combobox', { name: /^Aktion/ })
    .selectOption('shopping.text');
  await page.getByLabel('Produkt / Objekt', { exact: true }).fill(text);
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Berlin',
  }).format(new Date());
  await page.getByLabel('Von', { exact: true }).fill(today);
  await page.getByLabel('Bis einschließlich', { exact: true }).fill(today);
  await page
    .getByRole('button', { name: 'Filter anwenden / Neu laden', exact: true })
    .click();
  await expect(page.getByRole('dialog').getByRole('article')).toHaveCount(1);
  await screenshotPair(page, 'filtered', 'v100-m3');
  await page
    .getByLabel('Produkt / Objekt', { exact: true })
    .fill('Synthetic impossible journal prefix');
  await page
    .getByRole('button', { name: 'Filter anwenden / Neu laden', exact: true })
    .click();
  await expect(
    page.getByText('Keine Aktivitäten für diese Auswahl.', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Filter zurücksetzen', exact: true })
    .click();
  await expect(
    page.getByRole('dialog').getByRole('article').first(),
  ).toBeVisible();
  const before = await page.getByRole('dialog').getByRole('article').count(),
    fresh = `Synthetic late activity ${Date.now()}`;
  await add(page, fresh);
  await page
    .getByRole('button', { name: 'Weitere Aktivitäten laden', exact: true })
    .click();
  await expect
    .poll(() => page.getByRole('dialog').getByRole('article').count())
    .toBeGreaterThan(before);
  await expect(
    page.getByRole('dialog').getByRole('article').filter({ hasText: fresh }),
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Filter anwenden / Neu laden', exact: true })
    .click();
  await expect(
    page.getByRole('dialog').getByRole('article').filter({ hasText: fresh }),
  ).toBeVisible();
});
test('M3 normal users see household activity but no administrative events or private credentials', async ({
  page,
}) => {
  await login(page, 'synthetic-user', 'Synthetic user password');
  await open(page);
  await expect(
    page.getByRole('dialog').getByRole('article').first(),
  ).toBeVisible();
  await expect(page.getByRole('combobox', { name: /^Bereich/ })).toHaveCount(0);
  const headers = await identityHeaders(page),
    forbidden = await page.request.get('/api/standalone/history?scope=admin', {
      headers,
    });
  expect(forbidden.status()).toBe(403);
  const allowed = await page.request.get('/api/standalone/history', {
    headers,
  });
  expect(allowed.status()).toBe(200);
  const body = await allowed.json();
  expect(
    body.items.every(
      (r: { action: string }) =>
        !r.action.startsWith('admin.') && !r.action.startsWith('security.'),
    ),
  ).toBe(true);
  expect(JSON.stringify(body)).not.toMatch(
    /password_hash|argon2|token_hash|csrf|synthetic@example.invalid/,
  );
  const post = await page.request.post('/api/standalone/history', {
    headers: { ...headers, Origin: 'http://localhost:4273' },
    data: { action: 'delete' },
  });
  expect(post.status()).toBe(404);
});
test('M3 administrative history is a separate protected view', async ({
  page,
}) => {
  await login(page);
  await open(page);
  await page.getByRole('combobox', { name: /^Bereich/ }).selectOption('admin');
  await page
    .getByRole('button', { name: 'Filter anwenden / Neu laden', exact: true })
    .click();
  await expect(
    page.getByRole('dialog').getByRole('article').first(),
  ).toBeVisible();
  await screenshotPair(page, 'administrative', 'v100-m3');
  const response = await page.request.get(
    '/api/standalone/history?scope=admin',
    { headers: await identityHeaders(page) },
  );
  expect(response.status()).toBe(200);
  const data = await response.json();
  expect(
    data.items.every((r: { action: string }) =>
      /^(admin|security)\./.test(r.action),
    ),
  ).toBe(true);
  expect(JSON.stringify(data)).not.toMatch(
    /password_hash|argon2|token_hash|csrf/,
  );
});
test('M3 delayed journal response is discarded after an account switch', async ({
  page,
  context,
}) => {
  await login(page);
  let captured!: () => void, release!: () => void;
  const held = new Promise<void>((r) => (captured = r)),
    resume = new Promise<void>((r) => (release = r));
  await page.route('**/api/standalone/history?*', async (route) => {
    const response = await route.fetch();
    captured();
    await resume;
    await route.fulfill({ response }).catch(() => {});
  });
  await open(page);
  await held;
  const other = await context.newPage();
  await other.goto('/');
  await other.locator('form[action="/logout"] button').click();
  await expect(other).toHaveURL(/\/login$/);
  await expect(page).toHaveURL(/\/login$/);
  await resetFixtureLoginBudget();
  await login(other, 'synthetic-user', 'Synthetic user password');
  release();
  await expect(
    page.getByRole('heading', { name: 'Aktivitätshistorie', exact: true }),
  ).toHaveCount(0);
  await expect(
    other.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
});

test('M3 revoked administrator discards an outstanding private history response', async ({
  page,
  browser,
}, info) => {
  await login(page);
  const username = `journal.admin.${info.project.name}.${Date.now()}`,
    temp = 'Synthetic journal temporary password',
    permanent = 'Synthetic journal permanent password';
  const rootHeaders = {
    ...(await identityHeaders(page)),
    Origin: 'http://localhost:4273',
  };
  const created = await page.request.post('/api/standalone/users', {
    headers: rootHeaders,
    data: {
      action: 'create',
      username,
      displayName: 'Synthetic journal administrator',
      role: 'admin',
      password: temp,
    },
  });
  expect(created.status()).toBe(200);
  const target = await created.json();
  const ctx = await browser.newContext({
      baseURL: 'http://localhost:4273',
      viewport: page.viewportSize()!,
    }),
    admin = await ctx.newPage();
  await admin.clock.install();
  await admin.goto('/login');
  await admin.getByLabel('Benutzername').fill(username);
  await admin.getByLabel('Passwort', { exact: true }).fill(temp);
  await admin.getByRole('button', { name: 'Anmelden', exact: true }).click();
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
  await open(admin);
  await expect(admin.getByRole('article').first()).toBeVisible();
  await admin.getByRole('combobox', { name: /^Bereich/ }).selectOption('admin');
  let captured!: () => void, release!: () => void;
  const held = new Promise<void>((r) => (captured = r)),
    resume = new Promise<void>((r) => (release = r));
  await admin.route('**/api/standalone/history?*', async (route) => {
    const response = await route.fetch();
    captured();
    await resume;
    await route.fulfill({ response }).catch(() => {});
  });
  await admin
    .getByRole('button', { name: 'Filter anwenden / Neu laden', exact: true })
    .click();
  await held;
  const list = await (
      await page.request.get('/api/standalone/users', { headers: rootHeaders })
    ).json(),
    current = list.find((u: { id: string }) => u.id === target.id);
  const changed = await page.request.post('/api/standalone/users', {
    headers: rootHeaders,
    data: {
      action: 'update',
      id: target.id,
      version: current.version,
      displayName: current.displayName,
      email: null,
      role: 'user',
      active: true,
    },
  });
  expect(changed.status()).toBe(200);
  await admin.bringToFront();
  await admin.clock.fastForward(31000);
  await expect(admin).toHaveURL(/\/login$/);
  release();
  await expect(
    admin.getByRole('heading', { name: 'Aktivitätshistorie', exact: true }),
  ).toHaveCount(0);
  await ctx.close();
});
