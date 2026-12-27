import assert from 'node:assert/strict';
import { mkdir, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  generateSecrets,
  bootstrap,
  restore,
  acknowledge,
  validateCurrent,
} from '../../ops/operator.mts';
import { backup, verifyBackup } from '../../ops/backup.mts';
import { readConfig, client, url } from '../../ops/shared.mts';
import { migrate } from '../../scripts/db-migrate.mts';
import { Database } from '../../src/lib/server/database/database.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
import { Users } from '../../src/lib/server/users.ts';
import { Experience } from '../../src/lib/server/experience.ts';
import { Activity } from '../../src/lib/server/activity.ts';
import { Identity, provisionAdmin } from '../../src/lib/server/identity.ts';
import { withActor } from '../../src/lib/server/auth-context.ts';
import { Mail } from '../../src/lib/server/mail.ts';
import {
  provisionMailKey,
  inspectMailKey,
  rotateMailKey,
} from '../../ops/mail-key.mts';
import {
  readMailKey,
  decryptMailPassword,
} from '../../src/lib/server/mail-key.ts';
import sharp from 'sharp';
import { ImageStore } from '../../src/lib/server/catalog/images.ts';
if (process.env.GF_PG_DISPOSABLE !== '1' || !process.env.GF_TEST_ADMIN_PASSWORD)
  throw Error('Disposable Linux fixture required');
const root = join('/tmp', 'identity-' + randomUUID());
await mkdir(root);
await generateSecrets(join(root, 'secrets'));
const c = await readConfig(join(root, 'secrets/operator.json'));
c.adminPassword = process.env.GF_TEST_ADMIN_PASSWORD;
await bootstrap(c);
await migrate(url(c, 'migration'), 5);
const images = join(root, 'images');
await mkdir(images);
let db = new Database(url(c, 'runtime'), 4, { schemaVersion: 5 });
let stock = new InventoryEngine(db);
const epoch = await stock.epoch();
const unit = (
  await db.read("SELECT id::text FROM gf.quantity_units WHERE code='g'")
)[0].id;
const location = (await db.read('SELECT id::text FROM gf.locations LIMIT 1'))[0]
  .id;
const legacy =
  process.env.GF_TEST_V060 === '1'
    ? new (
        await import('/app/legacy/' + 'src/lib/server/inventory/engine.ts')
      ).InventoryEngine(db)
    : stock;
await legacy.execute({
  protocol: 1,
  commandId: randomUUID(),
  epoch,
  action: 'inventory.purchase',
  payload: {
    barcode: '0000000000017',
    draft: {
      name: 'Synthetic recovery stock',
      stockUnitId: unit,
      packageUnitId: unit,
      packageAmount: '125.25',
      locationId: location,
      ownerConfirmed: true,
    },
    due: { date: null, kind: 'unknown' },
  },
});
const png = await sharp({
  create: { width: 16, height: 16, channels: 3, background: '#16734b' },
})
  .png()
  .toBuffer();
const image = await new ImageStore(
  images,
  async () =>
    new Response(new Uint8Array(png), {
      headers: { 'Content-Type': 'image/png' },
    }),
).prepare('https://images.openfoodfacts.org/images/products/synthetic.png');
await db.transaction(async (connection) => {
  await connection.query(
    'INSERT INTO gf.product_images(sha256,file_key,mime,bytes,width,height,source,license,credit) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [
      image.sha256,
      image.file_key,
      image.mime,
      image.bytes,
      image.width,
      image.height,
      image.source,
      image.license,
      image.credit,
    ],
  );
  await connection.query(
    'UPDATE gf.products SET image_id=(SELECT id FROM gf.product_images WHERE sha256=$1)',
    [image.sha256],
  );
});
await db.transaction(async (connection) => {
  await connection.query(
    'INSERT INTO gf.shopping_lists(active) SELECT true WHERE NOT EXISTS(SELECT FROM gf.shopping_lists WHERE active)',
  );
  await connection.query(
    "INSERT INTO gf.shopping_entries(list_id,kind,text,done) SELECT id,'free','M6 '||flag::text,flag FROM gf.shopping_lists CROSS JOIN (VALUES(true),(false)) v(flag) WHERE active",
  );
});
async function snapshot(legacyColumns = false) {
  const conn = await client(c, 'migration');
  try {
    await conn.query('SET ROLE gf_migration');
    const rows: Record<string, string[]> = {};
    for (const name of [
      'products',
      'product_images',
      'product_profile',
      'product_categories',
      'barcodes',
      'stock_batches',
      'inventory_operations',
      'inventory_movements',
      'product_types',
      'type_suggestion_rules',
      'shopping_lists',
      'shopping_entries',
      'manual_shopping_demand',
      'locations',
      'quantity_units',
      'idempotency_records',
    ]) {
      rows[name] = (
        await conn.query(
          'SELECT (' +
            (legacyColumns
              ? "to_jsonb(t)-'actor_user_id'-'history_generation'-'history_visible_xid'"
              : 'to_jsonb(t)') +
            ')::text AS value FROM gf.' +
            name +
            ' t ORDER BY 1',
        )
      ).rows.map((r) => r.value);
    }
    return rows;
  } finally {
    await conn.end();
  }
}
const before5 = await snapshot();
const old = await backup(c, join(root, 'backups'), images);
assert.equal((await verifyBackup(c, old)).schema, 5);
await db.close();
await migrate(url(c, 'migration'), 6);
const migration = await client(c, 'migration');
await migration.query('SET ROLE gf_migration');
await provisionAdmin(migration, {
  username: 'test.admin',
  displayName: 'Synthetic Admin',
  password: 'Synthetic initial password',
});
await migration.query(
  'UPDATE gf.users SET must_change_password=false,temporary_expires_at=NULL',
);
await migration.end();
db = new Database(url(c, 'runtime'), 4, { schemaVersion: 6 });
stock = new InventoryEngine(db);
const identity = new Identity(db);
const login = await identity.login(
  'test.admin',
  'Synthetic initial password',
  '127.0.0.1',
  true,
);
assert.equal(login.status, 200);
const actor = (await identity.session(login.token!))!;
const command = {
  protocol: 1 as const,
  commandId: randomUUID(),
  epoch,
  action: 'inventory.purchase' as const,
  payload: {
    barcode: '0000000000017',
    barcodeVersion: '1',
    due: { date: null, kind: 'unknown' as const },
  },
};
await withActor(actor, () => stock.execute(command));
const amount = (await db.read('SELECT amount FROM gf.stock_totals'))[0].amount;
const saved = await backup(c, join(root, 'backups'), images);
const manifest = await verifyBackup(c, saved);
assert.equal(manifest.schema, 6);
assert.equal(manifest.images.length, 1);
await db.close();
async function emptyTarget() {
  const admin = await client(c, 'admin');
  try {
    await admin.query('DROP SCHEMA gf CASCADE');
    await admin.query('CREATE SCHEMA gf AUTHORIZATION gf_migration');
    await admin.query('GRANT USAGE ON SCHEMA gf TO gf_runtime,gf_backup');
  } finally {
    await admin.end();
  }
}
await emptyTarget();
const restoredImages = join(root, 'restored-images');
await restore(c, saved, restoredImages);
await validateCurrent(c, restoredImages);
assert.deepEqual(
  await new ImageStore(restoredImages).read(image.sha256),
  await new ImageStore(images).read(image.sha256),
);
db = new Database(url(c, 'runtime'), 4, { schemaVersion: 6 });
assert.equal(await new Identity(db).session(login.token!), null);
const restoredLogin = await new Identity(db).login(
  'test.admin',
  'Synthetic initial password',
  '127.0.0.2',
  false,
);
assert.equal(restoredLogin.status, 200);
assert.equal(
  (await new Identity(db).session(restoredLogin.token!))!.userId,
  actor.userId,
);
assert.equal(
  (await db.read('SELECT amount FROM gf.stock_totals'))[0].amount,
  amount,
);
assert.equal(
  (
    await db.read(
      'SELECT actor_user_id::text FROM gf.idempotency_records WHERE command_id=$1',
      [command.commandId],
    )
  )[0].actor_user_id,
  actor.userId,
);
assert.notEqual(
  (await db.read('SELECT epoch::text FROM gf.command_epoch WHERE active'))[0]
    .epoch,
  epoch,
);
assert.equal(
  JSON.parse(
    await readFile(join(restoredImages, 'RESTORE-ACK-REQUIRED'), 'utf8'),
  ).verified,
  true,
);
await acknowledge(c, restoredImages, manifest.id);
await db.close();
// Extend the already verified schema-6 restore to real M2 data, then restore 7.
await migrate(url(c, 'migration'), 7);
db = new Database(url(c, 'runtime'), 4, { schemaVersion: 7 });
const m2Identity = new Identity(db);
const m2Login = await m2Identity.login(
  'test.admin',
  'Synthetic initial password',
  '127.0.0.3',
  true,
);
assert.equal(m2Login.status, 200);
const m2Actor = (await m2Identity.session(m2Login.token!))!;
const users = new Users(db),
  experience = new Experience(db);
const own = await withActor(m2Actor, () => users.profile());
await withActor(m2Actor, () =>
  users.execute({
    action: 'update',
    version: own.version,
    displayName: 'Synthetic ?nne',
    email: 'synthetic@example.invalid',
  }),
);
const m2Epoch = (
  await db.read('SELECT epoch::text FROM gf.command_epoch WHERE active')
)[0].epoch;
const prefs = await withActor(m2Actor, () => experience.preferences());
await withActor(m2Actor, () =>
  experience.execute({
    protocol: 1,
    commandId: randomUUID(),
    epoch: m2Epoch,
    action: 'profile.preferences',
    payload: {
      version: prefs.version,
      value: { ...prefs.value, theme: 'dark', sound: false, vibration: false },
    },
  }),
);
await experience.notice(
  'off:recovery',
  'off',
  'warning',
  'Synthetic M2 read state',
  {},
  true,
  'one',
);
const notice = (
  await withActor(m2Actor, () => experience.notifications())
).find((n) => n.title === 'Synthetic M2 read state')!;
await withActor(m2Actor, () =>
  experience.execute({
    protocol: 1,
    commandId: randomUUID(),
    epoch: m2Epoch,
    action: 'notifications.read',
    payload: { ids: [notice.id] },
  }),
);
const saved7 = await backup(c, join(root, 'backups'), restoredImages);
const manifest7 = await verifyBackup(c, saved7);
assert.equal(manifest7.schema, 7);
await db.close();
await emptyTarget();
const images7 = join(root, 'restored-seven');
await restore(c, saved7, images7);
await validateCurrent(c, images7);
db = new Database(url(c, 'runtime'), 4, { schemaVersion: 7 });
assert.equal(await new Identity(db).session(m2Login.token!), null);
const newLogin = await new Identity(db).login(
  'test.admin',
  'Synthetic initial password',
  '127.0.0.4',
  true,
);
const newActor = (await new Identity(db).session(newLogin.token!))!;
assert.equal(
  (await withActor(newActor, () => new Users(db).profile())).email,
  'synthetic@example.invalid',
);
const restoredPrefs = await withActor(newActor, () =>
  new Experience(db).preferences(),
);
assert.equal(restoredPrefs.value.theme, 'dark');
assert.equal(restoredPrefs.value.sound, false);
assert.equal(restoredPrefs.value.delivery.emailOptIn, false);
assert.ok(
  (await withActor(newActor, () => new Experience(db).notifications())).find(
    (n) => n.id === notice.id,
  )!.seen_at,
);
assert.equal(
  (await db.read('SELECT amount FROM gf.stock_totals'))[0].amount,
  amount,
);
assert.deepEqual(
  await new ImageStore(images7).read(image.sha256),
  await new ImageStore(images).read(image.sha256),
);
await acknowledge(c, images7, manifest7.id);
await db.close();
// Real schema-8 journals survive a fresh-cluster restore, including xid metadata.
await migrate(url(c, 'migration'), 8);
db = new Database(url(c, 'runtime'), 4, { schemaVersion: 8 });
const journalActor = (await new Identity(db).session(newLogin.token))!;
const epoch8 = (
  await db.read('SELECT epoch::text FROM gf.command_epoch WHERE active')
)[0].epoch;
const journalCommand = {
  protocol: 1 as const,
  commandId: randomUUID(),
  epoch: epoch8,
  action: 'inventory.purchase',
  payload: {
    barcode: '0000000000017',
    barcodeVersion: '1',
    due: { date: null, kind: 'unknown' },
  },
};
await withActor(journalActor, () =>
  new InventoryEngine(db).execute(journalCommand),
);
await withActor(journalActor, () =>
  new Users(db).execute(
    {
      action: 'create',
      username: 'recovery.member',
      displayName: 'Synthetic Recovery Member',
      role: 'user',
      password: 'Synthetic recovery member password',
    },
    true,
  ),
);
const page8 = await withActor(journalActor, () =>
  new Activity(db).list(new URLSearchParams({ limit: '1' })),
);
assert.ok('items' in page8 && page8.cursor);
const journalData = await db.read(
  'SELECT (SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM gf.activity_groups g) AS groups,(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM gf.activity_changes d) AS changes,(SELECT jsonb_agg(to_jsonb(l) ORDER BY product_id) FROM gf.activity_legacy_labels l) AS legacy',
);
const amount8 = (await db.read('SELECT amount FROM gf.stock_totals'))[0].amount;
const saved8 = await backup(c, join(root, 'backups'), images7),
  manifest8 = await verifyBackup(c, saved8);
assert.equal(manifest8.schema, 8);
await db.close();
await emptyTarget();
const images8 = join(root, 'restored-eight');
await restore(c, saved8, images8);
await validateCurrent(c, images8);
db = new Database(url(c, 'runtime'), 4, { schemaVersion: 8 });
assert.equal(await new Identity(db).session(newLogin.token), null);
const login8 = await new Identity(db).login(
  'test.admin',
  'Synthetic initial password',
  '127.0.0.5',
  true,
);
assert.equal(login8.status, 200);
const actor8 = (await new Identity(db).session(login8.token))!;
assert.deepEqual(
  await db.read(
    'SELECT (SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM gf.activity_groups g) AS groups,(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM gf.activity_changes d) AS changes,(SELECT jsonb_agg(to_jsonb(l) ORDER BY product_id) FROM gf.activity_legacy_labels l) AS legacy',
  ),
  journalData,
);
const restoredHistory = await withActor(actor8, () =>
  new Activity(db).list(new URLSearchParams()),
);
assert.ok(
  'items' in restoredHistory &&
    restoredHistory.items.some((x) => x.source === 'event'),
);
if ('items' in page8)
  await assert.rejects(() =>
    withActor(actor8, () =>
      new Activity(db).list(
        new URLSearchParams({ limit: '1', cursor: page8.cursor! }),
      ),
    ),
  );
await assert.rejects(() =>
  withActor(actor8, () => new InventoryEngine(db).execute(journalCommand)),
);
assert.equal(
  (await db.read('SELECT amount FROM gf.stock_totals'))[0].amount,
  amount8,
);
assert.deepEqual(
  await new ImageStore(images8).read(image.sha256),
  await new ImageStore(images).read(image.sha256),
);
await acknowledge(c, images8, manifest8.id);
await assert.rejects(() => acknowledge(c, images8, manifest8.id));
assert.deepEqual(
  await db.read(
    'SELECT (SELECT jsonb_agg(to_jsonb(g) ORDER BY id) FROM gf.activity_groups g) AS groups,(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM gf.activity_changes d) AS changes,(SELECT jsonb_agg(to_jsonb(l) ORDER BY product_id) FROM gf.activity_legacy_labels l) AS legacy',
  ),
  journalData,
);
await db.close();
// Functional schema 9: independent key, durable mail state and core ACK are
// exercised through the real Linux dump/verify/fresh-restore path.
await migrate(url(c, 'migration'), 9);
db = new Database(url(c, 'runtime'), 4, { schemaVersion: 9 });
const keyPath = join(root, 'secrets', 'smtp-key.json'),
  offlineKey = join(root, 'secrets', 'offline-smtp-key.json');
await provisionMailKey(keyPath);
const mailOwner = await client(c, 'migration');
await mailOwner.query('SET ROLE gf_migration');
// A dedicated synthetic identity avoids consuming the preserved M1 test
// identity's per-name login budget. Production rate limits are unchanged.
await withActor(actor8, () =>
  new Users(db).execute(
    {
      action: 'create',
      username: 'mail.recovery',
      displayName: 'Synthetic Mail Recovery',
      email: 'recovery@example.invalid',
      role: 'admin',
      password: 'Synthetic initial password',
    },
    true,
  ),
);
await mailOwner.query(
  "UPDATE gf.users SET must_change_password=false,temporary_expires_at=NULL WHERE username='mail.recovery'",
);
const mailLogin = await new Identity(db).login(
  'mail.recovery',
  'Synthetic initial password',
  '127.0.0.9',
  true,
);
assert.equal(mailLogin.status, 200);
const mailActor = (await new Identity(db).session(mailLogin.token))!;
let mail = new Mail(db, { keyPath });
const personal = await withActor(mailActor, () => mail.profile());
await withActor(mailActor, () =>
  mail.saveProfile({
    revision: personal.revision,
    enabled: true,
    events: { stockChanged: true },
    frequency: 'daily',
    time: '08:00',
    timezone: 'Europe/Berlin',
    weekday: 1,
  }),
);
const consent = await withActor(mailActor, () => mail.profile());
await withActor(mailActor, () =>
  mail.confirmProfile({
    revision: consent.revision,
    address: consent.address,
    confirm: true,
  }),
);
const confirmedConsent = await withActor(mailActor, () => mail.profile());
await withActor(mailActor, () =>
  mail.saveConfig({
    version: '1',
    host: 'localhost',
    port: 587,
    tls_mode: 'starttls',
    relay: false,
    username: 'synthetic',
    password: 'Synthetic private SMTP password',
    clearPassword: false,
    sender_name: 'Recovery fixture',
    sender_address: 'sender@example.invalid',
  }),
);
// Synthetically represent previously verified/enabled configuration. No SMTP
// connection is made by this recovery test.
await mailOwner.query(
  'UPDATE gf.smtp_config SET enabled=true,verified_version=version',
);
await mailOwner.query(
  "UPDATE gf.mail_control SET paused=false,reason='active'",
);
const states9 = ['pending', 'retry_wait', 'dispatching', 'accepted', 'unknown'];
const sources9: string[] = [];
const epoch9 = (
  await db.read('SELECT epoch::text FROM gf.command_epoch WHERE active')
)[0].epoch;
for (let index = 0; index < states9.length; index++) {
  const commandId = randomUUID();
  await withActor(mailActor, () =>
    new InventoryEngine(db).execute({
      protocol: 1,
      commandId,
      epoch: epoch9,
      action: 'inventory.purchase',
      payload: {
        barcode: '0000000000017',
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      },
    }),
  );
  const source = (
    await db.read(
      "SELECT id::text FROM gf.notification_events WHERE source_kind='command' AND source_key LIKE $1",
      [commandId + ':%'],
    )
  )[0];
  sources9.push(source.id);
}
// First daily schedule is future-only, so projection/schedule creates no mail.
await mail.tick();
assert.equal(
  (await db.read('SELECT count(*)::text AS n FROM gf.mail_outbox'))[0].n,
  '0',
);
for (const [index, state] of states9.entries()) {
  const job = (
    await mailOwner.query(
      "INSERT INTO gf.mail_outbox(user_id,job_kind,logical_slot,recipient,preference_revision,config_version,message_id,state,subject,body) VALUES($1,'digest',$2,'recovery@example.invalid',$3,2,$4,$2,'Synthetic recovery','Synthetic private digest') RETURNING id",
      [mailActor.userId, state, confirmedConsent.revision, randomUUID()],
    )
  ).rows[0];
  await mailOwner.query(
    'INSERT INTO gf.mail_outbox_items(outbox_id,event_id) VALUES($1,$2)',
    [job.id, sources9[index]],
  );
  await mailOwner.query(
    "INSERT INTO gf.notification_delivery_state(user_id,event_id,channel,consent_revision,logical_slot,outbox_id,uncertain) VALUES($1,$2,'email',$3,$4,$5,$6)",
    [
      mailActor.userId,
      sources9[index],
      confirmedConsent.revision,
      state,
      job.id,
      state === 'unknown',
    ],
  );
  await mailOwner.query(
    "INSERT INTO gf.mail_windows(user_id,job_kind,logical_slot) VALUES($1,'digest',$2)",
    [mailActor.userId, state],
  );
}
const amount9 = (await db.read('SELECT amount FROM gf.stock_totals'))[0].amount;
const mailTables9 = `SELECT (SELECT jsonb_agg(jsonb_build_object('id',id::text,'source',source_key,'facts',facts) ORDER BY id) FROM gf.notification_events WHERE source_kind='command') AS facts,(SELECT jsonb_agg(to_jsonb(d) ORDER BY user_id,event_id,channel) FROM gf.notification_delivery_state d) AS delivery,(SELECT jsonb_agg(to_jsonb(i) ORDER BY outbox_id,event_id) FROM gf.mail_outbox_items i) AS items,(SELECT jsonb_agg(to_jsonb(w) ORDER BY user_id,job_kind,logical_slot) FROM gf.mail_windows w) AS windows`;
const preserved9 = await db.read(mailTables9);
assert.equal(preserved9[0].facts.length, 5);
assert.equal(preserved9[0].items.length, 5);
assert.equal(
  (await db.read('SELECT count(*)::text AS n FROM gf.mail_schedule'))[0].n,
  '1',
);
const cipher9 = (await db.read('SELECT password_cipher FROM gf.smtp_config'))[0]
  .password_cipher;
assert.equal(
  decryptMailPassword(cipher9, await readMailKey(keyPath)),
  'Synthetic private SMTP password',
);
await mailOwner.end();
const saved9 = await backup(c, join(root, 'backups'), images8),
  manifest9 = await verifyBackup(c, saved9);
assert.equal(manifest9.schema, 9);
await rename(keyPath, offlineKey);
await db.close();
await emptyTarget();
const images9 = join(root, 'restored-nine');
await restore(c, saved9, images9);
const core9 = await validateCurrent(c, images9);
assert.equal(core9.verified, true);
assert.ok(core9.mailWarning);
assert.equal(core9.mail?.requiresReactivation, true);
const ack9 = await acknowledge(c, images9, manifest9.id);
assert.equal(ack9?.coreAccepted, true);
assert.ok(ack9?.mailWarning);
db = new Database(url(c, 'runtime'), 4, { schemaVersion: 9 });
assert.ok(await db.ready());
assert.equal(await new Identity(db).session(login8.token), null);
const login9 = await new Identity(db).login(
  'mail.recovery',
  'Synthetic initial password',
  '127.0.0.9',
  true,
);
assert.equal(login9.status, 200);
const actor9 = (await new Identity(db).session(login9.token))!;
mail = new Mail(db, { keyPath });
assert.equal((await withActor(actor9, () => mail.admin())).keyReady, false);
assert.equal((await withActor(actor9, () => mail.profile())).confirmed, false);
assert.equal(
  (await withActor(actor9, () => mail.admin())).config.enabled,
  false,
);
await mail.tick();
assert.deepEqual(
  (await db.read('SELECT state FROM gf.mail_outbox ORDER BY state')).map(
    (x) => x.state,
  ),
  ['accepted', 'quarantined', 'quarantined', 'quarantined', 'unknown'],
);
assert.equal(
  (await db.read('SELECT amount FROM gf.stock_totals'))[0].amount,
  amount9,
);
assert.deepEqual(await db.read(mailTables9), preserved9);
assert.equal(
  (await db.read('SELECT count(*)::text AS n FROM gf.mail_schedule'))[0].n,
  '0',
);
assert.deepEqual(
  (await db.read('SELECT password_cipher FROM gf.smtp_config'))[0]
    .password_cipher,
  cipher9,
);
const wrongKey = join(root, 'secrets', 'wrong-smtp-key.json');
await provisionMailKey(wrongKey);
const wrongMail = new Mail(db, { keyPath: wrongKey });
assert.equal(
  (await withActor(actor9, () => wrongMail.admin())).keyReady,
  false,
);
await assert.rejects(
  withActor(actor9, () =>
    wrongMail.control({ action: 'reactivate', version: '2' }),
  ),
);
await rename(offlineKey, keyPath);
await withActor(actor9, () =>
  mail.control({ action: 'reactivate', version: '2' }),
);
assert.equal((await withActor(actor9, () => mail.profile())).confirmed, false);
await mail.tick();
assert.equal(
  (await db.read('SELECT count(*)::text AS n FROM gf.mail_outbox'))[0].n,
  '5',
);
const currentConsent = await withActor(actor9, () => mail.profile());
await withActor(actor9, () =>
  mail.confirmProfile({
    revision: currentConsent.revision,
    address: currentConsent.address,
    confirm: true,
  }),
);
await mail.tick();
assert.equal(
  (await db.read('SELECT count(*)::text AS n FROM gf.mail_outbox'))[0].n,
  '5',
);
await inspectMailKey(c, keyPath);
await withActor(actor9, () => mail.control({ action: 'enable', version: '2' }));
await mail.tick();
assert.equal(
  (await db.read('SELECT count(*)::text AS n FROM gf.mail_outbox'))[0].n,
  '5',
);
await rotateMailKey(c, keyPath, wrongKey);
await assert.rejects(inspectMailKey(c, keyPath));
await inspectMailKey(c, wrongKey);
const rotated = (
  await db.read('SELECT password_cipher,enabled FROM gf.smtp_config')
)[0];
assert.equal(rotated.enabled, false);
assert.equal(
  decryptMailPassword(rotated.password_cipher, await readMailKey(wrongKey)),
  'Synthetic private SMTP password',
);
assert.ok(await db.ready());
const manualStock = new InventoryEngine(db);
const manualEpoch = await manualStock.epoch();
await withActor(actor9, () =>
  manualStock.execute({
    protocol: 1,
    commandId: randomUUID(),
    epoch: manualEpoch,
    action: 'inventory.purchase',
    payload: {
      manual: { amount: '125.25' },
      locationId: location,
      due: { date: null, kind: 'unknown' },
      draft: {
        name: 'M6 manual',
        stockUnitId: unit,
        ownerConfirmed: true,
        type: { create: { name: 'M6 type', unitId: unit } },
      },
    },
  }),
);
const manual = (
  await db.read(
    "SELECT id::text,version::text FROM gf.products WHERE name='M6 manual'",
  )
)[0];
assert.ok(manual);
const sets = [];
for (const bound of [false, true]) {
  if (bound)
    await withActor(actor9, () =>
      manualStock.bindBarcode({
        protocol: 1,
        commandId: randomUUID(),
        epoch: manualEpoch,
        action: 'catalog.profile',
        payload: {
          productId: manual.id,
          version: manual.version,
          bindBarcode: { code: '04006381333931', unitId: unit, amount: '2.5' },
        },
      }),
    );
  assert.equal(
    (await db.read("SELECT code FROM gf.barcodes WHERE code='04006381333931'"))
      .length,
    Number(bound),
  );
  const path = await backup(c, join(root, 'backups'), images9);
  sets.push({
    path,
    expected: await snapshot(),
    manifest: await verifyBackup(c, path),
    bound,
  });
}
await db.close();
for (const set of sets) {
  await emptyTarget();
  const dest = join(root, 'manual-' + set.bound);
  await restore(c, set.path, dest);
  await validateCurrent(c, dest);
  await acknowledge(c, dest, set.manifest.id);
  assert.deepEqual(await snapshot(), set.expected);
  assert.deepEqual(
    await new ImageStore(dest).read(image.sha256),
    await new ImageStore(images).read(image.sha256),
  );
  console.log('PASS M5 fresh restore bound=' + set.bound, image.sha256);
}
console.log(
  'PASS: schema-9 encrypted SMTP/outbox fresh restore; missing/wrong keys leave core ACK usable; old jobs quarantined; no accepted/unknown replay; new recipient confirmation and explicit reactivation; independent key rotation. No SMTP network.',
);
await emptyTarget();
const oldImages = join(root, 'old-images');
await restore(c, old, oldImages);
await migrate(url(c, 'migration'), 6);
await validateCurrent(c, oldImages);
await acknowledge(c, oldImages, (await verifyBackup(c, old)).id);
db = new Database(url(c, 'runtime'), 4, { schemaVersion: 6 });
assert.equal(
  (await db.read('SELECT amount FROM gf.stock_totals'))[0].amount,
  '125.25',
);
assert.equal(
  (await db.read('SELECT count(*)::int AS n FROM gf.users'))[0].n,
  0,
);
await db.close();
console.log(
  'PASS: schema-5/6/7/8 backup/verify/fresh restore; personal and journal data preserved; old sessions/cursors/epochs fenced; exact values, images, actor references and ACK retained. Linux UID 1000, synthetic PG18.',
);

await emptyTarget();
const rollback = join(root, 'rollback');
await restore(c, old, rollback);
assert.deepEqual(await snapshot(true), before5);

const oldDb =
  process.env.GF_TEST_V060 === '1'
    ? new (
        await import('/app/legacy/' + 'src/lib/server/database/database.ts')
      ).Database(url(c, 'runtime'), 4, { schemaVersion: 5 })
    : new Database(url(c, 'runtime'), 4, { schemaVersion: 5 });
const historical =
  process.env.GF_TEST_V060 === '1'
    ? new (
        await import('/app/legacy/' + 'src/lib/server/inventory/engine.ts')
      ).InventoryEngine(oldDb)
    : new InventoryEngine(oldDb);
const archivedEpoch = await historical.epoch();
const extraLocation = (
  await oldDb.transaction(
    async (x: import('pg').PoolClient) =>
      (
        await x.query(
          "INSERT INTO gf.locations(name) VALUES('Cold') RETURNING id::text",
        )
      ).rows[0],
  )
).id;
for (const [code, amount] of [
  ['0000000000024', '25.125'],
  ['0000000000031', '5'],
]) {
  const receipt = await historical.execute({
    protocol: 1,
    commandId: randomUUID(),
    epoch: archivedEpoch,
    action: 'inventory.purchase',
    payload: {
      barcode: code,
      draft: {
        name: 'Legacy ' + code,
        stockUnitId: unit,
        packageUnitId: unit,
        packageAmount: amount,
        locationId: extraLocation,
        ownerConfirmed: true,
      },
      due: { date: '2020-01-02', kind: 'best_before' },
    },
  });
  await historical.execute({
    protocol: 1,
    commandId: randomUUID(),
    epoch: archivedEpoch,
    action: 'inventory.consume',
    payload: {
      target: {
        kind: 'product',
        productId: receipt.productId,
        unitId: unit,
        amount: amount === '5' ? '5' : '0.125',
      },
    },
  });
}
await oldDb.transaction(async (x: import('pg').PoolClient) => {
  const type = (
    await x.query(
      "INSERT INTO gf.product_types(name,unit_id,minimum) VALUES('M6 fixture type',$1,10.25) RETURNING id",
      [unit],
    )
  ).rows[0].id;
  await x.query(
    "INSERT INTO gf.type_suggestion_rules(type_id,conditions) VALUES($1,'{}')",
    [type],
  );
  await x.query(
    `INSERT INTO gf.product_profile(product_id,overrides) SELECT min(id),'{"name":true}' FROM gf.products ON CONFLICT(product_id) DO UPDATE SET overrides=excluded.overrides`,
  );
  const entry = (
    await x.query(
      "INSERT INTO gf.shopping_entries(list_id,kind,type_id) SELECT id,'type',$1 FROM gf.shopping_lists WHERE active RETURNING id",
      [type],
    )
  ).rows[0].id;
  await x.query(
    'INSERT INTO gf.manual_shopping_demand(entry_id,numerator,denominator) VALUES($1,1,3)',
    [entry],
  );
});
await oldDb.close();
const filled = await snapshot();
const previousOperator =
  process.env.GF_TEST_V060 === '1'
    ? await import('/app/legacy/' + 'ops/operator.mts')
    : undefined;
const source = await (previousOperator?.backup ?? backup)(
  c,
  join(root, 'backups'),
  rollback,
);
if (previousOperator)
  assert.equal((await previousOperator.verifyBackup(c, source)).schema, 5);
assert.equal((await verifyBackup(c, source)).schema, 5);
await emptyTarget();
const cold = join(root, 'cold');
await restore(c, source, cold);
assert.deepEqual(await snapshot(), filled);
console.log(
  'PASS schema 5 rollback',
  JSON.stringify(
    Object.fromEntries(Object.entries(filled).map(([k, v]) => [k, v.length])),
  ),
);
for (const schema of [6, 7, 8, 9] as const) {
  await migrate(url(c, 'migration'), schema);
  const audit = await client(c, 'migration');
  try {
    await audit.query('SET ROLE gf_migration');
    for (const t of ['inventory_operations', 'idempotency_records'])
      assert.equal(
        (
          await audit.query(
            'SELECT 1 FROM gf.' + t + ' WHERE actor_user_id IS NOT NULL',
          )
        ).rowCount,
        0,
      );
  } finally {
    await audit.end();
  }
  assert.deepEqual(await snapshot(true), filled);
  console.log('PASS original schema 5 inventory snapshot at schema', schema);
}
assert.equal((await migrate(url(c, 'migration'), 9)).length, 0);
await assert.rejects(migrate(url(c, 'migration'), 5));
assert.deepEqual(await snapshot(true), filled);
await validateCurrent(c, cold);
await acknowledge(c, cold, (await verifyBackup(c, source)).id);

if (previousOperator) {
  await emptyTarget();
  const reverted = join(root, 'v060-reverted');
  await previousOperator.restore(c, source, reverted);
  await previousOperator.validateCurrent(c, reverted);
  await previousOperator.acknowledge(
    c,
    reverted,
    (await previousOperator.verifyBackup(c, source)).id,
  );
  assert.deepEqual(await snapshot(), filled);
  assert.deepEqual(
    await new ImageStore(reverted).read(image.sha256),
    await new ImageStore(images).read(image.sha256),
  );
  console.log(
    'PASS v0.6.0 operator backup, migration to 9, rollback to fresh 5 with old operator and identical business data',
  );
}
