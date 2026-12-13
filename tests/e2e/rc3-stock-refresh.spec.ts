import { test, expect } from '@playwright/test';
test('stock mutations refresh both views once and retain loaded product images', async ({
  page,
}) => {
  await page.goto('/login');
  await page
    .getByLabel('Passwort', { exact: true })
    .fill('test-household-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  const image = page.locator('img[src="/api/pictures/1"]');
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0);
  await page.waitForLoadState('networkidle');
  const reads: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'GET') reads.push(r.url());
  });
  await page.getByRole('button', { name: 'Einlagern', exact: true }).click();
  await page.getByLabel('Barcode manuell eingeben').fill('12345678');
  await page.getByRole('button', { name: 'Barcode verwenden' }).click();
  await expect(
    page.getByRole('heading', { name: 'Einlagerung bestätigen' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Einlagerung buchen', exact: true })
    .click();
  await expect(page.getByRole('status')).toContainText('Einlagerung gebucht');
  await expect(
    page.getByRole('button', { name: 'Einlagern', exact: true }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Verbrauchen', exact: true }).click();
  await page.getByLabel('Barcode manuell eingeben').fill('12345678');
  await page.getByRole('button', { name: 'Barcode verwenden' }).click();
  await expect(page.getByRole('status')).toContainText('Verbrauch gebucht');
  await expect(
    page.getByRole('button', { name: 'Verbrauchen', exact: true }),
  ).toBeEnabled();
  expect(reads.filter((u) => u.endsWith('/api/stock'))).toHaveLength(2);
  expect(
    reads.filter(
      (u) =>
        u.includes('/api/shopping') ||
        u.includes('/api/pictures/1') ||
        u.includes('/__data.json'),
    ),
  ).toEqual([]);
  await expect
    .poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0);
});
