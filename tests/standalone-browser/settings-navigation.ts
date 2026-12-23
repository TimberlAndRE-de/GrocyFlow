import { expect, type Page } from '@playwright/test';
export async function goSettingsPage(page: Page, title: string) {
  const name =
    title === 'SMTP'
      ? 'E-Mail-Versand (SMTP)'
      : title === 'E-Mail-Benachrichtigungen'
        ? 'Benachrichtigungen'
        : title;
  const nav = page.getByRole('navigation', { name: 'Einstellungsbereiche' });
  if (!(await nav.isVisible())) {
    await page
      .getByRole('button', { name: 'Zurück zu Einstellungen', exact: true })
      .click();
    await expect(nav).toBeVisible();
  }
  await nav.getByRole('button', { name, exact: true }).click();
}
