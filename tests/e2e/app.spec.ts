import { untilNextDay } from '../../src/lib/stock-view';
import { expect, test } from '@playwright/test';
async function login(page: import('@playwright/test').Page) {
  await page.goto('/login');
  await page
    .getByLabel('Passwort', { exact: true })
    .fill('test-household-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Alles im Blick.' }),
  ).toBeVisible();
}
test('Zugangsschutz, sichere Cookies und Logout', async ({ page, request }) => {
  expect((await request.get('/api/stock')).status()).toBe(401);
  expect((await request.get('/api/pictures/1')).status()).toBe(401);
  await page.goto('/');
  await expect(page).toHaveURL(/login/);
  await login(page);
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === '__Host-grocyflow',
  );
  expect(cookie?.secure).toBe(true);
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe('Lax');
  expect(
    (
      await page.request.post('/api/consume', {
        headers: { Origin: 'https://evil.test' },
        data: { barcode: '12345678' },
      })
    ).status(),
  ).toBe(403);
  expect(
    (await page.request.get('/api/stock')).headers()['cache-control'],
  ).toBe('no-store');
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page).toHaveURL(/login/);
  expect((await page.request.get('/api/stock')).status()).toBe(401);
  expect(
    (
      await request.get('/api/stock', {
        headers: { Cookie: `${cookie!.name}=${cookie!.value}` },
      })
    ).status(),
  ).toBe(401);
});
test('einmalige Vorgänge blockieren doppelte Buchungen und fehlende Origins', async ({
  page,
}) => {
  await login(page);
  const operation = (await (await page.request.get('/api/operation')).json())
    .operation;
  const payload = {
    operation,
    productId: '1',
    barcode: '12345678',
    stockUnit: '2',
    packageAmount: 500,
    parentId: String(
      (await (await page.request.get('/api/lookup?barcode=12345678')).json())
        .details.product.parent_product_id || '',
    ),
    location: '1',
    expiry: '',
  };
  const first = await page.request.post('/api/add', {
    headers: { Origin: 'http://localhost:4173' },
    data: payload,
  });
  expect(first.status()).toBe(200);
  expect(
    (
      await page.request.post('/api/add', {
        headers: { Origin: 'http://localhost:4173' },
        data: payload,
      })
    ).status(),
  ).toBe(400);
  expect(
    (await page.request.post('/api/add', { data: payload })).status(),
  ).toBe(403);
  expect((await page.request.get('/api/arbitrary-proxy')).status()).toBe(404);
  const body = await page.content();
  expect(body).not.toContain('integration-key');
  expect(body).not.toContain('integration-secret');
});
test('PWA speichert keine privaten Daten und zeigt offline eine Hinweisseite', async ({
  page,
  context,
}) => {
  await login(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  const cached = await page.evaluate(async () => {
    const result: string[] = [];
    for (const name of await caches.keys())
      for (const request of await (await caches.open(name)).keys())
        result.push(new URL(request.url).pathname);
    return result;
  });
  expect(cached).toContain('/offline.html');
  expect(
    cached.every((path) =>
      [
        '/offline.html',
        '/icon.svg',
        '/icon-192.png',
        '/icon-512.png',
        '/manifest.webmanifest',
      ].includes(path),
    ),
  ).toBe(true);
  // Chromium offline emulation can leave an already-running worker online.
  // Fail its transport explicitly; retain the real worker/cache/fallback path.
  const worker = context
    .serviceWorkers()
    .find((w) => w.url().endsWith('/service-worker.js'))!;
  await worker.evaluate(() => {
    self.fetch = () =>
      Promise.reject(new TypeError('Synthetic offline transport'));
  });
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await page.goto('/?offline-check=1');
  await expect(
    page.getByRole('heading', { name: 'Du bist offline.' }),
  ).toBeVisible();
  await context.setOffline(false);
});
test('Bestand, Suche, Chargen und Farbschema auf schmalen Bildschirmen', async ({
  page,
}, testInfo) => {
  await login(page);
  await expect(
    page.getByRole('heading', { name: 'Mehl', exact: true }),
  ).toBeVisible();
  await page.getByText('Mehl', { exact: true }).click();
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Küche' }),
  ).toBeVisible();
  await page.getByRole('searchbox').fill('nicht vorhanden');
  await expect(
    page.getByRole('heading', { name: 'Kein Produkt gefunden.' }),
  ).toBeVisible();
  await page.getByRole('searchbox').fill('mehl');
  await expect(
    page.getByRole('heading', { name: 'Mehl', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Farbschema wechseln' }).click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  if (testInfo.project.name === 'mobile') {
    expect(
      await page
        .getByRole('searchbox')
        .evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft)),
    ).toBeGreaterThanOrEqual(48);
    await page.screenshot({
      path: testInfo.outputPath('stock-theme-1.png'),
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByRole('button', { name: 'Farbschema wechseln' }).click();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    expect(
      await page
        .getByRole('button', { name: 'Einlagern', exact: true })
        .evaluate((el) => getComputedStyle(el).color),
    ).toBe('rgb(255, 255, 255)');
    await page.screenshot({
      path: testInfo.outputPath('stock-theme-2.png'),
      fullPage: true,
      animations: 'disabled',
    });
  }
});
test('manueller Scan, Einlagerung in Stock-Einheiten, direkter Verbrauch', async ({
  page,
}) => {
  await login(page);
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await page.getByLabel('Barcode manuell eingeben').fill('12345678');
  await page.getByRole('button', { name: 'Barcode verwenden' }).click();
  await expect(
    page.getByRole('heading', { name: 'Einlagerung bestätigen' }),
  ).toBeVisible();
  await expect(page.getByLabel('Menge', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toContainText('500');
  await page.getByRole('button', { name: 'Einlagerung buchen' }).click();
  await expect(page.getByRole('status')).toContainText('Einlagerung gebucht');
  await page.getByRole('button', { name: 'Verbrauchen', exact: true }).click();
  await page.getByLabel('Barcode manuell eingeben').fill('12345678');
  await page.getByRole('button', { name: 'Barcode verwenden' }).click();
  await expect(page.getByRole('status')).toContainText('Verbrauch gebucht');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Bestand aktualisieren' }),
  ).toBeEnabled();
  const actual = (
    await (await page.request.get('/api/stock')).json()
  ).batches.find((b: { product_id: string }) => b.product_id === '1');
  await page.getByRole('tab', { name: 'Fälligkeit', exact: true }).click();
  await expect(
    page.locator('article').filter({ hasText: 'Mehl' }),
  ).toContainText(Number(actual.amount).toLocaleString('de-DE') + ' Gramm');
});
test('unbekannter Barcode öffnet manuelle Produktanlage', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await page.getByLabel('Barcode manuell eingeben').fill('abc');
  await page.getByRole('button', { name: 'Barcode verwenden' }).click();
  await expect(
    page.getByRole('heading', { name: 'Neues Produkt', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Produktname')).toBeEditable();
});

test('sort persistence, accessible tabs, due batches and retained search', async ({
  page,
}, info) => {
  await login(page);
  await page.getByLabel('Sortierung').selectOption('date-desc');
  await page.reload();
  await expect(page.getByLabel('Sortierung')).toHaveValue('date-desc');
  await page.getByRole('tab', { name: 'Bestand', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByRole('tab', { name: 'Fälligkeit', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(
    page.getByRole('heading', { name: 'Salat', exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('article').filter({ hasText: 'Salat' }),
  ).toContainText('Verbrauchsdatum');
  await expect(page.locator('article').filter({ hasText: 'Salz' })).toHaveCount(
    0,
  );
  await expect(
    page.locator('article').filter({ hasText: 'Joghurt' }),
  ).toContainText('überfällig');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath('due-light.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Farbschema wechseln' }).click();
  await page.screenshot({
    path: info.outputPath('due-dark.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('searchbox').fill('Mehl');
  await expect(page.locator('article')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Fälligkeit', exact: true }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('searchbox')).toHaveValue('Mehl');
  await expect(page.getByLabel('Sortierung')).toHaveValue('date-desc');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('tab', { name: 'Fälligkeit', exact: true }).click();
  await expect(page.getByRole('tabpanel')).toBeVisible();
});
test('touch intent ignores vertical scroll, edges, scanner and dialogs', async ({
  page,
}) => {
  await login(page);
  const panel = page.locator('.swipe-panel');
  const gesture = async (x: number, y: number, dx: number, dy: number) => {
    const target = (await page.getByRole('dialog').count())
      ? page.getByRole('dialog')
      : panel;
    await target.dispatchEvent('pointerdown', {
      pointerType: 'touch',
      isPrimary: true,
      clientX: x,
      clientY: y,
    });
    await target.dispatchEvent('pointermove', {
      pointerType: 'touch',
      isPrimary: true,
      clientX: x + dx,
      clientY: y + dy,
    });
    await target.dispatchEvent('pointerup', {
      pointerType: 'touch',
      isPrimary: true,
      clientX: x + dx,
      clientY: y + dy,
    });
  };
  await gesture(250, 300, -100, 130);
  await expect(
    page.getByRole('tab', { name: 'Bestand', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await gesture(5, 300, 120, 0);
  await expect(
    page.getByRole('tab', { name: 'Bestand', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await gesture(250, 300, -130, 5);
  await expect(
    page.getByRole('tab', { name: 'Fälligkeit', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await gesture(250, 300, -130, 5);
  await expect(
    page.getByRole('tab', { name: 'Einkaufsliste', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await gesture(80, 300, 130, 0);
  await gesture(80, 300, 130, 0);
  await expect(
    page.getByRole('tab', { name: 'Bestand', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await gesture(250, 300, -130, 0);
  await expect(
    page.getByRole('tab', { name: 'Bestand', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await page.getByLabel('Barcode manuell eingeben').fill('12345678');
  await page.getByRole('button', { name: 'Barcode verwenden' }).click();
  await expect(
    page.getByRole('heading', { name: 'Einlagerung bestätigen' }),
  ).toBeVisible();
  await gesture(250, 300, -130, 0);
  await expect(
    page.getByRole('tab', { name: 'Bestand', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
});

test('household midnight regroups existing batches without a background job', async ({
  page,
}) => {
  const now = Date.now();
  await page.clock.install({
    time: new Date(now + untilNextDay(now, 'Europe/Berlin') - 30000),
  });
  await login(page);
  await page.getByRole('tab', { name: 'Fälligkeit', exact: true }).click();
  const salat = page.locator('article').filter({ hasText: 'Salat' });
  await expect(salat).toContainText('Heute fällig');
  await page.clock.fastForward(61000);
  await expect(salat).toContainText('Seit 1 Tag überfällig');
});
