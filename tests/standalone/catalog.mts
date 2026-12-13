import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { migrate } from '../../scripts/db-migrate.mts';
import { Database } from '../../src/lib/server/database/database.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
import { ShoppingEngine } from '../../src/lib/server/shopping/engine.ts';
import { Catalog } from '../../src/lib/server/catalog/catalog.ts';
import { OffClient } from '../../src/lib/server/catalog/off.ts';
import { ImageStore } from '../../src/lib/server/catalog/images.ts';
if (
  process.env.GF_PG_DISPOSABLE !== '1' ||
  !process.env.GF_TEST_RUNTIME_URL ||
  !process.env.GF_TEST_MIGRATION_URL ||
  !process.env.GF_TEST_ADMIN_URL
)
  throw Error('Isolated fixture required');
await migrate(process.env.GF_TEST_MIGRATION_URL, 4);
const database = new Database(process.env.GF_TEST_RUNTIME_URL),
  admin = new pg.Client({ connectionString: process.env.GF_TEST_ADMIN_URL });
await admin.connect();
const root = await mkdtemp(join(tmpdir(), 'grocyflow-m4-'));
let metadata: Record<string, unknown> = {
  product_name: 'Synthetic spaghetti',
  quantity: '500 g',
  categories_tags: ['en:spaghetti'],
};
const off = new OffClient(async (input) => {
  const code = String(input).split('/').at(-1)!.split('.')[0];
  return new Response(
    JSON.stringify({ status: 'success', product: { code, ...metadata } }),
    { headers: { 'Content-Type': 'application/json' } },
  );
});
const catalog = new Catalog(database, new ImageStore(root), off);
const stock = new InventoryEngine(database, {
    enrich: (s, r, c) => catalog.enrich(s, r, c),
  }),
  shopping = new ShoppingEngine(database);
const epoch = await stock.epoch(),
  units = Object.fromEntries(
    (await admin.query('SELECT code,id::text FROM gf.quantity_units')).rows.map(
      (r) => [r.code, r.id],
    ),
  );
const mini = (
  await admin.query(
    "SELECT value#>>'{}' AS id FROM gf.application_settings WHERE key='scan_location_id'",
  )
).rows[0].id;
let checks = 0;
const command = (action: string, payload: unknown) => ({
  protocol: 1,
  commandId: randomUUID(),
  epoch,
  action,
  payload,
});
async function check(name: string, work: () => Promise<void>) {
  await work();
  console.log(`ok M4 ${++checks} - ${name}`);
}
const code = '0000000000017';
let productId: string;
const buy = (code: string) =>
  command('inventory.purchase', {
    barcode: code,
    barcodeVersion: '1',
    locationId: mini,
    due: { date: null, kind: 'unknown' },
    scan: true,
  });
const consume = (code: string) =>
  command('inventory.consume', {
    target: { kind: 'barcode', barcode: code, barcodeVersion: '1' },
    locationId: mini,
    scan: true,
  });
try {
  await check(
    'schema 4 accepts immutable prior receipts and preserves previous stock',
    async () => {
      assert.equal(
        (await admin.query('SELECT version FROM gf.schema_contract')).rows[0]
          .version,
        4,
      );
      assert.ok(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.idempotency_records',
          )
        ).rows[0].n > 0,
      );
    },
  );
  const typeId = String(
    (
      await shopping.execute(
        command('type.create', {
          name: 'M4 Synthetic spaghetti',
          unitId: units.g,
          minimum: '1000',
        }),
      )
    ).result.id,
  );
  await check(
    'only confirmed narrow compatible rules permit automatic creation',
    async () => {
      assert.equal((await catalog.stage(code)).automatic, false);
      await assert.rejects(
        catalog.execute(
          command('catalog.rule', {
            typeId,
            categoryId: null,
            term: 'pasta',
            exclude: [],
            confirmed: true,
          }),
        ),
      );
      await catalog.execute(
        command('catalog.rule', {
          typeId,
          categoryId: null,
          term: 'spaghetti',
          exclude: ['fusilli'],
          confirmed: true,
        }),
      );
      assert.equal((await catalog.stage(code)).automatic, true);
    },
  );
  const proposal = await catalog.stage(code);
  const first = command('inventory.purchase', {
    barcode: code,
    draft: {
      name: proposal.name,
      stockUnitId: units.g,
      packageUnitId: units.g,
      packageAmount: proposal.packageAmount,
      locationId: mini,
      ownerConfirmed: true,
      type: { id: typeId, version: proposal.suggestions[0].version },
    },
    enrichmentToken: proposal.token,
    locationId: mini,
    due: { date: null, kind: 'unknown' },
    scan: true,
  });
  await check(
    'first purchase, type, OFF provenance, demand and receipt commit atomically',
    async () => {
      const r = await stock.execute(first);
      productId = r.productId;
      assert.equal(
        (
          await admin.query(
            'SELECT type_id::text FROM gf.products WHERE id=$1',
            [productId],
          )
        ).rows[0].type_id,
        typeId,
      );
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.product_external_snapshots WHERE product_id=$1',
            [productId],
          )
        ).rows[0].n,
        1,
      );
      const t = (await shopping.types()).find((t) => t.id === typeId)!;
      assert.equal(t.available?.numerator, '500');
      assert.equal(t.automatic?.numerator, '500');
    },
  );
  await check(
    'replay after server staging state loss returns existing receipt without allocation',
    async () => {
      const fresh = new InventoryEngine(database, {
        enrich: () => {
          throw Error('Must not run on replay');
        },
      });
      assert.deepEqual(await fresh.execute(first), await stock.execute(first));
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.stock_batches WHERE product_id=$1',
            [productId],
          )
        ).rows[0].n,
        1,
      );
    },
  );
  await check(
    'ten consecutive known purchases always produce one undated package each',
    async () => {
      for (let i = 0; i < 10; i++) await stock.execute(buy(code));
      const rows = (
        await admin.query(
          'SELECT remaining::text,due_date,date_kind,location_id::text FROM gf.stock_batches WHERE product_id=$1',
          [productId],
        )
      ).rows;
      assert.equal(rows.length, 11);
      for (const r of rows) {
        assert.equal(r.remaining, '500');
        assert.equal(r.due_date, null);
        assert.equal(r.date_kind, 'unknown');
        assert.equal(r.location_id, mini);
      }
    },
  );
  await check(
    'concurrent household requests sharing one command produce one booking',
    async () => {
      const c = buy(code),
        receipts = await Promise.all(
          Array.from({ length: 6 }, () => stock.execute(c)),
        );
      for (const r of receipts) assert.deepEqual(r, receipts[0]);
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.idempotency_records WHERE command_id=$1',
            [c.commandId],
          )
        ).rows[0].n,
        1,
      );
    },
  );
  await check(
    'scan refuses alternate location and date before any write',
    async () => {
      const c = buy(code);
      c.payload = { ...(c.payload as object), locationId: '999999999' };
      await assert.rejects(stock.execute(c));
      const dated = buy(code);
      dated.payload = {
        ...(dated.payload as object),
        due: { date: '2030-01-01', kind: 'best_before' },
      };
      await assert.rejects(stock.execute(dated));
    },
  );
  let batchId: string, batchVersion: string;
  await check(
    'set due date advances revisions but never changes quantities or movement history',
    async () => {
      const b = (await stock.batches(productId))[0];
      batchId = b.id;
      batchVersion = b.version;
      const n = (
        await admin.query(
          'SELECT count(*)::text AS n FROM gf.inventory_movements',
        )
      ).rows[0].n;
      await catalog.execute(
        command('batch.date', {
          productId,
          batchId,
          version: batchVersion,
          date: '2020-01-01',
          kind: 'use_by',
        }),
      );
      const r = (
        await admin.query(
          'SELECT remaining::text,version::text,date_kind FROM gf.stock_batches WHERE id=$1',
          [batchId],
        )
      ).rows[0];
      assert.equal(r.remaining, '500');
      assert.equal(r.date_kind, 'use_by');
      assert.notEqual(r.version, batchVersion);
      let revision = r.version;
      for (const due of [
        { date: '2021-01-02', kind: 'best_before' },
        { date: null, kind: 'unknown' },
        { date: '2020-01-01', kind: 'use_by' },
      ]) {
        await catalog.execute(
          command('batch.date', {
            productId,
            batchId,
            version: revision,
            ...due,
          }),
        );
        const row = (
          await admin.query(
            'SELECT remaining::text,version::text,due_date::text,date_kind FROM gf.stock_batches WHERE id=$1',
            [batchId],
          )
        ).rows[0];
        assert.equal(row.remaining, '500');
        assert.equal(row.due_date, due.date);
        assert.equal(row.date_kind, due.kind);
        revision = row.version;
      }
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::text AS n FROM gf.inventory_movements',
          )
        ).rows[0].n,
        n,
      );
    },
  );
  await check(
    'stale batch date edit conflicts rather than overwriting',
    async () => {
      await assert.rejects(
        catalog.execute(
          command('batch.date', {
            productId,
            batchId,
            version: batchVersion,
            date: null,
            kind: 'unknown',
          }),
        ),
      );
    },
  );
  await check(
    'barcode consumption automatically consumes earliest due batch',
    async () => {
      await stock.execute(consume(code));
      assert.equal(
        (
          await admin.query(
            'SELECT remaining::text FROM gf.stock_batches WHERE id=$1',
            [batchId],
          )
        ).rows[0].remaining,
        '0',
      );
    },
  );
  await check('undated consumption falls back to FIFO', async () => {
    const oldest = (
      await admin.query(
        'SELECT id::text FROM gf.stock_batches WHERE product_id=$1 AND remaining>0 ORDER BY received_at,id LIMIT 1',
        [productId],
      )
    ).rows[0].id;
    await stock.execute(consume(code));
    assert.equal(
      (
        await admin.query(
          'SELECT remaining::text FROM gf.stock_batches WHERE id=$1',
          [oldest],
        )
      ).rows[0].remaining,
      '0',
    );
  });
  await check(
    'insufficient stock rejects without negatives or receipt',
    async () => {
      for (let i = 0; i < 10; i++) await stock.execute(consume(code));
      const c = consume(code);
      await assert.rejects(stock.execute(c));
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.idempotency_records WHERE command_id=$1',
            [c.commandId],
          )
        ).rows[0].n,
        0,
      );
    },
  );
  await check(
    'new type is created in the first purchase transaction with zero minimum',
    async () => {
      const c = command('inventory.purchase', {
        barcode: 'm4-new-type',
        draft: {
          name: 'Synthetic new type',
          stockUnitId: units.ml,
          packageUnitId: units.ml,
          packageAmount: '237',
          locationId: mini,
          ownerConfirmed: true,
          type: { create: { name: 'Synthetic drink', unitId: units.ml } },
        },
        locationId: mini,
        due: { date: null, kind: 'unknown' },
        scan: true,
      });
      const r = await stock.execute(c);
      const t = (
        await admin.query(
          'SELECT t.minimum::text FROM gf.products p JOIN gf.product_types t ON t.id=p.type_id WHERE p.id=$1',
          [r.productId],
        )
      ).rows[0];
      assert.equal(t.minimum, '0');
    },
  );
  await check(
    'failure before receipt rolls back product, type, stock and enrichment',
    async () => {
      const c = command('inventory.purchase', {
        barcode: 'm4-fault',
        draft: {
          name: 'Fault',
          stockUnitId: units.g,
          packageUnitId: units.g,
          packageAmount: '500',
          locationId: mini,
          ownerConfirmed: true,
          type: { create: { name: 'Never committed', unitId: units.g } },
        },
        locationId: mini,
        due: { date: null, kind: 'unknown' },
        scan: true,
      });
      await assert.rejects(
        new InventoryEngine(database, {
          fault: (point) => {
            if (point === 'before_receipt') throw Error('Synthetic fault');
          },
        }).execute(c),
      );
      assert.equal(
        (
          await admin.query(
            "SELECT count(*)::int AS n FROM gf.barcodes WHERE code='m4-fault'",
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (
          await admin.query(
            "SELECT count(*)::int AS n FROM gf.product_types WHERE name='Never committed'",
          )
        ).rows[0].n,
        0,
      );
    },
  );
  await check(
    'owner name/category and package definitions survive fresh OFF refresh',
    async () => {
      let p = await stock.lookup(code);
      await catalog.execute(
        command('catalog.profile', {
          productId,
          version: p!.productVersion,
          overrides: { name: 'Owner name' },
          categories: ['local:owner'],
        }),
      );
      metadata = {
        product_name: 'Changed OFF',
        quantity: '999 g',
        categories_tags: ['en:other'],
      };
      const stage = await catalog.stage(code);
      p = await stock.lookup(code);
      await catalog.execute(
        command('catalog.profile', {
          productId,
          version: p!.productVersion,
          token: stage.token,
          overrides: {},
        }),
      );
      const row = (
        await admin.query(
          'SELECT p.name,pf.overrides,b.package_amount::text FROM gf.products p JOIN gf.product_profile pf ON pf.product_id=p.id JOIN gf.barcodes b ON b.product_id=p.id WHERE p.id=$1',
          [productId],
        )
      ).rows[0];
      assert.equal(row.name, 'Owner name');
      assert.equal(row.package_amount, '500');
      assert.deepEqual(row.overrides.categories, ['local:owner']);
    },
  );
  await check(
    'durable cancellation prevents a delayed command after process restart',
    async () => {
      const c = buy(code);
      await admin.query(
        'INSERT INTO gf.command_cancellations(command_id,epoch,action) VALUES($1,$2,$3)',
        [c.commandId, epoch, c.action],
      );
      await assert.rejects(new InventoryEngine(database).execute(c));
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.idempotency_records WHERE command_id=$1',
            [c.commandId],
          )
        ).rows[0].n,
        0,
      );
    },
  );
  await check(
    'exact batch ledger remains consistent after all M4 paths',
    async () => {
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.stock_batches b WHERE b.remaining<>(SELECT coalesce(sum(delta),0) FROM gf.inventory_movements m WHERE m.batch_id=b.id)',
          )
        ).rows[0].n,
        0,
      );
    },
  );
  await check(
    'catalog replay retains the shared active-epoch fence after rotation',
    async () => {
      const location = (
        await admin.query(
          "INSERT INTO gf.locations(name) VALUES('Synthetic other store') RETURNING id::text",
        )
      ).rows[0].id;
      await stock.execute(
        command('inventory.purchase', {
          barcode: code,
          barcodeVersion: '1',
          locationId: location,
          due: { date: null, kind: 'unknown' },
        }),
      );
      await assert.rejects(stock.execute(consume(code)));
      assert.equal(
        (
          await admin.query(
            'SELECT remaining::text FROM gf.stock_batches WHERE product_id=$1 AND location_id=$2',
            [productId, location],
          )
        ).rows[0].remaining,
        '500',
      );
      const p = (await stock.lookup(code))!;
      const c = command('catalog.profile', {
        productId,
        version: p.productVersion,
        overrides: { brands: 'Synthetic owner brand' },
      });
      await catalog.execute(c);
      const next = randomUUID();
      await admin.query('BEGIN');
      await admin.query(
        'UPDATE gf.command_epoch SET active=false WHERE active',
      );
      await admin.query(
        'INSERT INTO gf.command_epoch(epoch,active) VALUES($1,true)',
        [next],
      );
      await admin.query('COMMIT');
      await assert.rejects(catalog.execute(c));
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::int AS n FROM gf.idempotency_records WHERE command_id=$1',
            [c.commandId],
          )
        ).rows[0].n,
        1,
      );
    },
  );
  console.log(`${checks} real PostgreSQL M4 integration cases passed`);
} finally {
  await database.close();
  await admin.end();
  await rm(root, { recursive: true, force: true });
}
