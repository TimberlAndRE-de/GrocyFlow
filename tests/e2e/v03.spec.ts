import { expect, test } from '@playwright/test';
async function login(page: import('@playwright/test').Page) {
  await page.goto('/login');
  await page
    .getByLabel('Passwort', { exact: true })
    .fill('test-household-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(
    page.getByRole('tab', { name: 'Einkaufsliste', exact: true }),
  ).toBeVisible();
}
test('manual demand, free text and finishing shopping never book stock', async ({
  page,
}) => {
  await login(page);
  const before = await (await page.request.get('/api/stock')).json();
  const initial = await (await page.request.get('/api/shopping')).json();
  const manual =
    initial.items.find(
      (i: { productId: string; manual: number }) => i.productId === '100',
    )?.manual || 0;
  await page.getByRole('tab', { name: 'Einkaufsliste', exact: true }).click();
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await page
    .getByRole('combobox', { name: 'Produkttyp', exact: true })
    .selectOption('100');
  await dialog.getByLabel('Zusätzliche Menge').fill('250');
  await dialog.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  const item = page.locator('article').filter({
    has: page.getByRole('heading', { name: 'Mehltyp', exact: true }),
  });
  await expect(item).toContainText(
    `Zusätzlich: ${(manual + 250).toLocaleString('de-DE')}`,
  );
  await item.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Einkauf abschließen' }).click();
  await expect(item.getByRole('checkbox')).not.toBeChecked();
  await expect(item).toContainText((manual + 250).toLocaleString('de-DE'));
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await dialog
    .getByRole('combobox', { name: 'Eintrag', exact: true })
    .selectOption('free');
  const text = 'Browserbedarf ' + test.info().project.name;
  await dialog.getByLabel('Was fehlt?').fill(text);
  await dialog.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  const free = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: text, exact: true }) });
  await free.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Einkauf abschließen' }).click();
  await expect(free).toHaveCount(0);
  expect(await (await page.request.get('/api/stock')).json()).toEqual(before);
});
test('three tabs, mobile layout, type minimums and screenshots', async ({
  page,
}) => {
  await login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('tab', { name: 'Bestand', exact: true }).focus();
  await page.keyboard.press('End');
  await expect(
    page.getByRole('tab', { name: 'Einkaufsliste', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Produkttypen', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await page
    .getByRole('combobox', { name: 'Produkttyp', exact: true })
    .selectOption('100');
  await dialog.getByLabel(/^Mindestbestand in/).fill('1000');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.locator('article').filter({
      has: page.getByRole('heading', { name: 'Mehltyp', exact: true }),
    }),
  ).toBeVisible();
  await page.screenshot({
    path: `test-results/v03-shopping-${test.info().project.name}-light.png`,
    fullPage: true,
  });
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page.screenshot({
    path: `test-results/v03-shopping-${test.info().project.name}-dark.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 320, height: 740 });
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  if (width > 320)
    console.log(
      await page.evaluate(() =>
        [...document.querySelectorAll('body *')]
          .map((e) => ({
            tag: e.tagName,
            class: e.className,
            right: e.getBoundingClientRect().right,
            width: e.getBoundingClientRect().width,
          }))
          .filter((e) => e.right > 320),
      ),
    );
  expect(width).toBeLessThanOrEqual(320);
});

test('new native type retains its own minimum when saving and assigning', async ({
  page,
}) => {
  await login(page);
  const before = await (await page.request.get('/api/stock')).json();
  await page.getByRole('tab', { name: 'Einkaufsliste', exact: true }).click();
  await page.getByRole('button', { name: 'Produkttypen', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('summary').click();
  const name = 'Browsertyp ' + test.info().project.name;
  await dialog.getByLabel('Typname', { exact: true }).fill(name);
  await dialog
    .getByRole('combobox', { name: 'Einheit', exact: true })
    .selectOption('2');
  await dialog
    .getByLabel('Mindestbestand (optional)', { exact: true })
    .fill('50');
  await dialog
    .getByRole('button', { name: 'Typ anlegen', exact: true })
    .click();
  await expect(dialog.getByLabel(/^Mindestbestand in/)).toHaveValue('50');
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const shop = await (await page.request.get('/api/shopping')).json();
  const type = shop.types.find((p: { name: string }) => p.name === name);
  expect(Number(type.min_stock_amount)).toBe(50);
  await page.getByRole('tab', { name: 'Bestand', exact: true }).click();
  await page.getByRole('heading', { name: 'Mehl', exact: true }).click();
  await page
    .getByRole('button', { name: 'Aktionen für Mehl', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Produkttyp', exact: true }).click();
  await page
    .getByRole('combobox', { name: 'Produkttyp', exact: true })
    .selectOption(String(type.id));
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const after = await (await page.request.get('/api/stock')).json();
  expect(
    after.stock.map((p: { product_id: string; amount: number }) => [
      p.product_id,
      p.amount,
    ]),
  ).toEqual(
    before.stock.map((p: { product_id: string; amount: number }) => [
      p.product_id,
      p.amount,
    ]),
  );
});
