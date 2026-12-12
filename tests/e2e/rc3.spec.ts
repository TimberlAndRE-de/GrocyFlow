import { test, expect, type Page } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
async function login(page: Page) {
  await page.goto('/login');
  await page
    .getByLabel('Passwort', { exact: true })
    .fill('test-household-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(
    page.getByRole('tab', { name: 'Einkaufsliste', exact: true }),
  ).toBeVisible();
}
async function command(page: Page, body: Record<string, unknown>) {
  const op = await (await page.request.get('/api/operation')).json();
  const r = await page.request.post('/api/shopping', {
    headers: { Origin: 'http://localhost:4173' },
    data: { ...body, ...op },
  });
  expect(r.ok()).toBe(true);
  return r.json();
}
async function free(page: Page) {
  const name = 'RC3 Browser ' + randomUUID();
  await command(page, { action: 'free', text: name });
  await page.reload();
  await page.getByRole('tab', { name: 'Einkaufsliste', exact: true }).click();
  return {
    name,
    article: page
      .locator('article')
      .filter({ has: page.getByRole('heading', { name, exact: true }) }),
  };
}
test('optimistic checks stay responsive, coalesce rapid intent and preserve stock/images', async ({
  page,
}) => {
  await login(page);
  const { article, name } = await free(page);
  await page.waitForLoadState('networkidle');
  const refreshes: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/stock') || r.url().includes('/api/pictures/'))
      refreshes.push(r.url());
  });
  let releaseFirst!: () => void;
  const firstAck = new Promise<void>((r) => {
    releaseFirst = r;
  });
  const sent: boolean[] = [];
  await page.route('**/api/shopping', async (route) => {
    if (
      route.request().method() === 'POST' &&
      route.request().postDataJSON().action === 'check'
    ) {
      sent.push(route.request().postDataJSON().done);
      const response = await route.fetch();
      if (sent.length === 1) await firstAck;
      await route.fulfill({ response });
    } else await route.continue();
  });
  await page.evaluate(() => {
    const state = window as unknown as { rc3VisibleMs: number };
    document.addEventListener(
      'change',
      () => {
        const t = performance.now();
        requestAnimationFrame(() => {
          state.rc3VisibleMs = performance.now() - t;
        });
      },
      { once: true, capture: true },
    );
  });
  await article.getByRole('checkbox').check();
  await expect(article.getByRole('checkbox')).toBeChecked();
  await expect(article).toContainText('Wird gespeichert');
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { rc3VisibleMs: number }).rc3VisibleMs,
      ),
    )
    .toBeLessThan(200);
  await page.screenshot({
    path: `test-results/rc3-pending-${test.info().project.name}-light.png`,
    fullPage: true,
  });
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page.screenshot({
    path: `test-results/rc3-pending-${test.info().project.name}-dark.png`,
    fullPage: true,
  });
  await expect.poll(() => sent.length).toBe(1);
  await article.getByRole('checkbox').uncheck();
  releaseFirst();
  await expect(article.getByRole('checkbox')).not.toBeChecked();
  await expect(article.getByRole('status')).toHaveCount(0, { timeout: 10000 });
  expect(sent).toEqual([true, false]);
  expect(refreshes).toEqual([]);
  const shop = await (await page.request.get('/api/shopping')).json();
  expect(shop.items.find((i: { name: string }) => i.name === name).done).toBe(
    false,
  );
  const ms = await page.evaluate(
    () => (window as unknown as { rc3VisibleMs: number }).rc3VisibleMs,
  );
  console.log(
    JSON.stringify({
      rc3_checkbox_visible_ms: ms,
      project: test.info().project.name,
    }),
  );
});
test('failed optimistic check rolls back and reconciles without another booking', async ({
  page,
}) => {
  await login(page);
  const { article } = await free(page);
  let writes = 0;
  await page.route('**/api/shopping', async (route) => {
    if (route.request().method() === 'POST') {
      writes++;
      await new Promise((r) => setTimeout(r, 400));
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'RC3 controlled rejection' }),
      });
    } else await route.continue();
  });
  await article.getByRole('checkbox').check();
  await expect(article).toContainText('Wird gespeichert');
  await expect(
    page.getByText('RC3 controlled rejection', { exact: true }),
  ).toBeVisible();
  await expect(article.getByRole('checkbox')).not.toBeChecked();
  await expect(article.getByRole('status')).toHaveCount(0);
  expect(writes).toBe(1);
});
test('populated RC2 metadata migrates on first keyboard check and keeps legacy UF', async ({
  page,
}) => {
  const name = 'RC3 Legacy ' + randomUUID(),
    note = 'GFR3_' + randomUUID();
  const headers = { 'GROCY-API-KEY': 'integration-key' };
  const created = await page.request.post(
    'http://127.0.0.1:4174/api/objects/shopping_list',
    {
      headers,
      data: {
        shopping_list_id: '1',
        product_id: null,
        qu_id: null,
        amount: 1,
        done: 0,
        note,
      },
    },
  );
  expect(created.ok()).toBe(true);
  const id = String((await created.json()).created_object_id);
  const data = Buffer.from(
    JSON.stringify({
      v: 3,
      kind: 'free',
      text: name,
      revision: randomUUID(),
      manual: 0,
      unknown: 0,
      expectedAmount: 1,
      expectedDone: 0,
      expectedNote: note,
      scope: { row: id, list: '1', product: '' },
    }),
  ).toString('base64url');
  const signed =
    data +
    '.' +
    createHmac('sha256', 'integration-metadata-secret-at-least-32-characters')
      .update(data)
      .digest('hex');
  expect(
    (
      await page.request.put(
        'http://127.0.0.1:4174/api/userfields/shopping_list/' + id,
        {
          headers,
          data: { grocyflow_v3_state: signed, unrelated: 'retained' },
        },
      )
    ).ok(),
  ).toBe(true);
  await login(page);
  await page.getByRole('tab', { name: 'Einkaufsliste', exact: true }).click();
  const article = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
  await article.getByRole('checkbox').focus();
  await page.keyboard.press('Space');
  await expect(article.getByRole('checkbox')).toBeChecked();
  await expect(article.getByRole('checkbox')).toBeFocused();
  await expect(article.getByRole('status')).toHaveCount(0);
  await expect(page.getByText('Gespeichert.', { exact: true })).toBeVisible();
  const native = await (
    await page.request.get(
      'http://127.0.0.1:4174/api/objects/shopping_list/' + id,
      { headers },
    )
  ).json();
  expect(native.note).toMatch(/^GFS4_/);
  expect(native.userfields.grocyflow_v3_state).toBe(signed);
  expect(native.userfields.unrelated).toBe('retained');
});

test('first automatic-row check transfers keyboard focus and latest rapid intent to native ID', async ({
  page,
}) => {
  await login(page);
  const name = 'RC3 automatic keyboard ' + randomUUID();
  const token = await (await page.request.get('/api/operation')).json();
  const created = await page.request.post('/api/types', {
    headers: { Origin: 'http://localhost:4173' },
    data: { ...token, action: 'create', name, unit: '2', minimum: 1 },
  });
  expect(created.ok()).toBe(true);
  const parent = String((await created.json()).id);
  await page.reload();
  await page.getByRole('tab', { name: 'Einkaufsliste', exact: true }).click();
  const article = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const sent: { id: string; done: boolean }[] = [];
  await page.route('**/api/shopping', async (route) => {
    if (
      route.request().method() === 'POST' &&
      route.request().postDataJSON().action === 'check'
    ) {
      const body = route.request().postDataJSON();
      sent.push({ id: body.id, done: body.done });
      const response = await route.fetch();
      if (sent.length === 1) await gate;
      await route.fulfill({ response });
    } else await route.continue();
  });
  await article.getByRole('checkbox').focus();
  await page.keyboard.press('Space');
  await expect(article.getByRole('checkbox')).toBeChecked();
  await expect(article.getByRole('checkbox')).toBeFocused();
  await expect.poll(() => sent.length).toBe(1);
  await page.keyboard.press('Space');
  await expect(article.getByRole('checkbox')).not.toBeChecked();
  release();
  await expect(article.getByRole('status')).toHaveCount(0, { timeout: 10000 });
  await expect(article.getByRole('checkbox')).toBeFocused();
  expect(sent).toHaveLength(2);
  expect(sent[0]).toEqual({ id: 'type-' + parent, done: true });
  expect(sent[1].id).toMatch(/^\d+$/);
  expect(sent[1].done).toBe(false);
  const current = await (await page.request.get('/api/shopping')).json();
  expect(
    current.items.find((i: { productId: string }) => i.productId === parent)
      .done,
  ).toBe(false);
});
