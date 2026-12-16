import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { Database } from '../../src/lib/server/database/database.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
import { ShoppingEngine } from '../../src/lib/server/shopping/engine.ts';
import { Experience } from '../../src/lib/server/experience.ts';
import { Catalog } from '../../src/lib/server/catalog/catalog.ts';
import { ImageStore } from '../../src/lib/server/catalog/images.ts';
import { Quantity as Q } from '../../src/lib/standalone/quantity.ts';
import { tmpdir } from 'node:os';
if (
  process.env.GF_PG_DISPOSABLE !== '1' ||
  !process.env.GF_TEST_RUNTIME_URL ||
  !process.env.GF_TEST_ADMIN_URL
)
  throw Error('Disposable fixture required');
let now = Date.parse('2026-12-15T12:00:00Z');
const database = new Database(process.env.GF_TEST_RUNTIME_URL, 4, {
  schemaVersion: 5,
  now: () => now,
});
const stock = new InventoryEngine(database),
  shopping = new ShoppingEngine(database),
  experience = new Experience(database),
  catalog = new Catalog(database, new ImageStore(tmpdir()));
const admin = new pg.Client({
  connectionString: process.env.GF_TEST_ADMIN_URL,
});
await admin.connect();
const epoch = await stock.epoch();
const units = Object.fromEntries(
  (await database.read('SELECT code,id::text FROM gf.quantity_units')).map(
    (r) => [r.code, r.id],
  ),
);
const location = (
  await database.read(
    "SELECT value#>>'{}' AS id FROM gf.application_settings WHERE key='scan_location_id'",
  )
)[0].id;
let checks = 0;
const command = (action: string, payload: unknown) => ({
  protocol: 1,
  commandId: randomUUID(),
  epoch,
  action,
  payload,
});
const check = async (name: string, work: () => Promise<void>) => {
  await work();
  console.log(`ok v051 ${++checks} - ${name}`);
};
const state = async (id: string) =>
  (await shopping.types()).find((t) => t.id === id)!;
const exact = (value: Parameters<typeof Q.fromJSON>[0] | null | undefined) =>
  Q.fromJSON(value!).toDecimal();
async function type() {
  return String(
    (
      await shopping.execute(
        command('type.create', {
          name: 'v051 synthetic ' + randomUUID(),
          unitId: units.g,
          minimum: '0',
        }),
      )
    ).result.id,
  );
}
async function minimum(id: string, amount: string) {
  const t = await state(id);
  await shopping.execute(
    command('type.minimum', {
      typeId: id,
      version: t.version,
      minimum: amount,
    }),
  );
}
async function purchase(
  id: string,
  amount = '250',
  date: string | null = null,
  kind = 'unknown',
  unit = units.g,
  factor?: { numerator: string; denominator: string },
) {
  const t = await state(id);
  const barcode = 'v051-' + randomUUID();
  const receipt = await stock.execute(
    command('inventory.purchase', {
      barcode,
      draft: {
        name: 'v051 synthetic product',
        stockUnitId: unit,
        packageUnitId: unit,
        packageAmount: amount,
        locationId: location,
        ownerConfirmed: true,
        type: {
          id,
          version: t.version,
          ...(factor
            ? { conversion: { fromUnitId: unit, toUnitId: units.g, factor } }
            : {}),
        },
      },
      due: { date, kind },
    }),
  );
  return {
    receipt,
    barcode,
    productId: receipt.productId,
    batchId: receipt.movements[0].batchId,
  };
}
async function date(
  productId: string,
  batchId: string,
  value: string | null,
  kind = 'best_before',
) {
  const b = (await stock.batches(productId)).find((b) => b.id === batchId)!;
  return catalog.execute(
    command('batch.date', {
      productId,
      batchId,
      version: b.version,
      date: value,
      kind,
    }),
  );
}
const ledger = async () =>
  JSON.stringify(
    (
      await admin.query(
        'SELECT id::text,operation_id::text,batch_id::text,delta::text,quantity_snapshot FROM gf.inventory_movements ORDER BY id',
      )
    ).rows,
  );
try {
  await check(
    'mixed products aggregate physical 500, available 250, expired 250 and shortage 250',
    async () => {
      const id = await type();
      await purchase(id, '250', '2026-12-15', 'best_before');
      await purchase(id, '250', '2026-12-14', 'best_before');
      await minimum(id, '500');
      const t = await state(id);
      assert.equal(exact(t.physical), '500');
      assert.equal(exact(t.available), '250');
      assert.equal(exact(t.expired), '250');
      assert.equal(exact(t.automatic), '250');
    },
  );
  await check(
    'expired exact-batch consumption preserves availability, then valid repurchase clears shortage without deleting catalog',
    async () => {
      const id = await type();
      const expired = await purchase(id, '250', '2026-12-14', 'use_by');
      await purchase(id, '250');
      await minimum(id, '500');
      const b = (await stock.batches(expired.productId)).find(
        (b) => b.id === expired.batchId,
      )!;
      const c = command('inventory.consume', {
        target: {
          kind: 'batch',
          productId: expired.productId,
          batchId: b.id,
          version: b.version,
        },
      });
      const receipt = await stock.execute(c);
      assert.deepEqual(await stock.execute(c), receipt);
      let t = await state(id);
      assert.equal(exact(t.physical), '250');
      assert.equal(exact(t.available), '250');
      assert.equal(exact(t.automatic), '250');
      assert.equal(
        (await stock.lookup(expired.barcode))?.productId,
        expired.productId,
      );
      await stock.execute(
        command('inventory.purchase', {
          barcode: expired.barcode,
          barcodeVersion: '1',
          due: { date: null, kind: 'unknown' },
        }),
      );
      t = await state(id);
      assert.equal(exact(t.physical), '500');
      assert.equal(exact(t.available), '500');
      assert.equal(exact(t.automatic), '0');
    },
  );
  await check(
    'date changes refresh shortage while retaining manual grams, packages and cart state',
    async () => {
      const id = await type();
      const product = await purchase(id, '500', '2026-12-16', 'best_before');
      await minimum(id, '500');
      let t = await state(id);
      await shopping.execute(
        command('shopping.demand', {
          typeId: id,
          typeVersion: t.version,
          entryVersion: null,
          amount: Q.decimal('100').toJSON(),
          packages: '2',
        }),
      );
      let row = (await shopping.list()).items.find((i) => i.type?.id === id)!;
      await shopping.execute(
        command('shopping.check', {
          entryId: row.id,
          version: row.version,
          done: true,
        }),
      );
      const before = await ledger();
      await date(product.productId, product.batchId, '2026-12-14');
      t = await state(id);
      row = (await shopping.list()).items.find((i) => i.type?.id === id)!;
      assert.equal(exact(t.available), '0');
      assert.equal(exact(t.expired), '500');
      assert.equal(exact(t.automatic), '500');
      assert.equal(exact(row.manual), '100');
      assert.equal(row.packages, '2');
      assert.equal(row.done, true);
      await date(product.productId, product.batchId, '2026-12-15');
      assert.equal(exact((await state(id)).automatic), '0');
      assert.equal(await ledger(), before);
    },
  );
  await check(
    'canonical kg-to-g conversion remains exact across expired batches',
    async () => {
      const id = await type();
      await purchase(id, '0.125', '2026-12-14', 'use_by', units.kg);
      await purchase(id, '0.375', null, 'unknown', units.kg);
      await minimum(id, '500');
      const t = await state(id);
      assert.equal(exact(t.physical), '500');
      assert.equal(exact(t.available), '375');
      assert.equal(exact(t.expired), '125');
      assert.equal(exact(t.automatic), '125');
    },
  );
  for (const kind of ['best_before', 'use_by'])
    await check(
      `${kind}: today valid, local midnight creates exactly one shared automatic row without stock effects`,
      async () => {
        now = Date.parse('2026-12-15T22:59:59Z');
        const id = await type();
        await purchase(id, '500', '2026-12-15', kind);
        await minimum(id, '500');
        assert.equal(exact((await state(id)).automatic), '0');
        await experience.ensurePlanningDay();
        const before = await ledger();
        now = Date.parse('2026-12-15T23:00:00Z');
        await Promise.all([
          experience.ensurePlanningDay(),
          experience.ensurePlanningDay(),
          new Experience(database).ensurePlanningDay(),
        ]);
        const rows = (await shopping.list()).items.filter(
          (i) => i.type?.id === id,
        );
        assert.equal(rows.length, 1);
        assert.equal(exact(rows[0].type!.available), '0');
        assert.equal(exact(rows[0].type!.physical), '500');
        assert.equal(exact(rows[0].type!.automatic), '500');
        const version = rows[0].version;
        await experience.check();
        assert.equal(
          (await shopping.list()).items.find((i) => i.type?.id === id)!.version,
          version,
        );
        assert.equal(await ledger(), before);
      },
    );
  await check(
    'unknown date with old date text and undated stock remain available',
    async () => {
      now = Date.parse('2026-12-16T12:00:00Z');
      const id = await type();
      await purchase(id, '250', '2000-01-01', 'unknown');
      await purchase(id, '250');
      await minimum(id, '500');
      assert.equal(exact((await state(id)).available), '500');
      assert.equal(exact((await state(id)).expired), '0');
    },
  );
  await check(
    'expired purchases never reduce additional manual demand or pack requests',
    async () => {
      const id = await type();
      await purchase(id);
      await minimum(id, '500');
      let t = await state(id);
      let row = (await shopping.list()).items.find((i) => i.type?.id === id)!;
      await shopping.execute(
        command('shopping.demand', {
          typeId: id,
          typeVersion: t.version,
          entryVersion: row.version,
          amount: Q.decimal('100').toJSON(),
          packages: '2',
        }),
      );
      await purchase(id, '250', '2020-01-01', 'best_before');
      t = await state(id);
      row = (await shopping.list()).items.find((i) => i.type?.id === id)!;
      assert.equal(exact(t.automatic), '250');
      assert.equal(exact(row.manual), '100');
      assert.equal(row.packages, '2');
    },
  );
  await check(
    'minimum notifications share availability and never duplicate on repeated day checks',
    async () => {
      const prefs = await experience.preferences();
      await experience.execute(
        command('preferences.set', {
          version: prefs.version,
          value: { ...prefs.value, minimum: true },
        }),
      );
      const id = await type();
      const p = await purchase(id, '500', '2026-12-15', 'use_by');
      await minimum(id, '500');
      await experience.check();
      await experience.check();
      let notices = (await experience.notifications()).filter(
        (n) => n.target.typeId === id,
      );
      assert.equal(notices.length, 1);
      assert.equal(notices[0].active, true);
      await date(p.productId, p.batchId, '2026-12-17', 'use_by');
      await experience.check();
      notices = (await experience.notifications()).filter(
        (n) => n.target.typeId === id,
      );
      assert.equal(notices.length, 1);
      assert.equal(notices[0].active, false);
    },
  );
  await check(
    'two concurrent check clients still use CAS and create no inventory movement',
    async () => {
      const id = await type();
      await purchase(id, '250');
      await minimum(id, '500');
      const row = (await shopping.list()).items.find((i) => i.type?.id === id)!;
      const before = await ledger();
      const results = await Promise.allSettled(
        [true, false].map((done) =>
          shopping.execute(
            command('shopping.check', {
              entryId: row.id,
              version: row.version,
              done,
            }),
          ),
        ),
      );
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      assert.equal(await ledger(), before);
    },
  );
  await check(
    'planning mismatch never guesses volume-to-weight conversion',
    async () => {
      const id = await type();
      await assert.rejects(purchase(id, '250', null, 'unknown', units.ml));
    },
  );
  await check(
    'product-specific thirds remain exact when an expired counted batch is consumed',
    async () => {
      now = Date.parse('2026-12-16T12:00:00Z');
      const id = await type();
      const factor = { numerator: '1', denominator: '3' };
      const p = await purchase(
        id,
        '1',
        '2026-12-15',
        'best_before',
        units.piece,
        factor,
      );
      await purchase(id, '2', null, 'unknown', units.piece, factor);
      await minimum(id, '1');
      let t = await state(id);
      assert.deepEqual(t.available, { numerator: '2', denominator: '3' });
      assert.deepEqual(t.expired, factor);
      assert.deepEqual(t.automatic, factor);
      const b = (await stock.batches(p.productId)).find(
        (b) => b.id === p.batchId,
      )!;
      await stock.execute(
        command('inventory.consume', {
          target: {
            kind: 'batch',
            productId: p.productId,
            batchId: b.id,
            version: b.version,
          },
        }),
      );
      t = await state(id);
      assert.deepEqual(t.available, { numerator: '2', denominator: '3' });
      assert.equal(exact(t.expired), '0');
    },
  );
  for (const [before, after, day] of [
    ['2026-03-28T22:59:59Z', '2026-03-28T23:00:00Z', '2026-03-28'],
    ['2026-10-24T21:59:59Z', '2026-10-24T22:00:00Z', '2026-10-24'],
  ])
    await check(
      `configured local calendar boundary near DST ${day} changes only planning`,
      async () => {
        now = Date.parse(before);
        const id = await type();
        await purchase(id, '500', day, 'best_before');
        await minimum(id, '500');
        await experience.ensurePlanningDay();
        const beforeLedger = await ledger();
        assert.equal(exact((await state(id)).automatic), '0');
        now = Date.parse(after);
        await experience.ensurePlanningDay();
        assert.equal(exact((await state(id)).automatic), '500');
        assert.equal(await ledger(), beforeLedger);
      },
    );
  console.log(`${checks} v0.5.1 PostgreSQL checks passed`);
} finally {
  await database.close();
  await admin.end();
}
