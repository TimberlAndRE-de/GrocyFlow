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
async function scan(page: import('@playwright/test').Page, barcode: string) {
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await page.getByLabel('Barcode manuell eingeben').fill(barcode);
  await page.getByRole('button', { name: 'Barcode verwenden' }).click();
  await expect(
    page.getByRole('heading', { name: 'Einlagerung bestätigen' }),
  ).toBeVisible();
}
async function command(
  page: import('@playwright/test').Page,
  path: string,
  body: Record<string, unknown>,
) {
  const op = await (await page.request.get('/api/operation')).json();
  const r = await page.request.post('/api/' + path, {
    headers: { Origin: 'http://localhost:4173' },
    data: { ...body, ...op },
  });
  expect(r.status()).toBe(200);
  return r.json();
}
test('stock menu creates/assigns inline and adds demand without stock booking', async ({
  page,
}) => {
  await login(page);
  const before = await (await page.request.get('/api/stock')).json();
  await page.getByRole('heading', { name: 'Mehl', exact: true }).click();
  await page
    .getByRole('button', { name: 'Aktionen für Mehl', exact: true })
    .click();
  await page.screenshot({
    path: `test-results/rc2-stock-actions-${test.info().project.name}.png`,
    fullPage: true,
  });
  await page.getByRole('menuitem', { name: 'Produkttyp', exact: true }).click();
  const d = page.getByRole('dialog');
  await page
    .getByRole('combobox', { name: 'Produkttyp', exact: true })
    .selectOption('__new');
  const name = 'RC2 Bestand ' + test.info().project.name;
  await d.getByLabel('Typname', { exact: true }).fill(name);
  await d
    .getByRole('combobox', { name: 'Einheit', exact: true })
    .selectOption('2');
  await d.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(d).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Aktionen für Mehl', exact: true })
    .click();
  await page
    .getByRole('menuitem', { name: 'Zur Einkaufsliste', exact: true })
    .click();
  await expect(d).toContainText(name);
  await expect(
    d.getByRole('combobox', { name: 'Produkttyp', exact: true }),
  ).toHaveCount(0);
  await d.getByLabel(/Zusätzliche Menge/).fill('100');
  await d.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(d).toHaveCount(0);
  const after = await (await page.request.get('/api/stock')).json();
  expect(
    after.stock.map((s: { product_id: string; amount: number }) => [
      s.product_id,
      s.amount,
    ]),
  ).toEqual(
    before.stock.map((s: { product_id: string; amount: number }) => [
      s.product_id,
      s.amount,
    ]),
  );
  await page.getByRole('tab', { name: 'Einkaufsliste', exact: true }).click();
  await expect(
    page
      .locator('article')
      .filter({ has: page.getByRole('heading', { name, exact: true }) }),
  ).toContainText('100');
});
test('targeted physical batch minus defaults only an unambiguous package and consumes chosen amount', async ({
  page,
}) => {
  await login(page);
  const before = await (await page.request.get('/api/stock')).json();
  const old = Number(
    before.batches.find((b: { product_id: string }) => b.product_id === '1')
      .amount,
  );
  await page.getByRole('heading', { name: 'Mehl', exact: true }).click();
  await page
    .getByRole('button', { name: 'Charge 1 verbrauchen', exact: true })
    .click();
  const d = page.getByRole('dialog');
  await expect(d).toContainText('Küche');
  await expect(d.getByLabel('Menge in Gramm', { exact: true })).toHaveValue(
    '500',
  );
  await expect(d.getByRole('checkbox')).toHaveCount(0);
  await expect(d.getByRole('button', { name: /ganze|komplette/i })).toHaveCount(
    0,
  );
  await d.getByLabel('Menge in Gramm', { exact: true }).fill('10');
  await d.getByRole('button', { name: 'Verbrauchen', exact: true }).click();
  await expect(d).toHaveCount(0);
  const after = await (await page.request.get('/api/stock')).json();
  expect(
    Number(
      after.batches.find((b: { product_id: string }) => b.product_id === '1')
        .amount,
    ),
  ).toBe(old - 10);
  await page.screenshot({
    path: `test-results/rc2-batches-${test.info().project.name}.png`,
    fullPage: true,
  });
});
test('known zero-stock count product books without content or confirmation prompts', async ({
  page,
}) => {
  await login(page);
  await scan(page, 'RC2-count');
  const d = page.getByRole('dialog');
  const known = await (
    await page.request.get('/api/lookup?barcode=RC2-count')
  ).json();
  if (!known.details.product.parent_product_id)
    await d
      .getByRole('combobox', { name: 'Produkttyp', exact: true })
      .selectOption('91');
  await expect(d.getByRole('checkbox')).toHaveCount(0);
  await expect(d.getByLabel(/Inhalt je/)).toHaveCount(0);
  await expect(
    d.getByRole('combobox', { name: 'Einheit', exact: true }),
  ).toHaveCount(0);
  await expect(
    d.getByRole('button', { name: 'Einlagerung buchen', exact: true }),
  ).toBeEnabled();
  await page.screenshot({
    path: `test-results/rc2-count-purchase-${test.info().project.name}.png`,
    fullPage: true,
  });
  await d
    .getByRole('button', { name: 'Einlagerung buchen', exact: true })
    .click();
  await expect(d).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Einlagerung gebucht');
});
test('inline purchase creates type on booking and preserves dialog input on rejection', async ({
  page,
}) => {
  await login(page);
  const known = await (
    await page.request.get('/api/lookup?barcode=12345678')
  ).json();
  if (known.details.product.parent_product_id)
    await command(page, 'types', {
      action: 'assign',
      id: '1',
      previous: String(known.details.product.parent_product_id),
      parentId: '',
    });
  await page.reload();
  await scan(page, '12345678');
  const d = page.getByRole('dialog');
  await d
    .getByRole('combobox', { name: 'Produkttyp', exact: true })
    .selectOption('__new');
  const name = 'RC2 Kauf ' + test.info().project.name;
  await d.getByLabel('Typname', { exact: true }).fill(name);
  await d
    .getByRole('combobox', { name: 'Einheit', exact: true })
    .selectOption('2');
  await d.getByLabel(/Mindesthaltbarkeit/).fill('310227');
  await d
    .getByRole('button', { name: 'Einlagerung buchen', exact: true })
    .click();
  await expect(d).toBeVisible();
  await expect(d.getByRole('alert')).toContainText('MHD');
  await expect(d.getByLabel('Typname', { exact: true })).toHaveValue(name);
  await d.getByLabel(/Mindesthaltbarkeit/).fill('');
  await d
    .getByRole('button', { name: 'Einlagerung buchen', exact: true })
    .click();
  await expect(d).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Einlagerung gebucht');
});
