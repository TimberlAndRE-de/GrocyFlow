import { goSettingsPage } from './settings-navigation';
import { resetFixtureLoginBudget } from './auth';
import { test, expect, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { screenshotPair } from './screenshots';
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
  // The heading can already be visible on the login screen.
  await expect(page.locator('form[action="/logout"]')).toHaveAttribute(
    'data-session-context',
    /.+/,
  );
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
async function camera(page: Page) {
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext('2d')!;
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
      s.replace(/[01]/g, (c) => (c === '0' ? '1' : '0')),
    );
    const draw = (code: string | null) => {
      context.fillStyle = 'white';
      context.fillRect(0, 0, 1280, 720);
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
      context.fillStyle = 'black';
      [...bars].forEach((b, i) => {
        if (b === '1') context.fillRect(330 + i * 6, 225, 6, 265);
      });
    };
    draw(null);
    const stream = canvas.captureStream(20);
    const scope = window as unknown as {
      testBarcode: typeof draw;
      testCamera: MediaStream;
    };
    scope.testBarcode = draw;
    scope.testCamera = stream;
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
        window as unknown as { testBarcode: (code: string | null) => void }
      ).testBarcode(code),
    code,
  );
}
async function confirmed(page: Page, n: number) {
  await expect(
    page.getByRole('heading', { name: new RegExp(`${n} bestätigte Scans`) }),
  ).toBeVisible({ timeout: 15000 });
}
async function manual(page: Page, code: string) {
  await page.getByLabel('Barcode eingeben').fill(code);
  await page.getByRole('button', { name: 'Erfassen', exact: true }).click();
}
test.beforeEach(async ({ page }) => {
  await camera(page);
  await login(page);
});

test('v042 modal scanner opens at scroll position, traps focus, releases camera and restores opener', async ({
  page,
}) => {
  if (test.info().project.name === 'mobile')
    await page.setViewportSize({ width: 320, height: 640 });
  for (const name of ['Einlagern', 'Verbrauchen']) {
    await page.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight),
    );
    const scroll = await page.evaluate(() => window.scrollY);
    const opener = page.getByRole('button', { name, exact: true });
    await opener.click();
    const dialog = page.getByRole('dialog', { name, exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Barcode eingeben')).not.toBeFocused();
    const box = await dialog.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(
      page.viewportSize()!.height,
    );
    await expect(page.locator('main')).toHaveAttribute('inert', '');
    await page.keyboard.press('Tab');
    expect(
      await dialog.evaluate((el) => el.contains(document.activeElement)),
    ).toBe(true);
    await page.mouse.wheel(0, 500);
    expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
    await dialog.evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.screenshot({
      path: `test-results/v042-scanner-${test.info().project.name}-${name === 'Einlagern' ? 'purchase' : 'consume'}.png`,
    });
    await dialog
      .getByRole('button', { name: 'Scanner schließen', exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { testCamera: MediaStream }).testCamera
            .getTracks()
            .every((t) => t.readyState === 'ended'),
        ),
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: 740, height: 360 });
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  const box = await page.getByRole('dialog').boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(360);
  await page
    .getByRole('button', { name: 'Scanner schließen', exact: true })
    .click();
});

test('v042 long OFF ketchup clarification, initial minimum and direct minimum editing', async ({
  page,
}) => {
  const suffix = test.info().project.name,
    name = 'Browser v042 ketchup ' + suffix;
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await manual(page, suffix === 'desktop' ? '0000000000147' : '0000000000154');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toHaveAccessibleName('Produkt klären');
  await expect(dialog.getByLabel('Produktname', { exact: true })).toBeFocused();
  await expect(dialog.getByLabel('Kategorie', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('Produktname', { exact: true }).fill(name);
  await dialog.getByLabel('Produktart', { exact: true }).selectOption('__new');
  await dialog.getByLabel('Name der neuen Produktart').fill(name + ' type');
  await dialog.getByLabel(/^Mindestbestand/).fill('1000');
  await screenshotPair(page, 'new-type');
  await dialog.getByLabel(/^Mindestbestand/).fill('-1');
  await dialog
    .getByRole('button', { name: 'Bestätigen und eine Packung einlagern' })
    .click();
  await expect(
    dialog.getByRole('alert').filter({ hasText: 'Mindestbestand:' }),
  ).toBeVisible();
  await dialog.getByLabel(/^Mindestbestand/).fill('1000');
  await dialog
    .getByRole('button', { name: 'Bestätigen und eine Packung einlagern' })
    .click();
  await confirmed(page, 1);
  await expect(dialog).toHaveAccessibleName('Einlagern');
  await dialog
    .getByRole('button', { name: 'Scanner schließen', exact: true })
    .click();
  await page.getByLabel('Suche', { exact: true }).fill(name);
  const card = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
  await expect(card).toContainText('Mindestbestand: 1000 ml');
  await expect(card).toContainText('Bestand der Art: 500 ml');
  await card.getByLabel('Produktaktionen für ' + name).click();
  await card
    .getByRole('button', { name: 'Mindestbestand bearbeiten', exact: true })
    .click();
  const minimum = page.getByRole('dialog', {
    name: 'Mindestbestand bearbeiten',
  });
  await expect(minimum.getByLabel(/^Mindestbestand in/)).toHaveValue('1000');
  await minimum.getByLabel(/^Mindestbestand in/).fill('-1');
  await minimum.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(minimum.getByRole('alert')).toContainText('Mindestbestand:');
  await minimum.getByLabel(/^Mindestbestand in/).fill('0');
  await minimum.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(minimum).toHaveCount(0);
  await expect(card).toContainText('Mindestbestand: 0 ml');
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await goSettingsPage(page, 'Produktarten');
  await expect(page.getByRole('dialog')).toContainText(name + ' type');
  await goSettingsPage(page, 'Zuordnungsregeln');
  await expect(
    page
      .getByRole('dialog')
      .getByRole('button', { name: 'Neue best\u00e4tigte Regel', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Schließen', exact: true })
    .click();
});

test('v042 shopping view uses clear quantities and separates management', async ({
  page,
}) => {
  await page.getByRole('tab', { name: 'Einkauf', exact: true }).click();
  await page
    .getByRole('button', { name: 'Listenansicht', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Produktarten / Minimum' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Bestätigte Zuordnungsregel' }),
  ).toHaveCount(0);
  const panel = page.getByRole('tabpanel', { name: 'Einkauf', exact: true });
  await expect(panel).not.toContainText('Packungswünsche');
  await expect(panel).not.toContainText('Automatisch: 0');
  await expect(panel).toContainText('Manuell hinzugefügt');
  await page.screenshot({
    path: `test-results/v042-shopping-${test.info().project.name}-light.png`,
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Farbschema wechseln' }).click();
  await page.screenshot({
    path: `test-results/v042-shopping-${test.info().project.name}-dark.png`,
    fullPage: true,
  });
});

test('v050 settings create and safely edit a type without stock', async ({
  page,
}) => {
  const name = 'Browser empty type ' + test.info().project.name;
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  await goSettingsPage(page, 'Produktarten');
  await dialog
    .getByRole('button', { name: 'Neue Produktart', exact: true })
    .click();
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog
    .getByLabel('Einheit', { exact: true })
    .selectOption({ label: 'Milliliter' });
  await dialog.getByLabel('Mindestbestand', { exact: true }).fill('300');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('Nur verwendete Produktarten').uncheck();
  await dialog.getByLabel('Produktarten durchsuchen').fill(name);
  await dialog.getByRole('button', { name: new RegExp(name) }).click();
  await expect(
    dialog.getByLabel('Mindestbestand', { exact: true }),
  ).toHaveValue('300');
  await expect(dialog.getByLabel('Einheit', { exact: true })).toHaveValue(
    await dialog.getByLabel('Einheit', { exact: true }).inputValue(),
  );
  await dialog.getByLabel('Mindestbestand', { exact: true }).fill('0');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await dialog.getByRole('button', { name: new RegExp(name) }).click();
  await expect(
    dialog.getByLabel('Mindestbestand', { exact: true }),
  ).toHaveValue('0');
  await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await dialog
    .getByRole('button', { name: 'Schlie\u00dfen', exact: true })
    .click();
});

test('v041 floating scan actions, product menu and separate OFF popup are accessible', async ({
  page,
}) => {
  if (test.info().project.name === 'mobile')
    await page.setViewportSize({ width: 320, height: 740 });
  const plus = page.getByRole('button', { name: 'Einlagern', exact: true }),
    minus = page.getByRole('button', { name: 'Verbrauchen', exact: true });
  const a = await plus.boundingBox(),
    b = await minus.boundingBox();
  expect(a!.width).toBeGreaterThanOrEqual(48);
  expect(a!.y).toBeLessThan(b!.y);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  expect((await minus.boundingBox())!.y).toBe(b!.y);
  await page.getByLabel('Suche', { exact: true }).fill('Browser second');
  const card = page.locator('article').filter({
    has: page.getByRole('heading', {
      name: 'Browser second product',
      exact: true,
    }),
  });
  await card
    .locator('summary')
    .filter({ hasText: 'Chargen und Produkt' })
    .click();
  await expect(card.getByText('Zutaten', { exact: true })).toHaveCount(0);
  await card.getByLabel('Produktaktionen für Browser second product').focus();
  const menuBox = await card
    .getByLabel('Produktaktionen für Browser second product')
    .boundingBox();
  expect(
    menuBox!.y + menuBox!.height < a!.y || menuBox!.x + menuBox!.width < a!.x,
  ).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.keyboard.press('Enter');
  await card
    .getByRole('button', { name: 'OFF-Daten einsehen', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(
    page.getByRole('dialog').getByText('Zutaten', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('je 100 g');
  await screenshotPair(page, 'off-details');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await card.getByLabel('Produktaktionen für Browser second product').focus();
  await page.keyboard.press('Enter');
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  const lastAction = await card
    .getByRole('button', { name: /^Charge .* vollständig verbrauchen$/ })
    .last()
    .boundingBox();
  expect(lastAction!.y + lastAction!.height).toBeLessThan(
    (await plus.boundingBox())!.y,
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: `test-results/v041-stock-${test.info().project.name}.png`,
    fullPage: false,
  });
});

test('v041 whole batch action has no dialog, guards double clicks and refreshes only its product', async ({
  page,
}) => {
  await page.getByLabel('Suche', { exact: true }).fill('Browser second');
  const card = page.locator('article').filter({
    has: page.getByRole('heading', {
      name: 'Browser second product',
      exact: true,
    }),
  });
  await card
    .locator('summary')
    .filter({ hasText: 'Chargen und Produkt' })
    .click();
  const target = card
      .getByRole('button', { name: /^Charge .* vollständig verbrauchen$/ })
      .first(),
    label = await target.getAttribute('aria-label');
  let writes = 0,
    dialogs = 0;
  page.on('dialog', async (dialog) => {
    dialogs++;
    await dialog.dismiss();
  });
  await page.route('**/api/standalone/command', async (route) => {
    if (route.request().postDataJSON().action === 'inventory.consume') {
      writes++;
      expect(route.request().postDataJSON().payload.target.kind).toBe('batch');
      await new Promise((r) => setTimeout(r, 200));
    }
    await route.continue();
  });
  await target.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(
    card.getByRole('button', { name: label!, exact: true }),
  ).toBeDisabled();
  await expect(
    card.getByRole('button', { name: label!, exact: true }),
  ).toHaveCount(0);
  expect(writes).toBe(1);
  expect(dialogs).toBe(0);
});

test('v041 optional category and new 500 ml type require no explicit conversion', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await manual(
    page,
    test.info().project.name === 'desktop' ? '0000000000123' : '0000000000130',
  );
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(page.locator('[data-feedback="unknown"]')).toHaveCount(1);
  await dialog
    .getByLabel('Produktname', { exact: true })
    .fill('Browser ketchup ' + test.info().project.name);
  await dialog.getByLabel('Gesamtinhalt je Packung').fill('500');
  await dialog
    .getByLabel('Einheit', { exact: true })
    .selectOption({ label: 'Milliliter' });
  await dialog.getByLabel('Produktart', { exact: true }).selectOption('__new');
  await dialog
    .getByLabel('Name der neuen Produktart')
    .fill('Browser ketchup type ' + test.info().project.name);
  await dialog
    .getByLabel('Einheit der Produktart')
    .selectOption({ label: 'Milliliter' });
  await expect(dialog.getByLabel('Kategorie', { exact: true })).toHaveCount(0);
  await expect(
    dialog.getByText('Automatische Umrechnung:', { exact: false }),
  ).toBeVisible();
  await expect(dialog.getByLabel(/^Umrechnung:/)).toHaveCount(0);
  await dialog
    .getByRole('button', { name: 'Bestätigen und eine Packung einlagern' })
    .click();
  await confirmed(page, 1);
  await expect(dialog.getByLabel('Produktname', { exact: true })).toHaveCount(
    0,
  );
  const stock = await (await page.request.get('/api/standalone/stock')).json();
  expect(
    stock.products.find(
      (p: { name: string }) =>
        p.name === 'Browser ketchup ' + test.info().project.name,
    ).amount,
  ).toBe('500');
});

test('v041 visual confirmation survives missing audio and throwing vibration; error never confirms', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'AudioContext', {
      value: undefined,
      configurable: true,
    });
    Object.defineProperty(navigator, 'vibrate', {
      value: () => {
        throw Error('unsupported');
      },
      configurable: true,
    });
  });
  await page.reload();
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await manual(page, '0000000000024');
  await confirmed(page, 1);
  await expect(page.getByTestId('scan-feedback')).toContainText(
    'Buchung bestätigt',
  );
  await page.route('**/api/standalone/command', async (route) => {
    if (route.request().postDataJSON().action === 'inventory.purchase')
      await route.fulfill({
        headers: {
          'X-GrocyFlow-Context':
            route.request().headers()['x-grocyflow-context'] ?? '',
        },
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'rejected',
          message: 'Synthetischer Konflikt',
        }),
      });
    else await route.continue();
  });
  await manual(page, '0000000000024');
  await expect(page.locator('[data-feedback="error"]')).toBeVisible();
  await confirmed(page, 1);
  expect(
    await page.evaluate(
      () =>
        performance.getEntriesByName('grocyflow:scan-confirmed-beep').length,
    ),
  ).toBe(1);
});
test('pre-restore browser reference requires explicit discard and a fresh page, never a replay', async ({
  page,
}) => {
  let writes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/standalone/command')) writes++;
  });
  await page.evaluate(() =>
    sessionStorage.setItem(
      Object.keys(sessionStorage).find((k) => k.includes(':pending-v1:')) ??
        'missing-pending',
      JSON.stringify([
        {
          protocol: 1,
          commandId: crypto.randomUUID(),
          epoch: '00000000-0000-4000-8000-000000000001',
          action: 'inventory.purchase',
        },
      ]),
    ),
  );
  await page.reload();
  await page.getByRole('button', { name: 'Abgleichen', exact: true }).click();
  await expect(page.getByRole('status')).toContainText(
    'Wiederhergestellter Stand',
  );
  expect(writes).toBe(0);
  await Promise.all([
    page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame()),
    page.getByRole('button', { name: 'Vorgang sicher verwerfen' }).click(),
  ]);
  await expect(
    page.getByText('Offener Vorgang – Scanner pausiert', { exact: true }),
  ).toHaveCount(0);
  expect(writes).toBe(0);
  expect(
    await page.evaluate(
      () =>
        JSON.parse(
          sessionStorage.getItem(
            Object.keys(sessionStorage).find((k) =>
              k.includes(':pending-v1:'),
            ) ?? 'missing-pending',
          ) ?? '[]',
        ).length,
    ),
  ).toBe(0);
});
test('rapid checkbox intent is optimistic and coalesces while a write is pending', async ({
  page,
}) => {
  await page.getByRole('tab', { name: 'Einkauf', exact: true }).click();
  await page
    .getByRole('button', { name: 'Listenansicht', exact: true })
    .click();
  const checkbox = page
    .locator('label')
    .filter({ hasText: 'Browser synthetic checklist' })
    .getByRole('checkbox');
  const before = await checkbox.isChecked();
  let writes = 0;
  await page.route('**/api/standalone/command', async (route) => {
    if (route.request().postDataJSON().action === 'shopping.check') {
      writes++;
      await new Promise((r) => setTimeout(r, 500));
    }
    await route.continue();
  });
  await checkbox.click();
  await expect(checkbox).toBeChecked({ checked: !before });
  await checkbox.click();
  await checkbox.click();
  await expect(checkbox).toBeChecked({ checked: !before });
  await expect.poll(() => writes).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  expect(writes).toBeLessThanOrEqual(2);
  await page.reload();
  await page.getByRole('tab', { name: 'Einkauf', exact: true }).click();
  await page
    .getByRole('button', { name: 'Listenansicht', exact: true })
    .click();
  await expect(
    page
      .locator('label')
      .filter({ hasText: 'Browser synthetic checklist' })
      .getByRole('checkbox'),
  ).toBeChecked({ checked: !before });
});
test('browser restart retains reference only and safely cancels an unsubmitted lost request', async ({
  page,
}) => {
  let writes = 0;
  await page.route('**/api/standalone/command', async (route) => {
    writes++;
    await route.abort('failed');
  });
  await page.route('**/api/standalone/receipt', (route) =>
    route.fulfill({
      headers: {
        'X-GrocyFlow-Context':
          route.request().headers()['x-grocyflow-context'] ?? '',
      },
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'unknown' }),
    }),
  );
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await manual(page, '0000000000024');
  await expect(
    page.getByText('Offener Vorgang – Scanner pausiert', { exact: true }),
  ).toBeVisible();
  expect(writes).toBe(1);
  const stored = await page.evaluate(() =>
    sessionStorage.getItem(
      Object.keys(sessionStorage).find((k) => k.includes(':pending-v1:')) ??
        'missing-pending',
    ),
  );
  expect(stored).not.toContain('0000000000024');
  expect(stored).not.toContain('payload');
  await page.unroute('**/api/standalone/command');
  await page.unroute('**/api/standalone/receipt');
  page.on('dialog', (dialog) => dialog.accept());
  await page.reload();
  await page.getByRole('button', { name: 'Vorgang sicher verwerfen' }).click();
  await expect(
    page.getByText('Offener Vorgang – Scanner pausiert', { exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await manual(page, '0000000000024');
  await confirmed(page, 1);
});
test('ten known checkout purchases, five identical rearmed scans, continuous frames once, live camera', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await expect(
    page.getByText('Barcode im mittleren Bereich erfassen'),
  ).toBeVisible();
  for (let i = 1; i <= 10; i++) {
    await show(
      page,
      i <= 5 ? '0000000000024' : i % 2 ? '0000000000048' : '0000000000024',
    );
    await confirmed(page, i);
    await expect(
      page.getByRole('dialog', {
        name: 'Produkt kl' + String.fromCharCode(228) + 'ren',
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    if (i === 1) {
      await page.waitForTimeout(700);
      await confirmed(page, 1);
    }
    await show(page, null);
    await page.waitForTimeout(550);
  }
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as { testCamera: MediaStream }
        ).testCamera.getVideoTracks()[0].readyState,
    ),
  ).toBe('live');
  expect(
    await page.evaluate(
      () =>
        performance.getEntriesByName('grocyflow:scan-confirmed-beep').length,
    ),
  ).toBe(10);
  const latency = await page.evaluate(() =>
    performance
      .getEntriesByName('grocyflow:scan-confirmed-beep')
      .map((e) => e.duration)
      .sort((a, b) => a - b),
  );
  await writeFile(
    `test-results/standalone-m4-scan-${test.info().project.name}.json`,
    JSON.stringify(
      {
        environment:
          'Synthetic canvas camera, local browser, disposable PG18; not a physical phone or TIMBERHOME.',
        samples: latency.length,
        p50_ms: latency[4],
        p95_ms: latency[9],
        maximum_ms: latency[9],
        scanner_startup_ms: await page.evaluate(() =>
          performance
            .getEntriesByName('grocyflow:scanner-startup')
            .map((e) => e.duration),
        ),
        barcode_lookup_ms: await page.evaluate(() =>
          performance
            .getEntriesByName('grocyflow:barcode-lookup')
            .map((e) => e.duration),
        ),
      },
      null,
      2,
    ),
  );
  await page.screenshot({
    path: `test-results/m4-checkout-${test.info().project.name}.png`,
    fullPage: true,
  });
});
test('confirmed rejection preserves clarification and requires another explicit submission', async ({
  page,
}) => {
  const code =
      test.info().project.name === 'desktop'
        ? '0000000000086'
        : '0000000000093',
    keys: string[] = [];
  await page.route('**/api/standalone/command', async (route) => {
    const c = route.request().postDataJSON();
    if (c.action === 'inventory.purchase') {
      keys.push(c.commandId);
      if (keys.length === 1) {
        await route.fulfill({
          headers: {
            'X-GrocyFlow-Context':
              route.request().headers()['x-grocyflow-context'] ?? '',
          },
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            status: 'rejected',
            message: 'Synthetischer Versionskonflikt',
          }),
        });
        return;
      }
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await manual(page, code);
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Gesamtinhalt je Packung').fill('237');
  await dialog.getByLabel(/^Einheit/).selectOption({ label: 'Milliliter' });
  await dialog.getByLabel('Produktart', { exact: true }).selectOption('');
  await dialog
    .getByRole('button', { name: 'Bestätigen und eine Packung einlagern' })
    .click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Synthetischer Versionskonflikt',
  );
  await expect(dialog.getByLabel('Gesamtinhalt je Packung')).toHaveValue('237');
  expect(keys).toHaveLength(1);
  await dialog.getByLabel('Gesamtinhalt je Packung').fill('238');
  await dialog
    .getByRole('button', { name: 'Bestätigen und eine Packung einlagern' })
    .click();
  await confirmed(page, 1);
  expect(keys).toHaveLength(2);
  expect(keys[1]).not.toBe(keys[0]);
});
test('continuous consumption has no picker or date/quantity confirmation', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Verbrauchen', exact: true }).click();
  for (let i = 1; i <= 3; i++) {
    await manual(page, '0000000000024');
    await confirmed(page, i);
    await expect(
      page.getByRole('dialog', {
        name: 'Produkt kl' + String.fromCharCode(228) + 'ren',
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(1);
  }
});
test('complete unknown OFF product auto purchases without optional nutrition and resumes', async ({
  page,
}) => {
  const code =
    test.info().project.name === 'desktop' ? '0000000000031' : '0000000000055';
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await manual(page, code);
  await confirmed(page, 1);
  await expect(
    page.getByRole('dialog', {
      name: 'Produkt kl' + String.fromCharCode(228) + 'ren',
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await manual(page, '0000000000024');
  await confirmed(page, 2);
});
test('incomplete unknown product focused clarification, explicit unassigned, automatic resume', async ({
  page,
}) => {
  const code =
    test.info().project.name === 'desktop' ? '0000000000062' : '0000000000079';
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await manual(page, code);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // The full fast suite can exhaust the real per-process OFF rate limit.
  // Manual clarification must work even when no provider name is available.
  await dialog
    .getByLabel('Produktname', { exact: true })
    .fill('Browser manual bottle');
  await dialog.getByLabel('Gesamtinhalt je Packung').fill('237');
  await dialog.getByLabel(/^Einheit/).selectOption({ label: 'Milliliter' });
  await dialog.getByLabel('Produktart', { exact: true }).selectOption('');
  await dialog
    .getByRole('button', { name: 'Bestätigen und eine Packung einlagern' })
    .click();
  await confirmed(page, 1);
  await expect(dialog.getByLabel('Produktname', { exact: true })).toHaveCount(
    0,
  );
  await manual(page, '0000000000024');
  await confirmed(page, 2);
});
test('lost committed response reconciles receipt once, without a repeated business POST', async ({
  page,
}) => {
  let writes = 0;
  await page.route('**/api/standalone/command', async (route) => {
    if (route.request().postDataJSON().action === 'inventory.purchase') {
      writes++;
      await route.fetch();
      await route.abort('failed');
    } else await route.continue();
  });
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await manual(page, '0000000000024');
  await confirmed(page, 1);
  expect(writes).toBe(1);
  expect(
    await page.evaluate(
      () =>
        performance.getEntriesByName('grocyflow:scan-confirmed-beep').length,
    ),
  ).toBe(1);
});
test('batch date editing, themes, sort persistence, shopping feedback and keyboard tabs', async ({
  page,
}) => {
  await page.getByLabel('Suche', { exact: true }).fill('Browser second');
  const card = page.locator('article').filter({
    has: page.getByRole('heading', {
      name: 'Browser second product',
      exact: true,
    }),
  });
  await card
    .locator('summary')
    .filter({ hasText: 'Chargen und Produkt' })
    .click();
  await card
    .getByRole('button', { name: /^MHD bearbeiten/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Datum, leer = ohne Datum').fill('2031-02-03');
  await dialog.getByLabel('Datumsart').selectOption('use_by');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    card.getByText('2031-02-03', { exact: false }).first(),
  ).toBeVisible();
  // A reload during either write leaves an unresolved command by design.
  // Wait for the authoritative preference refresh before starting the next write.
  async function savePreference(change: () => Promise<unknown>) {
    const refresh = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/standalone/preferences' &&
        response.request().method() === 'GET',
    );
    await change();
    const response = await refresh;
    expect(response.ok()).toBe(true);
    const preferences = await response.json();
    expect(preferences.value.sort).toBe('name-desc');
    return preferences.value.theme;
  }
  await savePreference(() =>
    page.getByLabel('Sortierung').selectOption('name-desc'),
  );
  const wasDark = await page
    .locator('html')
    .evaluate((el) => el.classList.contains('dark'));
  const theme = await savePreference(() =>
    page.getByRole('button', { name: 'Farbschema wechseln' }).click(),
  );
  expect(theme).toBe(wasDark ? 'light' : 'dark');
  await expect(page.locator('html')).toHaveClass(
    wasDark ? /^(?!.*\bdark\b).*$/ : /\bdark\b/,
  );
  await page.reload();
  await expect(page.getByLabel('Sortierung')).toHaveValue('name-desc');
  await page.getByRole('tab', { name: 'Bestand', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByRole('tab', { name: 'Fälligkeit', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByRole('tab', { name: 'Einkauf', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await page
    .getByRole('button', { name: 'Listenansicht', exact: true })
    .click();
  const row = page
      .locator('label')
      .filter({ hasText: 'Browser synthetic checklist' }),
    checkbox = row.getByRole('checkbox');
  const before = await checkbox.isChecked();
  await checkbox.click();
  await expect(checkbox).toBeChecked({ checked: !before });
  await expect(page.getByText('Status offen.', { exact: false })).toHaveCount(
    0,
  );
  await page.screenshot({
    path: `test-results/m4-shopping-${test.info().project.name}.png`,
    fullPage: true,
  });
});
