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
  'PASS: schema-5 backup; populated 5→6; schema-6 backup/verify/fresh restore; sessions revoked; actors/quantities preserved; epoch fencing/ACK; old backup restore→migration→ACK. Linux UID 1000, synthetic PG18.',
);
