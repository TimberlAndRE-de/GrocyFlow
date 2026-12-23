import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { SMTPServer } from 'smtp-server';
import { resetFixtureLoginBudget, identityHeaders } from './auth';
import { goSettingsPage } from './settings-navigation';
import { screenshotPair } from './screenshots';

test.beforeEach(async () => resetFixtureLoginBudget());
async function login(
  page: Page,
  user = 'synthetic-admin',
  password = 'synthetic-m4-password',
) {
  await page.goto('/login');
  await page.getByLabel('Benutzername', { exact: true }).fill(user);
  await page.getByLabel('Passwort', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'GrocyFlow', exact: true }),
  ).toBeVisible();
}
async function open(page: Page) {
  await page
    .getByRole('button', { name: 'Einstellungen', exact: true })
    .click();
  await expect(
    page.getByRole('navigation', { name: 'Einstellungsbereiche' }),
  ).toBeVisible();
}
async function ensureRecipient(page: Page) {
  const account = await api(page, 'account');
  if (!account.email)
    await api(page, 'account', {
      action: 'update',
      version: account.version,
      displayName: account.displayName,
      email: 'synthetic-admin@example.invalid',
    });
}
async function api(page: Page, path: string, body?: unknown) {
  const headers = {
    ...(await identityHeaders(page)),
    Origin: 'http://localhost:4273',
  };
  const response =
    body === undefined
      ? await page.request.get('/api/standalone/' + path, { headers })
      : await page.request.post('/api/standalone/' + path, {
          headers,
          data: body,
        });
  expect(response.status()).toBe(200);
  return response.json();
}
async function shot(page: Page, name: string, top = true) {
  if (top)
    await page
      .locator('.settings-layout')
      .evaluate((el) => el.scrollTo({ top: 0 }));
  if (top)
    await page
      .locator('.settings-content')
      .evaluate((el) => el.scrollTo({ top: 0 }));
  await screenshotPair(page, name, 'v100-m4-ux');
}

test('M4-UX grouped navigation, actual version, responsive pages, browser back and caller state', async ({
  page,
}) => {
  const privateRequests: string[] = [];
  page.on('request', (r) => {
    if (
      /\/api\/standalone\/(smtp|mail-profile|account|sessions|users|diagnostics)(?:\?|$)/.test(
        r.url(),
      )
    )
      privateRequests.push(r.url());
  });
  await login(page);
  expect(privateRequests).toEqual([]);
  await page.getByLabel('Suche', { exact: true }).fill('Browser');
  await open(page);
  const nav = page.getByRole('navigation', { name: 'Einstellungsbereiche' });
  for (const name of ['Mein Konto', 'Haushalt', 'Verwaltung', 'System'])
    await expect(nav.getByRole('region', { name })).toBeVisible();
  await expect(
    nav.getByRole('button', { name: 'E-Mail-Versand (SMTP)', exact: true }),
  ).toBeVisible();
  await expect(
    nav.getByRole('button', { name: 'Benachrichtigungen', exact: true }),
  ).toHaveCount(1);
  await expect(
    nav.getByRole('button', { name: 'E-Mail-Benachrichtigungen', exact: true }),
  ).toHaveCount(0);
  const about = await api(page, 'about');
  await expect(nav).toContainText('GrocyFlow ' + about.version);
  await shot(page, 'overview-admin');
  await goSettingsPage(page, 'Persönliche Einstellungen');
  await expect(
    page.getByRole('heading', {
      name: 'Persönliche Einstellungen',
      exact: true,
    }),
  ).toBeFocused();
  if (page.viewportSize()!.width >= 900) await expect(nav).toBeVisible();
  else await expect(nav).toBeHidden();
  await shot(page, 'personal');
  await page.goBack();
  await expect(nav).toBeVisible();
  await page.goForward();
  await expect(page.getByLabel('Scanner-Ton', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('Suche', { exact: true })).toHaveValue(
    'Browser',
  );
  await expect(
    page.getByRole('button', { name: 'Einstellungen', exact: true }),
  ).toBeFocused();
});

test('M4-UX normal-user groups retain catalog and About access; long names and narrow screens', async ({
  page,
}) => {
  await login(page, 'synthetic-user', 'Synthetic user password');
  const original = await api(page, 'account');
  try {
    await api(page, 'account', {
      action: 'update',
      version: original.version,
      displayName:
        'Familie mit einem sehr langen Anzeigenamen für kleine Bildschirme',
      email: 'synthetic.' + 'a'.repeat(140) + '@example.invalid',
    });
    await page.reload();
    await open(page);
    const nav = page.getByRole('navigation', { name: 'Einstellungsbereiche' });
    for (const name of [
      'Benutzerverwaltung',
      'Datensicherung',
      'E-Mail-Versand (SMTP)',
    ])
      await expect(nav.getByRole('button', { name, exact: true })).toHaveCount(
        0,
      );
    for (const name of [
      'Produktarten',
      'Kategorien',
      'Zuordnungsregeln',
      'Über GrocyFlow',
    ])
      await expect(
        nav.getByRole('button', { name, exact: true }),
      ).toBeVisible();
    await shot(page, 'overview-user');
    await goSettingsPage(page, 'Über GrocyFlow');
    await expect(
      page.getByText('Datenbankschemaversion', { exact: true }),
    ).toBeVisible();
    await shot(page, 'about-user');
    await goSettingsPage(page, 'Mein Profil');
    await page.setViewportSize({ width: 320, height: 420 });
    await page.getByLabel('E-Mail-Adresse (optional)', { exact: true }).focus();
    await expect(page.locator('.settings-header')).toBeInViewport();
    const width = await page
      .locator('.settings-view')
      .evaluate((el) => ({ visible: el.clientWidth, scroll: el.scrollWidth }));
    expect(width.scroll).toBeLessThanOrEqual(width.visible + 1);
    await shot(page, 'narrow-profile');
  } finally {
    const current = await api(page, 'account');
    await api(page, 'account', {
      action: 'update',
      version: current.version,
      displayName: original.displayName,
      email: original.email ?? '',
    });
  }
});

test('M4-UX unsaved draft protects browser back, explicit discard, Escape and focus', async ({
  page,
}) => {
  await login(page);
  await open(page);
  await goSettingsPage(page, 'Mein Profil');
  const field = page.getByLabel('Anzeigename', { exact: true });
  const original = await field.inputValue();
  await field.fill('Nicht gespeicherter Entwurf');
  page.once('dialog', (d) => d.dismiss());
  await page.goBack();
  await expect(field).toHaveValue('Nicht gespeicherter Entwurf');
  await expect(
    page.getByRole('heading', { name: 'Mein Profil', exact: true }),
  ).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await page
    .getByRole('button', { name: 'Zurück zu Einstellungen', exact: true })
    .click();
  await expect(
    page.getByRole('navigation', { name: 'Einstellungsbereiche' }),
  ).toBeVisible();
  await goSettingsPage(page, 'Mein Profil');
  await expect(field).toHaveValue(original);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Einstellungen', exact: true }),
  ).toBeFocused();
});

test('M4-UX every existing settings page remains reachable and the rule editor returns to the application', async ({
  page,
}) => {
  await login(page);
  await open(page);
  for (const title of [
    'Mein Profil',
    'Persönliche Einstellungen',
    'Meine Sitzungen',
    'Benachrichtigungen',
    'Benutzerverwaltung',
    'Produktarten',
    'Kategorien',
    'Zuordnungsregeln',
    'Einkauf',
    'Datensicherung',
    'Über GrocyFlow',
  ]) {
    await goSettingsPage(page, title);
    await expect(
      page.getByRole('heading', { name: title, exact: true }),
    ).toBeVisible();
    if (
      [
        'Benutzerverwaltung',
        'Produktarten',
        'Meine Sitzungen',
        'Datensicherung',
      ].includes(title)
    )
      await shot(
        page,
        'existing-' +
          {
            Benutzerverwaltung: 'users',
            Produktarten: 'types',
            'Meine Sitzungen': 'sessions',
            Datensicherung: 'backup',
          }[title],
      );
  }
  await goSettingsPage(page, 'Zuordnungsregeln');
  await page
    .getByRole('button', { name: 'Neue bestätigte Regel', exact: true })
    .click();
  await expect(page.locator('.settings-view')).toHaveCount(0);
  await expect(
    page.getByRole('heading', {
      name: 'Zuordnungsregel bestätigen',
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Einstellungen', exact: true }),
  ).toBeFocused();
});

test('M4-UX notification matrix persists both channels without consent, lead change revokes and opt-out remains explicit', async ({
  page,
}) => {
  await login(page);
  await ensureRecipient(page);
  const initial = await api(page, 'mail-profile');
  await api(page, 'mail-profile', {
    revision: initial.revision,
    enabled: false,
    events: { ...initial.events, stockChanged: false },
    frequency: 'daily',
    time: '08:00',
    timezone: initial.timezone,
    weekday: initial.weekday,
  });
  await open(page);
  await goSettingsPage(page, 'Benachrichtigungen');
  await expect(
    page.getByRole('table', { name: 'Persönliche Benachrichtigungskanäle' }),
  ).toBeVisible();
  await shot(page, 'notifications-pending');
  const appBox = page.getByLabel('Bestandsänderungen in der App', {
    exact: true,
  });
  await appBox.setChecked(!(await appBox.isChecked()));
  await page
    .getByLabel('Bestandsänderungen per E-Mail', { exact: true })
    .check();
  await page.getByLabel('E-Mails erhalten', { exact: true }).check();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Gespeichert');
  expect((await api(page, 'mail-profile')).confirmed).toBe(false);
  await page
    .getByRole('button', { name: 'E-Mail-Versand freigeben', exact: true })
    .click();
  await expect(page.getByLabel('Persönlicher Freigabestatus')).toContainText(
    'freigegeben',
  );
  expect((await api(page, 'mail-profile')).confirmed).toBe(true);
  await shot(page, 'notifications-confirmed');
  const lead = page.getByLabel('MHD-Vorlauf (Tage)', { exact: true });
  await lead.fill(String((Number(await lead.inputValue()) + 1) % 31));
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Gespeichert');
  expect((await api(page, 'mail-profile')).confirmed).toBe(false);
  await expect(
    page.getByRole('button', { name: 'E-Mail-Versand freigeben', exact: true }),
  ).toBeEnabled();
  await page
    .getByRole('button', { name: 'E-Mails deaktivieren', exact: true })
    .click();
  await expect(page.getByRole('status')).toContainText('deaktiviert');
  expect((await api(page, 'mail-profile')).enabled).toBe(false);
  await page
    .getByRole('combobox', { name: /Wie häufig/ })
    .selectOption('weekly');
  await expect(page.getByRole('combobox', { name: /Wochentag/ })).toBeVisible();
  await page
    .getByRole('combobox', { name: /Wie häufig/ })
    .selectOption('immediate');
  await expect(page.getByLabel('Uhrzeit', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Zeitzone', { exact: true })).toHaveCount(0);
});

test('M4-UX concurrent mail edits are rejected and partial channel saves never grant consent', async ({
  page,
}) => {
  await login(page);
  await ensureRecipient(page);
  await open(page);
  await goSettingsPage(page, 'Benachrichtigungen');
  const before = await api(page, 'mail-profile');
  await page
    .getByRole('combobox', { name: /Wie häufig/ })
    .selectOption(before.frequency === 'weekly' ? 'daily' : 'weekly');
  await api(page, 'mail-profile', {
    revision: before.revision,
    enabled: before.enabled,
    events: before.events,
    frequency: before.frequency,
    time: before.time === '09:15' ? '09:16' : '09:15',
    timezone: before.timezone,
    weekday: before.weekday,
  });
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'nicht vollständig bestätigt',
  );
  expect((await api(page, 'mail-profile')).frequency).toBe(before.frequency);
  page.once('dialog', (d) => d.accept());
  await page
    .getByRole('button', { name: 'Stand neu laden', exact: true })
    .click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const loaded = await api(page, 'mail-profile');
  const lead = page.getByLabel('MHD-Vorlauf (Tage)', { exact: true });
  const next = (Number(await lead.inputValue()) + 1) % 31;
  await lead.fill(String(next));
  const email = page.getByLabel('Bestandsänderungen per E-Mail', {
    exact: true,
  });
  await email.setChecked(!(await email.isChecked()));
  let rejected = false;
  const responseContext = (await identityHeaders(page))['X-GrocyFlow-Context'];
  await page.route('**/api/standalone/mail-profile', async (route) => {
    if (route.request().method() === 'POST' && !rejected) {
      rejected = true;
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        headers: { 'X-GrocyFlow-Context': responseContext },
        body: JSON.stringify({ message: 'Synthetic conflict' }),
      });
    } else await route.continue();
  });
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'nicht vollständig bestätigt',
  );
  expect(rejected).toBe(true);
  expect((await api(page, 'preferences')).value.leadDays).toBe(next);
  const current = await api(page, 'mail-profile');
  expect(current.confirmed).toBe(false);
  expect(current.events.stockChanged).toBe(loaded.events.stockChanged);
  await page.unroute('**/api/standalone/mail-profile');
});

test('M4-UX SMTP save, verified local TLS, own testmail, explicit enable and visible advanced options', async ({
  page,
}) => {
  test.setTimeout(110000); // Includes persistent testmail cooldown and the unchanged 30-second outbox tick.
  const db = new pg.Client({ connectionString: process.env.GF_TEST_ADMIN_URL });
  await db.connect();
  const received: string[] = [];
  const sink = new SMTPServer({
    key: readFileSync(process.env.GF_BROWSER_SMTP_KEY!),
    cert: readFileSync(process.env.GF_BROWSER_SMTP_CERT!),
    authOptional: false,
    onAuth(auth, _session, done) {
      done(
        auth.username === 'synthetic' &&
          auth.password === 'Synthetic local test password'
          ? null
          : new Error('Synthetic authentication rejected'),
        { user: 'synthetic' },
      );
    },
    onData(stream, _session, done) {
      let text = '';
      stream.on('data', (d) => (text += String(d)));
      stream.once('end', () => {
        received.push(text);
        done();
      });
    },
  });
  sink.on('error', () => {});
  await new Promise<void>((r) => sink.listen(0, '127.0.0.1', r));
  const address = sink.server.address();
  if (!address || typeof address === 'string')
    throw Error('Local sink unavailable');
  try {
    await db.query(
      "UPDATE gf.smtp_config SET version=version+1,enabled=false,host='',port=587,tls_mode='starttls',relay=false,username='',sender_name='GrocyFlow',sender_address='',password_cipher=NULL,key_id=NULL,verified_version=NULL,verified_at=NULL,status='unconfigured'",
    );
    await db.query(
      "UPDATE gf.mail_control SET paused=true,reason='not_enabled',lease_owner=NULL,lease_until=NULL",
    );
    await login(page);
    await ensureRecipient(page);
    await open(page);
    await goSettingsPage(page, 'Benachrichtigungen');
    const consent = page.getByLabel('Persönlicher Freigabestatus', {
      exact: true,
    });
    await expect(consent).toBeVisible();
    if (
      await page
        .getByRole('button', { name: 'E-Mail-Versand freigeben', exact: true })
        .count()
    )
      await page
        .getByRole('button', { name: 'E-Mail-Versand freigeben', exact: true })
        .click();
    await expect(consent).toContainText('Adresse und Auswahl freigegeben.');
    expect((await api(page, 'mail-profile')).confirmed).toBe(true);
    await goSettingsPage(page, 'E-Mail-Versand (SMTP)');
    await expect(
      page.getByLabel('Versandstatus', { exact: true }),
    ).toContainText('Nicht eingerichtet');
    await shot(page, 'smtp-initial');
    await page.getByLabel('SMTP-Server', { exact: true }).fill('localhost');
    await page.getByLabel('Port', { exact: true }).fill(String(address.port));
    await page.getByLabel('Benutzername', { exact: true }).fill('synthetic');
    await page
      .getByLabel('Passwort / App-Passwort', { exact: true })
      .fill('Synthetic local test password');
    await page
      .getByLabel('Absenderadresse', { exact: true })
      .fill('sender@example.invalid');
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByRole('status')).toContainText(
      'Versand bleibt pausiert',
    );
    await expect(
      page.getByLabel('Passwort / App-Passwort', { exact: true }),
    ).toHaveValue('');
    const saved = await api(page, 'smtp');
    expect(saved.config.enabled).toBe(false);
    expect(JSON.stringify(saved)).not.toMatch(
      /Synthetic local test password|ciphertext|password_cipher/,
    );
    await shot(page, 'smtp-saved');
    await page
      .getByRole('button', { name: 'Verbindung prüfen', exact: true })
      .click();
    await expect(page.getByRole('status')).toContainText('Verbindung geprüft');
    await expect(
      page.getByRole('button', { name: 'Versand aktivieren', exact: true }),
    ).toBeEnabled();
    expect((await api(page, 'smtp')).config.enabled).toBe(false);
    await shot(page, 'smtp-verified');
    await expect
      .poll(
        async () =>
          (
            await db.query(
              "SELECT count(*)::int AS n FROM gf.mail_outbox WHERE job_kind='test' AND created_at>clock_timestamp()-interval '60 seconds'",
            )
          ).rows[0].n,
        { timeout: 65000 },
      )
      .toBe(0);
    await expect(
      page.getByRole('button', { name: 'Testmail senden', exact: true }),
    ).toBeEnabled();
    await page
      .getByRole('button', { name: 'Testmail senden', exact: true })
      .click();
    await expect(page.getByRole('status')).toContainText(
      'Testmail angefordert',
    );
    await expect
      .poll(
        async () =>
          (
            await db.query(
              "SELECT state FROM gf.mail_outbox WHERE job_kind='test' ORDER BY created_at DESC LIMIT 1",
            )
          ).rows[0]?.state,
        { timeout: 35000 },
      )
      .toBe('accepted');
    expect(received.length).toBeGreaterThan(0);
    await page
      .getByRole('button', { name: 'Versand aktivieren', exact: true })
      .click();
    await expect(
      page.getByLabel('Versandstatus', { exact: true }),
    ).toContainText('Versand aktiviert');
    await shot(page, 'smtp-enabled');
    await page
      .getByText('Warteschlange und Versandhinweise', { exact: true })
      .click();
    await expect(
      page.getByText('Vom SMTP-Server angenommen', { exact: true }),
    ).toBeVisible();
    await page
      .getByText('Warteschlange und Versandhinweise', { exact: true })
      .scrollIntoViewIfNeeded();
    await shot(page, 'smtp-queue', false);
    await page.getByText('Erweiterte Einstellungen', { exact: true }).click();
    await page.getByLabel('SMTP ohne Anmeldung', { exact: true }).check();
    await page.getByText('Erweiterte Einstellungen', { exact: true }).click();
    await expect(
      page.getByText('SMTP ohne Anmeldung ist ausgewählt.', { exact: false }),
    ).toBeVisible();
    await page.getByText('Erweiterte Einstellungen', { exact: true }).click();
    await page.getByLabel('Passwort entfernen', { exact: true }).check();
    await page
      .getByText('Erweiterte Einstellungen', { exact: true })
      .scrollIntoViewIfNeeded();
    await shot(page, 'smtp-advanced', false);
    page.once('dialog', (d) => d.accept());
    await page
      .getByRole('button', { name: 'Zurück zu Einstellungen', exact: true })
      .click();
    await goSettingsPage(page, 'E-Mail-Versand (SMTP)');
    await page
      .getByRole('button', { name: 'Versand pausieren', exact: true })
      .click();
    expect((await api(page, 'smtp')).config.enabled).toBe(false);
  } finally {
    await db.query('UPDATE gf.smtp_config SET enabled=false');
    await db.query(
      "UPDATE gf.mail_control SET paused=true,reason='administrator'",
    );
    await new Promise<void>((r) => sink.close(() => r()));
    await db.end();
  }
});
