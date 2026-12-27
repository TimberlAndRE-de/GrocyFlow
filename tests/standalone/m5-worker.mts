import {
  Identity,
  provisionAdmin,
  digest,
} from '../../src/lib/server/identity.ts';
import { withActor } from '../../src/lib/server/auth-context.ts';
import { clusterProof, compareProof } from '../../ops/cluster-proof.mts';
import assert from 'node:assert/strict';
import {
  readFile,
  writeFile,
  open,
  cp,
  appendFile,
  unlink,
  chown,
  mkdir,
  rm,
  access,
} from 'node:fs/promises';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';
import {
  readConfig,
  verifyBackup,
  backup,
  acknowledge,
} from '../../ops/operator.mts';
import {
  BackupBusy,
  pruneNightly,
  finishPublishedBackup,
  reconcilePublished,
  publishedBackups,
} from '../../ops/backup.mts';
import { readStatus, updateStatus } from '../../ops/backup-status.mts';
import { Database } from '../../src/lib/server/database/database.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
import { ShoppingEngine } from '../../src/lib/server/shopping/engine.ts';
import { Experience } from '../../src/lib/server/experience.ts';
import { migrate } from '../../scripts/db-migrate.mts';
import { url } from '../../ops/shared.mts';
import { backupAbort } from '../../ops/shared.mts';
import { BackupStartRejected } from '../../src/lib/backup-window.ts';
if (process.env.GF_PG_DISPOSABLE !== '1')
  throw Error('Disposable fixture only');
const c = await readConfig(
    process.env.GF_OPERATOR_CONFIG_FILE || '/run/secrets/operator.json',
  ),
  initialVersion = 5;
const initialClient = new pg.Client({
  host: 'db-m5',
  database: c.database,
  user: 'postgres',
  password: c.adminPassword,
});
await initialClient.connect();
let actualVersion = initialVersion;
try {
  actualVersion = (
    await initialClient.query('SELECT version FROM gf.schema_contract')
  ).rows[0].version;
} catch {
  /* Fresh cluster. */
} finally {
  await initialClient.end();
}
const database = new Database(
    `postgres://gf_app:${c.runtimePassword}@db-m5/grocyflow`,
    4,
    { schemaVersion: actualVersion as 5 | 6 | 7 | 8 | 9 },
  ),
  stock = new InventoryEngine(database),
  shopping = new ShoppingEngine(database);
const admin = new pg.Client({
  host: 'db-m5',
  database: 'grocyflow',
  user: 'postgres',
  password: c.adminPassword,
});
await admin.connect();
async function fingerprints() {
  const tables = (
    await admin.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='gf' AND tablename NOT IN ('command_epoch','sessions','login_rate_limits') ORDER BY tablename",
    )
  ).rows;
  const result: Record<string, string> = {};
  for (const { tablename } of tables) {
    assert.match(tablename, /^[a-z_]+$/);
    // Restore must revoke sessions/rotate generation. Login timestamps are incidental.
    // All account credentials, roles, identity, preferences and command actors remain covered.
    const projection =
      tablename === 'auth_state'
        ? "to_jsonb(t)-'generation'"
        : tablename === 'users'
          ? "to_jsonb(t)-'last_login_at'"
          : tablename === 'mail_control'
            ? "to_jsonb(t)-'reason'"
            : tablename === 'notification_events'
              ? "to_jsonb(t)-'quarantined_at'"
              : 'to_jsonb(t)';
    const rows = (
      await admin.query(
        `SELECT (${projection})::text AS value FROM gf.${tablename} t ORDER BY (${projection})::text`,
      )
    ).rows;
    result[tablename] = createHash('sha256')
      .update(rows.map((r) => r.value).join('\n'))
      .digest('hex');
  }
  return result;
}
async function verifyFingerprints(expected: Record<string, string>) {
  const actual = await fingerprints();
  const changed = [
    ...new Set([...Object.keys(actual), ...Object.keys(expected)]),
  ].filter((k) => actual[k] !== expected[k]);
  if (changed.length)
    throw Error(
      'Synthetic restored table fingerprints differ: ' + changed.join(', '),
    );
  assert.deepEqual(actual, expected);
}
const action = process.argv[2];
async function imageState() {
  return clusterProof(c, '/images');
}

let actor = null;
if (actualVersion >= 6) {
  const user = (
    await admin.query("SELECT id FROM gf.users WHERE username='m1.fixture'")
  ).rows[0];
  if (user) {
    const token = randomUUID().replaceAll('-', '') + 'synthetic12';
    await admin.query(
      "INSERT INTO gf.sessions(token_hash,user_id,generation,expires_at) SELECT $1,$2,generation,now()+interval '1 hour' FROM gf.auth_state",
      [digest(token), user.id],
    );
    actor = await new Identity(database).session(token);
  }
}
await withActor(actor, async () => {
  try {
    if (action === 'identity-fixture') {
      const m = new pg.Client({ connectionString: url(c, 'migration') });
      await m.connect();
      try {
        await m.query('SET ROLE gf_migration');
        await provisionAdmin(m, {
          username: 'm1.fixture',
          displayName: 'Synthetic M5',
          password: 'Synthetic M5 password',
        });
        await m.query(
          'UPDATE gf.users SET must_change_password=false,temporary_expires_at=NULL',
        );
      } finally {
        await m.end();
      }
      // M2 generates business conditions independently of personal visibility.
      // Settle canonical startup conditions before taking the recovery baseline;
      // retain the complete notification/read-state table comparison after restore.
      if (database.schemaVersion >= 7) await new Experience(database).check();
      const seed = JSON.parse(await readFile('/backups/seed.json', 'utf8'));
      seed.fingerprints = await fingerprints();
      await writeFile('/backups/seed.json', JSON.stringify(seed));
    } else if (action === 'image-checkpoint') {
      await writeFile(
        '/backups/image-switch-proof.json',
        JSON.stringify(await imageState()),
        { mode: 0o600 },
      );
      console.log('Private disposable image-switch checkpoint created');
    } else if (action === 'image-verify') {
      const proof = JSON.parse(
        await readFile('/backups/image-switch-proof.json', 'utf8'),
      );
      const current = await imageState();
      compareProof(proof, JSON.parse(JSON.stringify(current)));
      assert.equal(await database.ready(), true);
      const runtime = new pg.Client({ connectionString: url(c, 'runtime') });
      await runtime.connect();
      try {
        await assert.rejects(runtime.query('SET ROLE gf_migration'));
        await assert.rejects(
          runtime.query('CREATE TABLE public.image_switch_forbidden(id int)'),
        );
      } finally {
        await runtime.end();
      }
      const reader = new pg.Client({
        host: 'db-m5',
        database: c.database,
        user: 'gf_archiver',
        password: c.backupPassword,
      });
      await reader.connect();
      try {
        await reader.query('SELECT count(*) FROM gf.products');
        await assert.rejects(
          reader.query("UPDATE gf.products SET name='forbidden'"),
        );
      } finally {
        await reader.end();
      }
      console.log(
        'Every business table, schema/history, epoch, cluster/PGDATA, role/password hash, membership and ACL unchanged; runtime/backup isolation passed',
      );
    } else if (action === 'fresh-schema') {
      assert.equal(await database.ready(), true);
      assert.equal(
        (await admin.query('SELECT version FROM gf.schema_contract')).rows[0]
          .version,
        5,
      );
      assert.equal(
        (await admin.query('SELECT count(*)::int AS n FROM gf.products'))
          .rows[0].n,
        0,
      );
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.catalog_seed_decisions',
          )
        ).rows[0].n,
        391,
      );
    } else if (action === 'legacy-seed') {
      await migrate(url(c, 'migration'), 4);
      const legacy = new Database(url(c, 'runtime'));
      try {
        const engine = new InventoryEngine(legacy),
          epoch = await engine.epoch();
        const unit = (
          await legacy.read(
            "SELECT id::text FROM gf.quantity_units WHERE code='g'",
          )
        )[0].id;
        const location = (
          await legacy.read(
            "SELECT value#>>'{}' AS id FROM gf.application_settings WHERE key='scan_location_id'",
          )
        )[0].id;
        const receipt = await engine.execute({
          protocol: 1,
          commandId: randomUUID(),
          epoch,
          action: 'inventory.purchase',
          payload: {
            barcode: 'legacy-synthetic',
            draft: {
              name: 'Legacy synthetic',
              stockUnitId: unit,
              packageUnitId: unit,
              packageAmount: '237',
              locationId: location,
              ownerConfirmed: true,
            },
            due: { date: null, kind: 'unknown' },
          },
        });
        const image = Buffer.concat([
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6V5sAAAAASUVORK5CYII=',
            'base64',
          ),
          Buffer.from('legacy-synthetic'),
        ]);
        const sha = createHash('sha256').update(image).digest('hex'),
          file = sha + '.png';
        const fd = await open('/images/' + file, 'wx', 0o600);
        await fd.writeFile(image);
        await fd.sync();
        await fd.close();
        await chown('/images/' + file, 1000, 1000);
        const dir = await open('/images', 'r');
        await dir.sync();
        await dir.close();
        const imageId = (
          await admin.query(
            "INSERT INTO gf.product_images(sha256,file_key,mime,bytes,width,height,source,license,credit) VALUES($1,$2,'image/png',$3,1,1,'synthetic','CC0','Synthetic legacy fixture') RETURNING id",
            [sha, file, String(image.length)],
          )
        ).rows[0].id;
        await admin.query('UPDATE gf.products SET image_id=$1 WHERE id=$2', [
          imageId,
          receipt.productId,
        ]);
        const tableNames = (
          await admin.query(
            "SELECT tablename FROM pg_tables WHERE schemaname='gf' AND tablename NOT IN ('schema_contract','command_epoch','schema_migrations') ORDER BY tablename",
          )
        ).rows.map((r) => r.tablename as string);
        const tables: Record<string, unknown> = {};
        for (const table of tableNames)
          tables[table] = (
            await admin.query(
              `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS data FROM gf.${table} t`,
            )
          ).rows[0].data;
        const history = (
          await admin.query('SELECT * FROM gf.schema_migrations ORDER BY id')
        ).rows;
        const typeMax = (
          await admin.query(
            'SELECT coalesce(max(id),0)::text AS id FROM gf.product_types',
          )
        ).rows[0].id;
        const categoryMax = (
          await admin.query(
            'SELECT coalesce(max(id),0)::text AS id FROM gf.categories',
          )
        ).rows[0].id;
        await writeFile(
          '/backups/legacy-proof.json',
          JSON.stringify({ tables, epoch, history, typeMax, categoryMax }),
        );
        const path = await backup(c, '/backups', '/images');
        console.log(
          JSON.stringify({ id: (await verifyBackup(c, path)).id, schema: 4 }),
        );
      } finally {
        await legacy.close();
      }
    } else if (action === 'legacy-verify') {
      const proof = JSON.parse(
        await readFile('/backups/legacy-proof.json', 'utf8'),
      );
      for (const [table, expected] of Object.entries(proof.tables)) {
        assert.match(table, /^[a-z_]+$/);
        const projection =
          table === 'product_types'
            ? "to_jsonb(t)-ARRAY['catalog_key','category_id','icon','aliases','off_tags','excludes']"
            : table === 'categories'
              ? "to_jsonb(t)-ARRAY['app_group','display_name','position','version']"
              : 'to_jsonb(t)';
        const filter =
          table === 'product_types'
            ? 'WHERE id<=$1'
            : table === 'categories'
              ? 'WHERE id<=$1'
              : '';
        assert.deepEqual(
          (
            await admin.query(
              `SELECT coalesce(jsonb_agg(${projection} ORDER BY (${projection})::text),'[]'::jsonb) AS data FROM gf.${table} t ${filter}`,
              filter
                ? [
                    table === 'product_types'
                      ? proof.typeMax
                      : proof.categoryMax,
                  ]
                : [],
            )
          ).rows[0].data,
          expected,
        );
      }
      const history = (
        await admin.query('SELECT * FROM gf.schema_migrations ORDER BY id')
      ).rows;
      assert.deepEqual(
        JSON.parse(JSON.stringify(history.slice(0, proof.history.length))),
        proof.history,
      );
      assert.equal(history.length, proof.history.length + 1);
      assert.equal(history.at(-1).name, '1797120000004_experience');
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.catalog_seed_decisions',
          )
        ).rows[0].n,
        391,
      );
      assert.notEqual(await stock.epoch(), proof.epoch);
      assert.equal(
        (await admin.query('SELECT version FROM gf.schema_contract')).rows[0]
          .version,
        5,
      );
      assert.ok((await shopping.types()).length >= 391);
      console.log(
        'Legacy schema-4 populated backup restored and migrated to 5; images, stock, history and receipts preserved',
      );
    } else if (action === 'window-rejection') {
      const destination = '/backups/window-rejection-fixture';
      const previous = await readStatus('/backups');
      assert.ok(previous.lastSuccessId);
      await mkdir(destination, { recursive: true });
      await cp(
        '/backups/' + previous.lastSuccessId,
        destination + '/' + previous.lastSuccessId,
        { recursive: true },
      );
      await updateStatus(destination, previous);
      await assert.rejects(
        backup(c, destination, '/images', {
          deadline: new Date(Date.now() + 4 * 60000).toISOString(),
        }),
        (e: unknown) =>
          e instanceof BackupStartRejected &&
          e.code === 'insufficient_backup_window',
      );
      const rejected = await readStatus(destination);
      assert.equal(rejected.phase, 'rejected');
      assert.equal(rejected.failure, 'insufficient_backup_window');
      assert.equal(rejected.attemptStarted, false);
      assert.equal(rejected.lastSuccessId, previous.lastSuccessId);
      assert.equal(rejected.lastSuccessAt, previous.lastSuccessAt);
      assert.equal(
        rejected.lastSuccessDurationMs,
        previous.lastSuccessDurationMs,
      );
      await verifyBackup(c, destination + '/' + previous.lastSuccessId);
      await assert.rejects(access(destination + '/.backup-lock'));
      assert.equal(backupAbort.signal.aborted, false);
      await rm(destination, { recursive: true });
    } else if (action === 'seed') {
      const epoch = await stock.epoch(),
        units = await database.read(
          'SELECT id::text,code FROM gf.quantity_units',
        ),
        g = units.find((u) => u.code === 'g')!.id,
        mini = (
          await database.read(
            "SELECT value#>>'{}' AS id FROM gf.application_settings WHERE key='scan_location_id'",
          )
        )[0].id;
      const command = (action: string, payload: unknown) => ({
        protocol: 1,
        commandId: randomUUID(),
        epoch,
        action,
        payload,
      });
      const typeId = String(
        (
          await shopping.execute(
            command('type.create', {
              name: 'Synthetic M5 type',
              unitId: g,
              minimum: '1000',
            }),
          )
        ).result.id,
      );
      await shopping.execute(
        command('shopping.demand', {
          typeId,
          typeVersion: '1',
          entryVersion: (await shopping.list()).items.find(
            (i) => i.type?.id === typeId,
          )!.version,
          amount: { numerator: '500', denominator: '1' },
          packages: '2',
        }),
      );
      const original = command('inventory.purchase', {
        barcode: 'm5-synthetic',
        draft: {
          name: 'Synthetic M5 stock',
          stockUnitId: g,
          packageUnitId: g,
          packageAmount: '500',
          locationId: mini,
          ownerConfirmed: true,
          type: {
            id: typeId,
            version: (await shopping.types()).find((t) => t.id === typeId)!
              .version,
          },
        },
        locationId: mini,
        due: { date: null, kind: 'unknown' },
        scan: true,
      });
      const receipt = await stock.execute(original);
      const batch = (await stock.batches(receipt.productId))[0];
      await stock.execute(
        command('inventory.consume', {
          target: {
            kind: 'product',
            productId: receipt.productId,
            amount: '100',
            unitId: g,
          },
          batch: { id: batch.id, version: batch.version },
        }),
      );
      await admin.query(
        "UPDATE gf.stock_batches SET due_date='2030-01-02',date_kind='use_by',version=version+1 WHERE id=$1",
        [batch.id],
      );
      const text = await shopping.execute(
        command('shopping.text', { text: 'Synthetic free-text demand' }),
      );
      const entry = (await shopping.list()).items.find(
        (i) => i.id === text.result.id,
      )!;
      assert.ok(entry);
      if (entry)
        await shopping.execute(
          command('shopping.check', {
            entryId: entry.id,
            version: entry.version,
            done: true,
          }),
        );
      const image = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
          'base64',
        ),
        sha = createHash('sha256').update(image).digest('hex'),
        file = sha + '.png';
      const fd = await open('/images/' + file, 'wx', 0o600);
      await fd.writeFile(image);
      await fd.sync();
      await fd.close();
      await chown('/images/' + file, 1000, 1000);
      const dir = await open('/images', 'r');
      await dir.sync();
      await dir.close();
      const im = (
        await admin.query(
          "INSERT INTO gf.product_images(sha256,file_key,mime,bytes,width,height,source,license,credit) VALUES($1,$2,'image/png',$3,1,1,'https://images.openfoodfacts.org/images/products/synthetic.png','CC-BY-SA-3.0','Synthetic fixture') RETURNING id",
          [sha, file, String(image.length)],
        )
      ).rows[0].id;
      await admin.query('UPDATE gf.products SET image_id=$1 WHERE id=$2', [
        im,
        receipt.productId,
      ]);
      await admin.query(
        'INSERT INTO gf.product_profile(product_id,metadata,overrides) VALUES($1,$2,$3)',
        [
          receipt.productId,
          {
            source: 'https://world.openfoodfacts.org/product/synthetic',
            name: { state: 'value', value: 'Synthetic OFF' },
          },
          { name: 'Owner synthetic override', categories: ['local:synthetic'] },
        ],
      );
      await admin.query(
        "UPDATE gf.products SET name='Owner synthetic override' WHERE id=$1",
        [receipt.productId],
      );
      const evidence =
        '{"status":"success","product":{"code":"m5-synthetic","quantity":"500 g","scans_n":123}}';
      await admin.query(
        "INSERT INTO gf.product_external_snapshots(product_id,provider,code,api_version,retrieved_at,response,sha256,source,license) VALUES($1,'off','m5-synthetic','3.6',now(),$2,$3,'https://world.openfoodfacts.org/product/synthetic','ODbL-1.0 / DbCL-1.0')",
        [
          receipt.productId,
          evidence,
          createHash('sha256').update(evidence).digest('hex'),
        ],
      );
      const category = (
        await admin.query(
          "INSERT INTO gf.categories(provider,external_tag,labels) VALUES('local','local:synthetic','{}') RETURNING id",
        )
      ).rows[0].id;
      await admin.query(
        "INSERT INTO gf.product_categories(product_id,category_id,origin) VALUES($1,$2,'manual')",
        [receipt.productId, category],
      );
      const cancelled = command('inventory.purchase', {
        barcode: 'm5-synthetic',
        barcodeVersion: '1',
        locationId: mini,
        due: { date: null, kind: 'unknown' },
        scan: true,
      });
      await admin.query(
        'INSERT INTO gf.command_cancellations(command_id,epoch,action) VALUES($1,$2,$3)',
        [cancelled.commandId, epoch, cancelled.action],
      );
      await writeFile(
        '/backups/seed.json',
        JSON.stringify({
          original,
          cancelled,
          epoch,
          productId: receipt.productId,
          mini,
          fingerprints: await fingerprints(),
        }),
        { mode: 0o600 },
      );
      const readonly = new pg.Client({
        host: 'db-m5',
        database: 'grocyflow',
        user: 'gf_archiver',
        password: c.backupPassword,
      });
      await readonly.connect();
      await assert.rejects(
        readonly.query("UPDATE gf.products SET name='forbidden'"),
      );
      await readonly.end();
      console.log('M5 synthetic seed and backup role isolation passed');
    } else if (action === 'post-backup') {
      const seed = JSON.parse(await readFile('/backups/seed.json', 'utf8'));
      const command = {
        protocol: 1,
        commandId: randomUUID(),
        epoch: seed.epoch,
        action: 'inventory.purchase',
        payload: {
          barcode: 'm5-synthetic',
          barcodeVersion: '1',
          locationId: seed.mini,
          due: { date: null, kind: 'unknown' },
          scan: true,
        },
      };
      await stock.execute(command);
      await writeFile('/backups/post-backup.json', JSON.stringify(command));
      console.log(
        'Synthetic post-backup operation recorded for RPO/epoch test',
      );
    } else if (action === 'verify-restored') {
      const seed = JSON.parse(await readFile('/backups/seed.json', 'utf8'));
      if (actualVersion >= 9) {
        // These two fields intentionally change on restore; assert their exact
        // safety contract separately while fingerprinting every other field.
        const control = (await admin.query('SELECT * FROM gf.mail_control'))
          .rows[0];
        assert.equal(control.paused, true);
        assert.equal(control.reason, 'restore_confirmation_required');
        assert.equal(control.lease_owner, null);
        assert.equal(control.lease_until, null);
        assert.equal(
          (await admin.query('SELECT enabled FROM gf.smtp_config')).rows[0]
            .enabled,
          false,
        );
        assert.equal(
          (
            await admin.query(
              'SELECT count(*)::int AS n FROM gf.notification_events WHERE quarantined_at IS NULL',
            )
          ).rows[0].n,
          0,
        );
        // This older fixture never configures mail; populated outbox states,
        // consent and schedules are independently covered by schema-9 recovery.
        for (const table of [
          'mail_outbox',
          'mail_preferences',
          'mail_schedule',
        ])
          assert.equal(
            (await admin.query(`SELECT count(*)::int AS n FROM gf.${table}`))
              .rows[0].n,
            0,
          );
      }
      await verifyFingerprints(seed.fingerprints);
      assert.notEqual(await stock.epoch(), seed.epoch);
      await assert.rejects(stock.execute(seed.original));
      await assert.rejects(
        stock.execute({ ...seed.original, epoch: await stock.epoch() }),
      );
      await assert.rejects(stock.execute(seed.cancelled));
      await assert.rejects(
        stock.execute(
          JSON.parse(await readFile('/backups/post-backup.json', 'utf8')),
        ),
      );
      await verifyFingerprints(seed.fingerprints);
      const epoch = await stock.epoch(),
        next = {
          protocol: 1,
          commandId: randomUUID(),
          epoch,
          action: 'inventory.purchase',
          payload: {
            barcode: 'm5-synthetic',
            barcodeVersion: '1',
            locationId: seed.mini,
            due: { date: null, kind: 'unknown' },
            scan: true,
          },
        };
      await stock.execute(next);
      await stock.execute(next);
      assert.equal(
        (
          await admin.query(
            'SELECT amount::text FROM gf.stock_totals WHERE product_id=$1',
            [seed.productId],
          )
        ).rows[0].amount,
        '900',
      );
      console.log(
        'M5 restore: every table fingerprint, receipts, demand, overrides, categories, history, cancelled keys, old epochs and exact once-only new booking passed',
      );
    } else if (action === 'faults') {
      const root = process.argv[3],
        temp = '/backups/tampered';
      const recoveryRoot = '/backups/publication-fixture';
      const published = await verifyBackup(c, root);
      await cp(root, recoveryRoot + '/' + published.id, { recursive: true });
      await updateStatus(recoveryRoot, {
        phase: 'running',
        lastAttemptAt: published.snapshotStartedAt,
      });
      await finishPublishedBackup(c, recoveryRoot, published, 10, {
        status: async () => {
          throw Error('simulated status failure');
        },
        retention: async () => {
          throw Error('simulated retention failure');
        },
      });
      assert.equal(
        (await publishedBackups(c, recoveryRoot))[0].id,
        published.id,
      );
      await reconcilePublished(c, recoveryRoot);
      assert.equal(
        (await readStatus(recoveryRoot)).lastSuccessId,
        published.id,
      );
      assert.equal((await readStatus(recoveryRoot)).phase, 'success');
      // Lost worker response/shutdown after status success is reconcilable too.
      await updateStatus(recoveryRoot, {
        phase: 'failed',
        failure: 'backup_worker_failed',
      });
      await reconcilePublished(c, recoveryRoot);
      assert.equal((await readStatus(recoveryRoot)).failure, null);
      await mkdir('/backups/unverified-restore');
      await writeFile(
        '/backups/unverified-restore/RESTORE-ACK-REQUIRED',
        JSON.stringify({ backupId: 'incomplete', verified: false }),
      );
      await assert.rejects(
        acknowledge(c, '/backups/unverified-restore', 'incomplete'),
      );
      const statusRoot = '/backups/status-fixture';
      await updateStatus(statusRoot, {
        phase: 'success',
        lastSuccessAt: '2026-01-01T00:00:00Z',
        lastSuccessId: 'previous',
      });
      await Promise.all([
        updateStatus(statusRoot, {
          phase: 'failed',
          failure: 'synthetic_failure',
        }),
        updateStatus(statusRoot, { lastDurationMs: 42 }),
      ]);
      assert.equal((await readStatus(statusRoot)).lastSuccessId, 'previous');
      assert.equal((await readStatus(statusRoot)).lastDurationMs, 42);
      const lockedRoot = '/backups/locked-fixture';
      await mkdir(lockedRoot + '/.backup-lock', { recursive: true });
      await assert.rejects(backup(c, lockedRoot, '/images'), BackupBusy);
      await access(lockedRoot + '/.backup-lock');
      const retention = '/backups/retention-fixture',
        archives: string[] = [];
      for (let i = 0; i < 4; i++) {
        const id = `2026-01-0${i + 1}T00-00-00.000Z-${randomUUID()}`,
          path = retention + '/' + id;
        await cp(root, path, { recursive: true });
        const signed = JSON.parse(
          await readFile(path + '/manifest.json', 'utf8'),
        );
        signed.payload.id = id;
        signed.payload.createdAt = `2026-01-0${i + 1}T00:00:00Z`;
        signed.payload.purpose = i === 0 ? 'maintenance' : 'nightly';
        signed.mac = createHmac('sha256', c.backupKey!)
          .update(JSON.stringify(signed.payload))
          .digest('hex');
        await writeFile(path + '/manifest.json', JSON.stringify(signed));
        archives.push(path);
      }
      await pruneNightly(c, retention);
      await access(archives[0]);
      await assert.rejects(access(archives[1]));
      await access(archives[2]);
      await access(archives[3]);
      await rm(retention, { recursive: true });
      await cp(root, temp, { recursive: true });
      await appendFile(temp + '/database.dump', 'corrupt');
      await assert.rejects(verifyBackup(c, temp));
      await cp(root, '/backups/missing', { recursive: true });
      const m = await verifyBackup(c, root);
      await unlink('/backups/missing/images/' + m.images[0].file_key);
      await assert.rejects(verifyBackup(c, '/backups/missing'));
      await cp(root, '/backups/manifest-tampered', { recursive: true });
      const changed = JSON.parse(
        await readFile('/backups/manifest-tampered/manifest.json', 'utf8'),
      );
      changed.payload.id = 'tampered';
      await writeFile(
        '/backups/manifest-tampered/manifest.json',
        JSON.stringify(changed),
      );
      await assert.rejects(verifyBackup(c, '/backups/manifest-tampered'));
      const image = m.images[0];
      await appendFile('/images/' + image.file_key, 'corrupt');
      await assert.rejects(backup(c, '/backups/corrupt-source', '/images'));
      console.log(
        'M5 failure injection: serialized status, preserved last success, overlap refusal, retention, corrupt dump, missing image, forged manifest and corrupt source refused',
      );
    } else if (action === 'hold') {
      await admin.query('BEGIN');
      await admin.query('SELECT pg_advisory_xact_lock(470042,hashtext($1))', [
        process.argv[3],
      ]);
      console.log('locked');
      await new Promise((r) => setTimeout(r, 2000));
      await admin.query('COMMIT');
    } else if (action === 'verify-shutdown') {
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.idempotency_records WHERE command_id=$1',
            [process.argv[3]],
          )
        ).rows[0].n,
        1,
      );
      const seed = JSON.parse(await readFile('/backups/seed.json', 'utf8'));
      assert.equal(
        (
          await admin.query(
            'SELECT amount::text FROM gf.stock_totals WHERE product_id=$1',
            [seed.productId],
          )
        ).rows[0].amount,
        '1400',
      );
    } else throw Error('Unknown fixture action');
  } finally {
    await database.close();
    await admin.end();
  }
});
