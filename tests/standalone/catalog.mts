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
    'v041 empty category and new type use exact automatic physical conversions',
    async () => {
      metadata = {
        product_name: 'Synthetic ketchup',
        quantity: '500 ml',
        categories_tags: [],
      };
      const proposal = await catalog.stage('0000000000109');
      assert.deepEqual(proposal.categories, []);
      assert.equal(proposal.packageAmount, '500');
      for (const [from, to, amount, expected] of [
        ['ml', 'ml', '500', '500'],
        ['g', 'g', '500', '500'],
        ['l', 'ml', '0.5', '500'],
        ['kg', 'g', '0.5', '500'],
        ['ml', 'l', '500', '0.5'],
        ['g', 'kg', '500', '0.5'],
      ]) {
        const barcode =
          from === 'ml' && to === 'ml'
            ? '0000000000109'
            : 'v041-' + from + '-' + to;
        const receipt = await stock.execute(
          command('inventory.purchase', {
            barcode,
            ...(barcode === '0000000000109'
              ? { enrichmentToken: proposal.token }
              : {}),
            draft: {
              name: 'Synthetic conversion',
              stockUnitId: units[from],
              packageUnitId: units[from],
              packageAmount: amount,
              locationId: mini,
              ownerConfirmed: true,
              ownerCategories: [],
              type: {
                create: {
                  name: 'Synthetic ' + from + '-' + to,
                  unitId: units[to],
                },
              },
            },
            due: { date: null, kind: 'unknown' },
          }),
        );
        assert.ok(await stock.lookup(barcode));
        const type = (await shopping.types()).find(
          (t) => t.name === 'Synthetic ' + from + '-' + to,
        );
        assert.deepEqual(type?.available, {
          numerator: expected === '0.5' ? '1' : expected,
          denominator: expected === '0.5' ? '2' : '1',
        });
        assert.equal(
          (
            await admin.query(
              'SELECT count(*)::int AS n FROM gf.product_categories WHERE product_id=$1',
              [receipt.productId],
            )
          ).rows[0].n,
          0,
        );
      }
    },
  );
  await check(
    'v041 full selected batch consumes exactly once, preserves other batches and demand',
    async () => {
      const receipt = await stock.execute(
        command('inventory.purchase', {
          barcode: 'v041-jam',
          draft: {
            name: 'Synthetic jam',
            stockUnitId: units.g,
            packageUnitId: units.g,
            packageAmount: '285',
            locationId: mini,
            ownerConfirmed: true,
            type: { create: { name: 'Synthetic jam type', unitId: units.g } },
          },
          due: { date: null, kind: 'unknown' },
        }),
      );
      await stock.execute(buy('v041-jam'));
      await stock.execute(buy('v041-jam'));
      const type = (await shopping.types()).find(
        (t) => t.name === 'Synthetic jam type',
      )!;
      await shopping.execute(
        command('type.minimum', {
          typeId: type.id,
          version: type.version,
          minimum: '855',
        }),
      );
      const batches = await stock.batches(receipt.productId),
        target = batches[1];
      await shopping.execute(
        command('shopping.demand', {
          typeId: type.id,
          typeVersion: (await shopping.types()).find((t) => t.id === type.id)!
            .version,
          entryVersion: null,
          amount: { numerator: '20', denominator: '1' },
          packages: '2',
        }),
      );
      const request = command('inventory.consume', {
        target: {
          kind: 'batch',
          productId: receipt.productId,
          batchId: target.id,
          version: target.version,
        },
      });
      const results = await Promise.all([
        stock.execute(request),
        stock.execute(request),
      ]);
      assert.deepEqual(results[0], results[1]);
      const after = await stock.batches(receipt.productId);
      assert.equal(after.find((b) => b.id === target.id)?.remaining, '0');
      assert.equal(after.filter((b) => b.remaining === '285').length, 2);
      assert.equal(
        (await stock.history(receipt.productId)).filter(
          (m) => m.kind === 'consume',
        ).length,
        1,
      );
      assert.deepEqual(
        (await shopping.types()).find((t) => t.id === type.id)?.automatic,
        { numerator: '285', denominator: '1' },
      );
      await assert.rejects(
        stock.execute({ ...request, commandId: randomUUID() }),
      );
      const demand = (await shopping.list()).items.find(
        (i) => i.type?.id === type.id,
      )!;
      assert.deepEqual(demand.manual, { numerator: '20', denominator: '1' });
      assert.equal(demand.packages, '2');
    },
  );
  await check(
    'v041 parallel distinct batch requests never substitute another batch',
    async () => {
      const product = (await stock.lookup('v041-jam'))!,
        target = (await stock.batches(product.productId)).find(
          (b) => b.remaining === '285',
        )!;
      const payload = {
        target: {
          kind: 'batch',
          productId: product.productId,
          batchId: target.id,
          version: target.version,
        },
      };
      const results = await Promise.allSettled([
        stock.execute(command('inventory.consume', payload)),
        stock.execute(command('inventory.consume', payload)),
      ]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      assert.equal(
        (await stock.batches(product.productId)).filter(
          (b) => b.remaining === '285',
        ).length,
        1,
      );
    },
  );
  await check(
    'v041 stale full-batch command fails after a valid partial consumption',
    async () => {
      const product = (await stock.lookup('v041-jam'))!,
        target = (await stock.batches(product.productId)).find(
          (b) => b.remaining === '285',
        )!;
      await stock.execute(
        command('inventory.consume', {
          target: {
            kind: 'product',
            productId: product.productId,
            unitId: units.g,
            amount: '50',
          },
          batch: { id: target.id, version: target.version },
        }),
      );
      await assert.rejects(
        stock.execute(
          command('inventory.consume', {
            target: {
              kind: 'batch',
              productId: product.productId,
              batchId: target.id,
              version: target.version,
            },
          }),
        ),
      );
      assert.equal(
        (await stock.batches(product.productId)).find((b) => b.id === target.id)
          ?.remaining,
        '235',
      );
    },
  );
  await check(
    'v041 incompatible physical type rejects without partial product/type creation',
    async () => {
      await assert.rejects(
        stock.execute(
          command('inventory.purchase', {
            barcode: 'v041-incompatible',
            draft: {
              name: 'Synthetic incompatible',
              stockUnitId: units.g,
              packageUnitId: units.g,
              packageAmount: '500',
              locationId: mini,
              ownerConfirmed: true,
              type: {
                create: {
                  name: 'Synthetic forbidden volume',
                  unitId: units.ml,
                },
              },
            },
            due: { date: null, kind: 'unknown' },
          }),
        ),
      );
      assert.equal(await stock.lookup('v041-incompatible'), null);
      assert.equal(
        (
          await admin.query(
            "SELECT count(*)::int AS n FROM gf.product_types WHERE name='Synthetic forbidden volume'",
          )
        ).rows[0].n,
        0,
      );
    },
  );
  await check(
    'v042 long OFF evidence creates ketchup with atomic initial minimum; old invalid category list leaves no rows',
    async () => {
      metadata = {
        product_name: 'Synthetic v042 ketchup',
        quantity: '500 ml',
        categories_tags: [
          'en:plant-based-foods-and-beverages',
          ...Array.from({ length: 60 }, (_, i) => `en:ketchup-${i}`),
        ],
      };
      const proposal = await catalog.stage('0000000000161');
      assert.equal(proposal.categories.length, 61);
      assert.deepEqual(proposal.categorySuggestions, []);
      const draft = {
        name: proposal.name,
        stockUnitId: units.ml,
        packageUnitId: units.ml,
        packageAmount: '500',
        locationId: mini,
        ownerConfirmed: true,
        type: {
          create: {
            name: 'Synthetic v042 ketchup type',
            unitId: units.ml,
            minimum: '1000',
          },
        },
      };
      const before = (
        await admin.query(
          'SELECT (SELECT count(*) FROM gf.products)::text AS p, (SELECT count(*) FROM gf.product_types)::text AS t, (SELECT count(*) FROM gf.inventory_movements)::text AS m',
        )
      ).rows[0];
      await assert.rejects(
        stock.execute(
          command('inventory.purchase', {
            barcode: '0000000000161',
            draft: { ...draft, ownerCategories: proposal.categories },
            enrichmentToken: proposal.token,
            locationId: mini,
            due: { date: null, kind: 'unknown' },
          }),
        ),
        /Kategorie:/,
      );
      const after = (
        await admin.query(
          'SELECT (SELECT count(*) FROM gf.products)::text AS p, (SELECT count(*) FROM gf.product_types)::text AS t, (SELECT count(*) FROM gf.inventory_movements)::text AS m',
        )
      ).rows[0];
      assert.deepEqual(after, before);
      const c = command('inventory.purchase', {
        barcode: '0000000000161',
        draft: { ...draft, ownerCategories: [] },
        enrichmentToken: proposal.token,
        locationId: mini,
        due: { date: null, kind: 'unknown' },
      });
      const r = await stock.execute(c);
      assert.deepEqual(await stock.execute(c), r);
      const product = (await stock.lookup('0000000000161'))!;
      let t = (await shopping.types()).find((t) => t.id === product.typeId)!;
      assert.deepEqual(t.minimum, { numerator: '1000', denominator: '1' });
      assert.deepEqual(t.automatic, { numerator: '500', denominator: '1' });
      const snapshot = (
        await admin.query(
          'SELECT response FROM gf.product_external_snapshots WHERE product_id=$1',
          [r.productId],
        )
      ).rows[0];
      assert.equal(snapshot.response.product.categories_tags.length, 61);
      await shopping.execute(
        command('type.minimum', {
          typeId: t.id,
          version: t.version,
          minimum: '0',
        }),
      );
      await assert.rejects(
        shopping.execute(
          command('type.minimum', {
            typeId: t.id,
            version: t.version,
            minimum: '100',
          }),
        ),
      );
      t = (await shopping.types()).find((x) => x.id === t.id)!;
      assert.deepEqual(t.minimum, { numerator: '0', denominator: '1' });
    },
  );
  await check(
    'v042 two ketchup products aggregate 1250 ml and consume exactly to 500 ml shortage',
    async () => {
      const first = (await stock.lookup('0000000000161'))!;
      let t = (await shopping.types()).find((x) => x.id === first.typeId)!;
      await shopping.execute(
        command('type.minimum', {
          typeId: t.id,
          version: t.version,
          minimum: '1000',
        }),
      );
      t = (await shopping.types()).find((x) => x.id === first.typeId)!;
      const r = await stock.execute(
        command('inventory.purchase', {
          barcode: 'v042-second-ketchup',
          draft: {
            name: 'Synthetic second ketchup',
            stockUnitId: units.ml,
            packageUnitId: units.ml,
            packageAmount: '750',
            locationId: mini,
            ownerConfirmed: true,
            type: { id: t.id, version: t.version },
          },
          locationId: mini,
          due: { date: null, kind: 'unknown' },
        }),
      );
      t = (await shopping.types()).find((x) => x.id === first.typeId)!;
      assert.deepEqual(t.available, { numerator: '1250', denominator: '1' });
      assert.deepEqual(t.automatic, { numerator: '0', denominator: '1' });
      const b = (await stock.batches(r.productId))[0];
      await stock.execute(
        command('inventory.consume', {
          target: {
            kind: 'batch',
            productId: r.productId,
            batchId: b.id,
            version: b.version,
          },
        }),
      );
      t = (await shopping.types()).find((x) => x.id === first.typeId)!;
      assert.deepEqual(t.available, { numerator: '500', denominator: '1' });
      assert.deepEqual(t.automatic, { numerator: '500', denominator: '1' });
    },
  );
  await check(
    'v042 invalid initial minimum or manual category never persists partial catalog rows',
    async () => {
      const before = (
        await admin.query(
          'SELECT (SELECT count(*) FROM gf.products)::text AS p,(SELECT count(*) FROM gf.product_types)::text AS t,(SELECT count(*) FROM gf.inventory_movements)::text AS m',
        )
      ).rows[0];
      for (const extra of [
        {
          type: {
            create: {
              name: 'Invalid minimum',
              unitId: units.ml,
              minimum: '-1',
            },
          },
        },
        { ownerCategories: ['local:' + 'x'.repeat(121)] },
      ]) {
        await assert.rejects(
          stock.execute(
            command('inventory.purchase', {
              barcode: 'v042-invalid',
              draft: {
                name: 'Never created',
                stockUnitId: units.ml,
                packageUnitId: units.ml,
                packageAmount: '500',
                locationId: mini,
                ownerConfirmed: true,
                type: {
                  create: {
                    name: 'Never type',
                    unitId: units.ml,
                    minimum: '1000',
                  },
                },
                ...extra,
              },
              locationId: mini,
              due: { date: null, kind: 'unknown' },
            }),
          ),
        );
      }
      assert.deepEqual(
        (
          await admin.query(
            'SELECT (SELECT count(*) FROM gf.products)::text AS p,(SELECT count(*) FROM gf.product_types)::text AS t,(SELECT count(*) FROM gf.inventory_movements)::text AS m',
          )
        ).rows[0],
        before,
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
