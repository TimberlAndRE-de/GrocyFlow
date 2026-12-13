import { test, expect } from '@playwright/test';
test('failed shopping reconciliation disables further checkboxes', async ({
  page,
}) => {
  await page.goto('/login');
  await page
    .getByLabel('Passwort', { exact: true })
    .fill('test-household-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  const op = await (await page.request.get('/api/operation')).json();
  const text = 'RC3 reconcile failure ' + test.info().project.name;
  expect(
    (
      await page.request.post('/api/shopping', {
        headers: { Origin: 'http://localhost:4173' },
        data: { ...op, action: 'free', text },
      })
    ).ok(),
  ).toBe(true);
  await page.reload();
  await page.getByRole('tab', { name: 'Einkaufsliste', exact: true }).click();
  const row = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: text, exact: true }) });
  await page.route('**/api/shopping', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'RC3 backend unavailable' }),
    }),
  );
  await row.getByRole('checkbox').click();
  await expect(
    page.getByText('RC3 backend unavailable', { exact: true }),
  ).toBeVisible();
  await expect(row.getByRole('checkbox')).toBeDisabled();
  await expect(row.getByRole('checkbox')).not.toBeChecked();
  await expect(
    page.getByRole('button', { name: 'Hinzufügen', exact: true }),
  ).toBeDisabled();
});
test('rejected manual entry keeps the dialog and user input', async ({
  page,
}) => {
  await page.goto('/login');
  await page
    .getByLabel('Passwort', { exact: true })
    .fill('test-household-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await page.getByRole('tab', { name: 'Einkaufsliste', exact: true }).click();
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByRole('combobox', { name: 'Eintrag', exact: true })
    .selectOption('free');
  await dialog.getByLabel('Was fehlt?').fill('Meine Eingabe bleibt');
  await page.route('**/api/shopping', async (route) => {
    if (route.request().method() === 'POST')
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'RC3 rejected entry' }),
      });
    else await route.continue();
  });
  await dialog.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await expect(
    page.getByText('RC3 rejected entry', { exact: true }),
  ).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Was fehlt?')).toHaveValue(
    'Meine Eingabe bleibt',
  );
});

test('confirmed stock booking with failed refresh stays blocked and never rebooks', async ({
  page,
}) => {
  await page.goto('/login');
  await page
    .getByLabel('Passwort', { exact: true })
    .fill('test-household-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await page.getByLabel('Barcode manuell eingeben').fill('12345678');
  await page.getByRole('button', { name: 'Barcode verwenden' }).click();
  await expect(
    page.getByRole('heading', { name: 'Einlagerung bestätigen' }),
  ).toBeVisible();
  let adds = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/api/add') && r.method() === 'POST') adds++;
  });
  await page.route('**/api/stock', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'RC3 failed stock refresh' }),
    }),
  );
  await page
    .getByRole('button', { name: 'Einlagerung buchen', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page
      .getByRole('main')
      .getByText(/Einlagerung gebucht.*Abgleich fehlgeschlagen/),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Einlagern', exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Verbrauchen', exact: true }),
  ).toBeDisabled();
  expect(adds).toBe(1);
});
