import { resetFixtureLoginBudget } from './auth';
import { test, expect } from '@playwright/test';
import pkg from '../../package.json' with { type: 'json' };
import { execFileSync } from 'node:child_process';
import { screenshotPair } from './screenshots';
test.beforeEach(async ({ page }) => {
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
});
test('v050 settings expose actual release/build/schema metadata and licensed local catalog', async ({
  page,
}) => {
  const about = await page.request.get('/api/standalone/about');
  expect(about.ok()).toBe(true);
  const metadata = await about.json();
  expect(metadata.version).toBe(pkg.version);
  expect(metadata.schemaVersion).toBe(9);
  expect(metadata.commit).toMatch(/^[a-f0-9]{40}$/);
  expect(metadata.commit).toBe(
    process.env.GF_BUILD_COMMIT ||
      process.env.GITHUB_SHA ||
      execFileSync('git', ['-c', 'safe.directory=*', 'rev-parse', 'HEAD'], {
        encoding: 'utf8',
      }).trim(),
  );
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Einstellungen',
    exact: true,
  });
  await dialog
    .getByRole('button', { name: 'Über GrocyFlow', exact: true })
    .click();
  await expect(
    dialog.getByRole('heading', { name: `GrocyFlow ${pkg.version}` }),
  ).toBeVisible();
  await expect(dialog).toContainText(metadata.commit);
  await expect(dialog).toContainText('Datenbankschemaversion');
  await expect(dialog).toContainText('Michael Bollin');
  await expect(
    dialog.getByRole('link', {
      name: 'Release Notes der installierten Version',
    }),
  ).toHaveAttribute('href', metadata.releaseNotes);
  await expect(
    dialog.getByRole('link', {
      name: 'Backup und Wiederherstellung',
      exact: true,
    }),
  ).toHaveAttribute('href', metadata.recovery);
  await page.screenshot({
    path: `test-results/v050-about-${test.info().project.name}-light.png`,
  });
  await dialog
    .getByRole('button', { name: 'Produktarten', exact: true })
    .click();
  await dialog.getByLabel('Nur verwendete Produktarten').uncheck();
  await dialog.getByLabel('Produktarten durchsuchen').fill('Mascarpone');
  await expect(
    dialog.getByRole('button', { name: /Mascarpone/ }),
  ).toBeVisible();
  await expect(dialog.locator('span[style*="mask-image"]')).toHaveCount(1);
  await page.screenshot({
    path: `test-results/v050-settings-${test.info().project.name}-light.png`,
  });
  await screenshotPair(page, 'type-settings');
  await dialog.getByRole('button', { name: 'Kategorien', exact: true }).click();
  await expect(
    dialog.getByRole('button', { name: /Milchprodukte/ }),
  ).toBeVisible();
  await dialog
    .getByRole('button', { name: 'Datensicherung', exact: true })
    .click();
  await expect(dialog).toContainText('Letztes erfolgreiches Backup');
  await expect(
    dialog.getByRole('button', {
      name: /Restore|Wiederherstellen|Backup starten/,
    }),
  ).toHaveCount(0);
});
test('v050 shopping tiles and list share state and preference survives reload', async ({
  page,
}) => {
  await page.getByRole('tab', { name: 'Einkauf', exact: true }).click();
  await page
    .getByRole('button', { name: 'Kachelansicht', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Kachelansicht', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('heading', { name: 'Im Einkaufswagen', exact: true }),
  ).toBeVisible();
  const before = (
    await (await page.request.get('/api/standalone/shopping')).json()
  ).items.map((i: { id: string }) => i.id);
  await page
    .getByLabel('Artikel hinzufügen', { exact: true })
    .fill('Pumpernickel');
  await expect(
    page.getByRole('button', { name: /Pumpernickel/ }),
  ).toBeVisible();
  await page.getByLabel('Artikel hinzufügen', { exact: true }).fill('');
  await page.screenshot({
    path: `test-results/v050-shopping-${test.info().project.name}-light.png`,
    fullPage: true,
  });
  const wasDark = await page
    .locator('html')
    .evaluate((element) => element.classList.contains('dark'));
  await page.getByRole('button', { name: 'Farbschema wechseln' }).click();
  // The theme effect runs after the persisted preferences have been reloaded.
  // A screenshot alone does not wait for that CAS version to reach the client.
  if (wasDark) await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  else await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.screenshot({
    path: `test-results/v050-shopping-${test.info().project.name}-dark.png`,
    fullPage: true,
  });
  await page
    .getByRole('button', { name: 'Listenansicht', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Listenansicht', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await screenshotPair(page, 'shopping-list');
  expect(
    (
      await (await page.request.get('/api/standalone/shopping')).json()
    ).items.map((i: { id: string }) => i.id),
  ).toEqual(before);
  await page.reload();
  await page.getByRole('tab', { name: 'Einkauf', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Listenansicht', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test('v050 one product menu, Escape and safe outside click preserve scanner and stock', async ({
  page,
}) => {
  await page.getByLabel('Suche', { exact: true }).fill('Browser');
  const menus = page.locator('details[data-product-menu]');
  expect(await menus.count()).toBeGreaterThan(1);
  await menus.nth(1).locator('summary').click();
  await expect(page.locator('details[data-product-menu][open]')).toHaveCount(1);
  await menus.nth(0).locator('summary').click();
  await expect(page.locator('details[data-product-menu][open]')).toHaveCount(1);
  await expect(menus.nth(1)).not.toHaveAttribute('open', '');
  await page.keyboard.press('Escape');
  await expect(page.locator('details[data-product-menu][open]')).toHaveCount(0);
  await expect(menus.nth(0).locator('summary')).toBeFocused();
  await menus.nth(1).locator('summary').click();
  await page.getByRole('button', { name: 'Verbrauchen', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('details[data-product-menu][open]')).toHaveCount(0);
});
test('v050 shared notification history can be read without changing inventory', async ({
  page,
}) => {
  const before = await (await page.request.get('/api/standalone/stock')).json();
  await page.getByRole('button', { name: /^Benachrichtigungen/ }).click();
  const dialog = page.getByRole('dialog', {
    name: 'Benachrichtigungen',
    exact: true,
  });
  await expect(dialog).toContainText('Gemeinsamer Verlauf');
  const read = dialog.getByRole('button', {
    name: 'Alle als gelesen markieren',
  });
  if (await read.isEnabled()) {
    await read.click();
    await expect
      .poll(async () => {
        const notices = await (
          await page.request.get('/api/standalone/notifications')
        ).json();
        return notices.filter((n: { seen_at: string | null }) => !n.seen_at)
          .length;
      })
      .toBe(0);
  }
  const after = await (await page.request.get('/api/standalone/stock')).json();
  expect(
    after.products.map((p: { id: string; amount: string }) => [p.id, p.amount]),
  ).toEqual(
    before.products.map((p: { id: string; amount: string }) => [
      p.id,
      p.amount,
    ]),
  );
  await page.screenshot({
    path: `test-results/v050-notifications-${test.info().project.name}-light.png`,
  });
  await screenshotPair(page, 'notification-history');
  await dialog
    .getByRole('button', {
      name: 'Benachrichtigungseinstellungen',
      exact: true,
    })
    .click();
  await expect(
    page.getByRole('dialog', { name: 'Einstellungen', exact: true }),
  ).toBeVisible();
  await screenshotPair(page, 'notification-settings');
});
test('v050 clarification presents synthetic local suggestion, manual selection and inline type without booking', async ({
  page,
}) => {
  const master = await (
    await page.request.get('/api/standalone/master')
  ).json();
  const types = await (await page.request.get('/api/standalone/types')).json();
  const suggested = master.types.find(
    (t: { name: string }) => t.name === 'Mascarpone',
  );
  const pasta = types.find((t: { name: string }) => t.name === 'Nudeln');
  await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    canvas.getContext('2d')!.fillRect(0, 0, 640, 480);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => canvas.captureStream(10) },
    });
  });
  let bookings = 0;
  await page.route('**/api/standalone/command', async (route) => {
    if (route.request().postDataJSON().action.startsWith('inventory.'))
      bookings++;
    await route.continue();
  });
  await page.route(
    '**/api/standalone/lookup?barcode=8000000000001',
    async (route) =>
      route.fulfill({
        headers: {
          'X-GrocyFlow-Context':
            route.request().headers()['x-grocyflow-context'] ?? '',
        },
        contentType: 'application/json',
        body: JSON.stringify({
          proposal: {
            token: crypto.randomUUID(),
            name: 'Synthetische Mascarpone',
            packageAmount: '500',
            unitId: suggested.unit_id,
            reason: 'Synthetische Darstellung des lokalen Vorschlags',
            suggestions: [
              {
                typeId: suggested.id,
                name: suggested.name,
                version: suggested.version,
                reason: 'Passende Produktart; bitte bestätigen',
              },
            ],
            selectedTypeId: suggested.id,
            automatic: false,
            warning: '',
            categorySuggestions: [],
          },
        }),
      }),
  );
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await page.getByLabel('Barcode eingeben').fill('8000000000001');
  await page.getByRole('button', { name: 'Erfassen', exact: true }).click();
  const dialog = page.getByRole('dialog', {
    name: 'Produkt klären',
    exact: true,
  });
  await expect(dialog.getByLabel('Produktart', { exact: true })).toHaveValue(
    suggested.id,
  );
  await screenshotPair(page, 'clarification-suggestion');
  await dialog.getByLabel('Produktart suchen').fill('Pasta');
  await dialog.getByLabel('Produktart', { exact: true }).selectOption(pasta.id);
  await screenshotPair(page, 'clarification-manual');
  await dialog.getByLabel('Produktart', { exact: true }).selectOption('__new');
  await dialog
    .getByLabel('Name der neuen Produktart')
    .fill('Eigene synthetische Produktart');
  await screenshotPair(page, 'clarification-new');
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await page
    .getByRole('button', { name: 'Scanner schließen', exact: true })
    .click();
  expect(bookings).toBe(0);
});
