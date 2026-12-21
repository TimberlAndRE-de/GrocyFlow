import { resetFixtureLoginBudget } from './auth';
import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { householdDay } from '../../src/lib/household-day';
import { addDay, scheduledAt } from '../../src/lib/backup-schedule';
import { screenshotPair } from './screenshots';
const base = 'http://localhost:4273';
async function login(page: Page) {
  await resetFixtureLoginBudget();
  await page.goto('/login');
  await page.getByLabel('Benutzername').fill('synthetic-admin');
  await page
    .getByLabel('Passwort', { exact: true })
    .fill('synthetic-m4-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
  await page.context().setExtraHTTPHeaders(
    await page.evaluate(() => ({
      'X-GrocyFlow-Context': document
        .querySelector('form[action="/logout"]')!
        .getAttribute('data-session-context')!,
      'X-CSRF-Token': (
        document.querySelector(
          'form[action="/logout"] input[name="csrf"]',
        ) as HTMLInputElement
      ).value,
      'X-GrocyFlow-Protocol': '2',
    })),
  );
}
async function command(page: Page, action: string, payload: unknown) {
  if (process.env.GF_PG_DISPOSABLE !== '1' || !process.env.GF_BROWSER_EPOCH)
    throw Error('Disposable browser fixture required');
  const r = await page.request.post('/api/standalone/command', {
    headers: { Origin: base },
    data: {
      protocol: 1,
      commandId: randomUUID(),
      epoch: process.env.GF_BROWSER_EPOCH,
      action,
      payload,
    },
  });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()).receipt;
}
async function create(page: Page, expired = false) {
  const unit = (
    await (await page.request.get('/api/standalone/units')).json()
  ).find((u: { name: string }) => u.name === 'Gramm').id;
  const location = (
    await (await page.request.get('/api/standalone/stock')).json()
  ).products[0].location_id;
  const name = 'v051 Browser ' + randomUUID();
  const type = await command(page, 'type.create', {
    name: name + ' Art',
    unitId: unit,
    minimum: expired ? '500' : '0',
  });
  const types = await (await page.request.get('/api/standalone/types')).json();
  const t = types.find((x: { id: string }) => x.id === type.result.id);
  const barcode = 'v051-' + randomUUID();
  const p = await command(page, 'inventory.purchase', {
    barcode,
    draft: {
      name,
      stockUnitId: unit,
      packageUnitId: unit,
      packageAmount: expired ? '250' : '50',
      locationId: location,
      ownerConfirmed: true,
      type: { id: t.id, version: t.version },
    },
    due: expired
      ? { date: householdDay(Date.now(), 'Europe/Berlin'), kind: 'best_before' }
      : { date: null, kind: 'unknown' },
  });
  if (expired)
    await command(page, 'inventory.purchase', {
      barcode,
      barcodeVersion: '1',
      due: {
        date: addDay(householdDay(Date.now(), 'Europe/Berlin'), -1),
        kind: 'best_before',
      },
    });
  await page.reload();
  await page.getByLabel('Suche', { exact: true }).fill(name);
  const card = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
  return { name, barcode, id: p.productId, card };
}
async function camera(page: Page) {
  await page.addInitScript(() => {
    const c = document.createElement('canvas');
    c.width = 720;
    c.height = 1280;
    const ctx = c.getContext('2d')!;
    const left = [
      '0001101',
      '0011001',
      '0010011',
      '0111101',
      '0100011',
      '0110001',
      '0101111',
      '0111011',
      '0110111',
      '0001011',
    ];
    const right = left.map((s) =>
      s.replace(/[01]/g, (x) => (x === '0' ? '1' : '0')),
    );
    const draw = (code: string | null) => {
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, c.width, c.height);
      if (!code) return;
      const bars =
        '101' +
        code
          .slice(1, 7)
          .split('')
          .map((d) => left[Number(d)])
          .join('') +
        '01010' +
        code
          .slice(7)
          .split('')
          .map((d) => right[Number(d)])
          .join('') +
        '101';
      ctx.fillStyle = 'black';
      [...bars].forEach((b, i) => {
        if (b === '1') ctx.fillRect(170 + i * 4, 520, 4, 240);
      });
    };
    draw(null);
    const stream = c.captureStream(20);
    Object.assign(window, { v051Draw: draw, v051Stream: stream });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => stream },
    });
  });
}
async function show(page: Page, code: string | null) {
  await page.evaluate(
    (code) =>
      (
        window as unknown as { v051Draw: (code: string | null) => void }
      ).v051Draw(code),
    code,
  );
}
test.beforeEach(async ({ page }) => {
  await camera(page);
  await login(page);
});
test('v051 physical zero disappears, known metadata survives and manual repurchase restores the card', async ({
  page,
}) => {
  const p = await create(page);
  await p.card.getByText('Chargen und Produkt', { exact: true }).click();
  await p.card.getByRole('button', { name: /vollständig verbrauchen/ }).click();
  await expect(p.card).toHaveCount(0);
  const lookup = await (
    await page.request.get(
      '/api/standalone/lookup?barcode=' + encodeURIComponent(p.barcode),
    )
  ).json();
  expect(lookup.known.productId).toBe(p.id);
  expect(String(lookup.known.stockAmount)).toBe('0');
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await page.getByLabel('Barcode eingeben').fill(p.barcode);
  await page.getByRole('button', { name: 'Erfassen', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: /1 bestätigte Scans/ }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Scanner schließen', exact: true })
    .click();
  await expect(p.card).toBeVisible();
  await expect(p.card).toContainText('50');
});
test('v051 expired physical stock stays visible, planning quantities and batch actions align in both themes', async ({
  page,
}) => {
  const p = await create(page, true);
  await expect(p.card).toContainText('Physischer Gesamtbestand: 500');
  await expect(p.card).toContainText('Verfügbarer Bestand: 250');
  await expect(p.card).toContainText('250 Gramm abgelaufen');
  await expect(p.card).toContainText('Verfügbarer Bestand der Art: 250');
  await p.card.getByText('Chargen und Produkt', { exact: true }).click();
  for (const action of await p.card.getByTestId('batch-actions').all()) {
    const buttons = action.getByRole('button');
    const a = (await buttons.nth(0).boundingBox())!,
      b = (await buttons.nth(1).boundingBox())!;
    expect(Math.abs(a.y - b.y)).toBeLessThan(1);
    expect(a.width).toBe(48);
    expect(a.height).toBe(48);
    expect(b.width).toBe(a.width);
    expect(b.height).toBe(a.height);
  }
  await screenshotPair(page, 'expired-stock-and-actions', 'v051');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
for (const mode of ['Einlagern', 'Verbrauchen'])
  test(`v051 portrait cover camera and global cooldown protect ${mode}`, async ({
    page,
  }) => {
    await page.getByRole('button', { name: mode, exact: true }).click();
    await expect(
      page.getByText('Barcode im mittleren Bereich erfassen', { exact: true }),
    ).toBeVisible();
    const video = page.getByLabel('Fortlaufender Barcode-Scanner');
    expect(await video.evaluate((v) => getComputedStyle(v).objectFit)).toBe(
      'cover',
    );
    await show(page, '0000000000024');
    await expect(
      page.getByRole('heading', { name: /1 bestätigte Scans/ }),
    ).toBeVisible();
    await show(page, '0000000000048');
    await page.waitForTimeout(1400);
    await expect(
      page.getByRole('heading', { name: /1 bestätigte Scans/ }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          performance.getEntriesByName('grocyflow:scan-confirmed-beep').length,
      ),
    ).toBe(1);
    await expect(
      page.getByRole('heading', { name: /2 bestätigte Scans/ }),
    ).toBeVisible({ timeout: 6000 });
    await screenshotPair(page, 'camera-' + mode.toLowerCase(), 'v051');
    await page
      .getByRole('button', { name: 'Scanner schließen', exact: true })
      .click();
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { v051Stream: MediaStream }
          ).v051Stream.getTracks()[0].readyState,
      ),
    ).toBe('ended');
  });
test('v051 cancelling product clarification starts a fresh two-second camera pause', async ({
  page,
}) => {
  await page.route('**/api/standalone/lookup?barcode=v051-unknown', (route) =>
    route.fulfill({
      headers: {
        'X-GrocyFlow-Context':
          route.request().headers()['x-grocyflow-context'] ?? '',
      },
      contentType: 'application/json',
      body: JSON.stringify({
        proposal: {
          token: randomUUID(),
          name: '',
          packageAmount: '',
          unitId: '',
          automatic: false,
          suggestions: [],
          categorySuggestions: [],
          warning: '',
        },
      }),
    }),
  );
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await expect(
    page.getByText('Barcode im mittleren Bereich erfassen', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Barcode eingeben').fill('v051-unknown');
  await page.getByRole('button', { name: 'Erfassen', exact: true }).click();
  const dialog = page.getByRole('dialog', {
    name: 'Produkt klären',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await show(page, '0000000000024');
  await page.waitForTimeout(2100);
  expect(
    await page.evaluate(
      () =>
        performance.getEntriesByName('grocyflow:scan-confirmed-beep').length,
    ),
  ).toBe(0);
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await page.waitForTimeout(1400);
  expect(
    await page.evaluate(
      () =>
        performance.getEntriesByName('grocyflow:scan-confirmed-beep').length,
    ),
  ).toBe(0);
  await expect(
    page.getByRole('heading', { name: /1 bestätigte Scans/ }),
  ).toBeVisible({ timeout: 6000 });
});
test('v051 resumed view reloads server planning amounts without a stock mutation', async ({
  page,
}) => {
  const p = await create(page, true);
  let stocks = 0,
    mutations = 0;
  await page.route('**/api/standalone/stock', async (route) => {
    stocks++;
    const r = await route.fetch();
    const body = await r.json();
    const product = body.products.find((x: { id: string }) => x.id === p.id);
    product.available = '0';
    product.expired = '500';
    await route.fulfill({
      headers: {
        'X-GrocyFlow-Context':
          route.request().headers()['x-grocyflow-context'] ?? '',
      },
      response: r,
      json: body,
    });
  });
  page.on('request', (r) => {
    if (
      r.url().endsWith('/api/standalone/command') &&
      r.postDataJSON()?.action?.startsWith('inventory.')
    )
      mutations++;
  });
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
  await expect(p.card).toContainText('Verfügbarer Bestand: 0');
  expect(stocks).toBe(1);
  expect(mutations).toBe(0);
});
test('v051 local midnight timer refreshes a synthetic server projection without booking stock', async ({
  page,
}) => {
  const p = await create(page, true);
  const day = (await (await page.request.get('/api/standalone/stock')).json())
    .planningDay;
  let reads = 0,
    mutations = 0;
  await page.route('**/api/standalone/stock', async (route) => {
    reads++;
    const r = await route.fetch();
    const body = await r.json();
    body.planningDay = addDay(day, 1);
    const product = body.products.find((x: { id: string }) => x.id === p.id);
    product.available = '0';
    product.expired = '500';
    await route.fulfill({
      headers: {
        'X-GrocyFlow-Context':
          route.request().headers()['x-grocyflow-context'] ?? '',
      },
      response: r,
      json: body,
    });
  });
  page.on('request', (r) => {
    if (
      r.url().endsWith('/api/standalone/command') &&
      r.postDataJSON()?.action?.startsWith('inventory.')
    )
      mutations++;
  });
  await page.clock.install({
    time: new Date(scheduledAt(day, '23:59') + 59000),
  });
  await page.reload();
  await page.getByLabel('Suche', { exact: true }).fill(p.name);
  await page.clock.runFor(3000);
  await expect(p.card).toContainText('Verfügbarer Bestand: 0');
  expect(reads).toBe(1);
  expect(mutations).toBe(0);
});
test('v051 backup settings explain a rejected start and preserve the last successful time', async ({
  page,
}) => {
  await page.route('**/api/standalone/diagnostics', (route) =>
    route.fulfill({
      headers: {
        'X-GrocyFlow-Context':
          route.request().headers()['x-grocyflow-context'] ?? '',
      },
      contentType: 'application/json',
      body: JSON.stringify({
        backup: {
          lastSuccessAt: '2026-01-02T22:30:00Z',
          lastAttemptAt: '2026-01-02T23:25:21Z',
          phase: 'rejected',
          attemptStarted: false,
          failure: 'insufficient_backup_window',
        },
      }),
    }),
  );
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Einstellungen',
    exact: true,
  });
  await dialog
    .getByRole('button', { name: 'Datensicherung', exact: true })
    .click();
  await expect(dialog).toContainText('Start abgelehnt');
  await expect(dialog.getByRole('alert')).toContainText('nicht gestartet');
  await expect(dialog).toContainText('Letztes erfolgreiches Backup:');
  await expect(
    dialog.getByRole('button', { name: /Backup starten|Wiederherstellen/ }),
  ).toHaveCount(0);
  await screenshotPair(page, 'backup-rejected', 'v051');
});
