import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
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
await stock.execute({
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
