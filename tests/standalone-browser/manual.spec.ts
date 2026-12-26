import { test, expect } from '@playwright/test';
import { resetFixtureLoginBudget } from './auth';
import { goSettingsPage } from './settings-navigation';
import { screenshotPair } from './screenshots';
for (const admin of [true, false]) {
  test(
    'M5 manual stock ' + (admin ? 'admin' : 'user'),
    async ({ page }, info) => {
      await resetFixtureLoginBudget();
      await page.goto('/login');
      await page
        .getByLabel('Benutzername', { exact: true })
        .fill(admin ? 'synthetic-admin' : 'synthetic-user');
      await page
        .getByLabel('Passwort', { exact: true })
        .fill(admin ? 'synthetic-m4-password' : 'Synthetic user password');
      await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
      await page
        .getByRole('button', { name: 'Einstellungen', exact: true })
        .click();
      const title = 'Produkte ohne Barcode';
      await expect(
        page.getByRole('navigation', { name: 'Einstellungsbereiche' }),
      ).toBeVisible();
      await goSettingsPage(page, title);
      await expect(
        page.getByRole('heading', { name: title, exact: true }),
      ).toBeVisible();
      const form = page.locator('.settings-content form');
      const name = 'Apfelmus ' + info.project.name + (admin ? ' A' : ' B');
      const requests: string[] = [];
      page.on('request', (req) => {
        if (/\/(lookup|command|refresh)(\?|$)/.test(req.url()))
          requests.push(req.url());
      });
      await form.getByLabel('Produktname').fill(name);
      page.once('dialog', (d) => d.accept());
      await page
        .getByRole('button', { name: 'Zurück zu Einstellungen' })
        .click();
      await expect(
        page.getByRole('navigation', { name: 'Einstellungsbereiche' }),
      ).toBeVisible();
      await goSettingsPage(page, title);
      await expect(form.getByLabel('Produktname')).toHaveValue('');
      expect(requests).toEqual([]);
      await form.getByLabel('Produktname').fill(name);
      const unit = form.getByLabel('Bestandseinheit');
      await unit.selectOption({ label: 'Gramm' });
      await form.getByLabel('Anfangsmenge').fill('125,25');
      if (admin) {
        await form
          .getByRole('combobox', { name: 'Produktart', exact: true })
          .selectOption('new');
        await form.getByLabel('Name der Produktart').fill(name);
        await form.getByLabel('Datum (optional)').fill('2030-10-12');
      } else {
        await form
          .getByRole('combobox', { name: 'Produktart', exact: true })
          .selectOption({
            label: 'Apfelmus (Gramm)',
          });
      }
      await page
        .locator('.settings-layout,.settings-content')
        .evaluateAll((nodes) => nodes.forEach((node) => (node.scrollTop = 0)));
      await screenshotPair(page, admin ? 'create' : 'existing', 'v100-m5');
      if (admin) {
        await form
          .getByRole('button', { name: 'Produkt anlegen und einlagern' })
          .scrollIntoViewIfNeeded();
        await screenshotPair(page, 'confirm', 'v100-m5');
      }
      await page.route(
        '**/api/standalone/command',
        async (route) => {
          await route.fetch();
          await route.abort();
        },
        { times: 1 },
      );
      await form
        .getByRole('button', { name: 'Produkt anlegen und einlagern' })
        .click();
      await expect(form.getByRole('status')).toContainText('eingelagert');
      expect(requests).toHaveLength(1);
      const pick = form.getByLabel('Produkt auswählen');
      const option = pick.locator('option').filter({ hasText: name });
      await expect(option).toHaveCount(1);
      const id = await option.getAttribute('value');
      await pick.selectOption(id!);
      await form.getByLabel('Aktion').selectOption('consume');
      await form.getByLabel('Menge in').fill('125,25');
      await form.getByRole('button', { name: 'Verbrauchen' }).click();
      await expect(form.getByRole('status')).toContainText('Verbrauch gebucht');
      await pick.selectOption(id!);
      await expect(option).toContainText('· 0 ');
      await form.getByLabel('Menge in').fill('250');
      if (admin) await screenshotPair(page, 'refill', 'v100-m5');
      await form
        .getByRole('button', { name: 'Produkt nachfüllen', exact: true })
        .click();
      await expect(form.getByRole('status')).toContainText('eingelagert');
      await pick.selectOption(id!);
      await form.getByLabel('Aktion').selectOption('bind');
      if (admin) {
        await form
          .getByLabel('Barcode', { exact: true })
          .fill(info.project.name === 'desktop' ? '4006381333931' : '96385074');
        await form
          .getByLabel('Packungseinheit')
          .selectOption({ label: 'Gramm' });
        await form.getByLabel('Packungsmenge').fill('250');
        await screenshotPair(page, 'bind', 'v100-m5');
        await form.getByRole('button', { name: 'Barcode zuordnen' }).click();
        await expect(form.getByRole('status')).toContainText(
          'Bestand unverändert',
        );
      } else {
        await page.setViewportSize({ width: 320, height: 420 });
        expect(
          await form.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        ).toBe(true);
      }
    },
  );
}
