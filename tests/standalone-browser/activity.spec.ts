import { test, expect, type Page } from '@playwright/test';
import { resetFixtureLoginBudget, identityHeaders } from './auth';
import { screenshotPair } from './screenshots';
import { seedActivityUx } from '../standalone/activity-ux-fixture.mts';
import { Database } from '../../src/lib/server/database/database';
import { tmpdir } from 'node:os';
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
test('M3 UX compact journal, keyboard, back navigation and representative screenshots', async ({
  page,
}, info) => {
  let requests = 0;
  page.on('request', (r) => {
    if (r.url().includes('/api/standalone/history')) requests++;
  });
  await login(page);
  const db = new Database(process.env.GF_TEST_RUNTIME_URL!, 4, {
    schemaVersion: 8,
  });
  try {
    await seedActivityUx(db, tmpdir());
  } finally {
    await db.close();
  }
  await page.getByLabel('Suche', { exact: true }).fill('Browser');
  await open(page);
  const view = page.getByRole('dialog'),
    rows = view.getByRole('article');
  await expect(rows.first()).toBeVisible();
  await expect(view.locator('details[open]')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Filter', exact: true }),
  ).toHaveAttribute('aria-expanded', 'false');
  await expect(
    page.getByLabel('Produkt / Objekt', { exact: true }),
  ).toHaveCount(0);
  expect(requests).toBe(1);
  await expect(view).toContainText('Haferflocken');
  await expect(view).toContainText('Verbraucht');
  await expect(view).toContainText('Produkt bearbeitet');
  await expect(view).toContainText('Vollmilch');
  await expect(rows.first()).toContainText('+500');
  const consume = rows
    .filter({ hasText: 'Reis' })
    .filter({ hasText: 'Verbraucht' })
    .first();
  await expect(consume).toContainText('−125,25');
  await expect(rows.first().locator('.activity-quantity')).toHaveText('+500 g');
  await expect(consume.locator('.activity-quantity')).toHaveText('−125,25 g');
  expect(
    await consume.locator('.activity-quantity').evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    }),
  ).toBe(1);
  const visible = await rows.evaluateAll(
    (nodes) =>
      nodes.filter((n) => {
        const r = n.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight;
      }).length,
  );
  expect(visible).toBeGreaterThanOrEqual(4);
  await view.evaluate((el) => {
    el.scrollTop = 0;
  });
  await screenshotPair(page, 'compact', 'v100-m3-polish');
  const expanded = info.project.name === 'desktop' ? rows.first() : consume;
  await expanded.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(expanded.locator('details')).toHaveAttribute('open', '');
  expect(requests).toBe(1);
  await expect(expanded).not.toContainText('Fachwert');
  await expect(expanded).not.toContainText('Nicht erfasst →');
  await expect(expanded.locator('.activity-details')).not.toContainText(
    'Gramm → Gramm',
  );
  await expect(expanded.locator('.activity-details')).not.toContainText(
    '-125.25',
  );
  await expect(expanded.locator('.activity-details')).toContainText(
    info.project.name === 'desktop' ? '500 g' : '−125,25 g',
  );
  const pair = expanded.locator('.activity-values > div').first();
  expect(
    await pair.evaluate(
      (el) =>
        el.querySelector('dd')!.getBoundingClientRect().left >
        el.querySelector('dt')!.getBoundingClientRect().left,
    ),
  ).toBe(true);
  await view.evaluate((el) => {
    el.scrollTop = 0;
  });
  await screenshotPair(page, 'expanded', 'v100-m3-polish');
  await expanded.locator('summary').focus();
  await page.keyboard.press('Space');
  await expect(expanded.locator('details')).not.toHaveAttribute('open');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await expect(page.getByLabel('Von', { exact: true })).toHaveAttribute(
    'lang',
    'de-DE',
  );
  expect(await page.evaluate(() => navigator.language)).toBe('de-DE');
  await view.evaluate((el) => {
    el.scrollTop = 0;
  });
  await screenshotPair(page, 'filters', 'v100-m3-polish');
  if (info.project.name === 'mobile') {
    const original = page.viewportSize()!;
    const from = await page.getByLabel('Von', { exact: true }).boundingBox();
    const until = await page
      .getByLabel('Bis einschließlich', { exact: true })
      .boundingBox();
    expect(Math.abs(from!.y - until!.y)).toBeLessThan(2);
    await page.setViewportSize({ width: original.width, height: 400 });
    await page.getByLabel('Produkt / Objekt', { exact: true }).focus();
    await page
      .getByRole('button', { name: 'Filter anwenden / Neu laden', exact: true })
      .scrollIntoViewIfNeeded();
    await expect(
      page.getByRole('button', {
        name: 'Filter anwenden / Neu laden',
        exact: true,
      }),
    ).toBeInViewport();
    await expect(
      page.getByRole('button', { name: 'Filter zurücksetzen', exact: true }),
    ).toBeInViewport();
    expect(await view.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await page.setViewportSize(original);
  }
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const finish = rows.filter({ hasText: 'Einkauf abgeschlossen' }).first();
  await finish.locator('summary').click();
  await expect(finish).toContainText('3 von 55');
  await finish
    .getByRole('button', { name: 'Weitere Änderungen anzeigen' })
    .click();
  await expect(finish).toContainText('50 von 55');
  await finish
    .getByRole('button', { name: 'Weitere Änderungen anzeigen' })
    .click();
  await expect(finish.locator('.activity-change')).toHaveCount(55);
  await expect(finish).toContainText('Vorratsposten 55');
  expect(await finish.locator('.activity-change h4').allTextContents()).toEqual(
    expect.arrayContaining(['Vorratsposten 01', 'Vorratsposten 55']),
  );
  await page
    .getByRole('button', { name: 'Zurück zur vorherigen Ansicht' })
    .click();
  await expect(view).toHaveCount(0);
  await expect(page.getByLabel('Suche', { exact: true })).toHaveValue(
    'Browser',
  );
  await expect(
    page.getByRole('button', { name: 'Einstellungen', exact: true }),
  ).toBeFocused();
});

test('M3 UX narrow viewport and long names keep the header and disclosures accessible', async ({
  page,
}) => {
  await login(page);
  await add(page, 'Langer synthetischer Einkaufsartikel '.repeat(5));
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  const view = page.getByRole('dialog');
  await expect(view.getByRole('article').first()).toBeVisible();
  expect(await view.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page
    .getByLabel('Produkt / Objekt', { exact: true })
    .fill('Langnamen-Test');
  await page
    .getByRole('button', { name: 'Filter anwenden / Neu laden', exact: true })
    .click();
  await expect(view).toContainText('Synthetischer Langnamen-Test');
  expect(await view.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await view.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(
    page.getByRole('button', { name: 'Zurück zur vorherigen Ansicht' }),
  ).toBeInViewport();
  await expect(
    page.getByRole('button', { name: 'Filter', exact: true }),
  ).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
});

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
  await expect(article).toContainText('Freier Einkaufsartikel');
  await expect(article).toContainText('Noch nicht gekauft');
  await expect(article).not.toContainText('→ free');
  await screenshotPair(page, 'journal', 'v100-m3');
  const own = await (
    await page.request.get('/api/standalone/account', {
      headers: await identityHeaders(page),
    })
  ).json();
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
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
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page
    .getByLabel('Produkt / Objekt', { exact: true })
    .fill('Synthetic impossible journal prefix');
  await page
    .getByRole('button', { name: 'Historie aktualisieren', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Historie aktualisieren', exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Filter', exact: true }),
  ).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('dialog').getByRole('article')).toHaveCount(1);
  await expect(page.getByLabel('Aktive Filter', { exact: true })).toContainText(
    text,
  );
  await expect(
    page.getByLabel('Aktive Filter', { exact: true }),
  ).not.toContainText('Synthetic impossible');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page
    .getByLabel('Produkt / Objekt', { exact: true })
    .fill('Synthetic impossible journal prefix');
  await page
    .getByRole('button', { name: 'Filter anwenden / Neu laden', exact: true })
    .click();
  await expect(
    page.getByText('Keine Aktivitäten für diese Auswahl.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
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
  const keys = await page
    .getByRole('dialog')
    .getByRole('article')
    .evaluateAll((nodes) =>
      nodes.map((n) => n.getAttribute('data-activity-key')),
    );
  expect(new Set(keys).size).toBe(keys.length);
  await expect(
    page.getByRole('dialog').getByRole('article').filter({ hasText: fresh }),
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Historie aktualisieren', exact: true })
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
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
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
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('combobox', { name: /^Bereich/ }).selectOption('admin');
  await page
    .getByRole('button', { name: 'Filter anwenden / Neu laden', exact: true })
    .click();
  await expect(
    page.getByRole('dialog').getByRole('article').first(),
  ).toBeVisible();
  await page.getByRole('dialog').evaluate((el) => {
    el.scrollTop = 0;
  });
  await screenshotPair(page, 'administrative', 'v100-m3-polish');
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
  await admin.getByRole('button', { name: 'Filter', exact: true }).click();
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
