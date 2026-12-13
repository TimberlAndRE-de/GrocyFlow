import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import pg from 'pg';
import { migrate } from '../../scripts/db-migrate.mts';
import { Database } from '../../src/lib/server/database/database.ts';
import {
  InventoryEngine,
  OutcomeUnknown,
  type Timing,
  type FaultPoint,
} from '../../src/lib/server/inventory/engine.ts';
import { ShoppingEngine } from '../../src/lib/server/shopping/engine.ts';
import {
  InventoryError,
  type Command,
} from '../../src/lib/server/inventory/contract.ts';
import type { ShoppingCommand } from '../../src/lib/server/shopping/contract.ts';
import { Quantity as Q } from '../../src/lib/standalone/quantity.ts';
if (
  process.env.GF_PG_DISPOSABLE !== '1' ||
  !process.env.GF_TEST_RUNTIME_URL ||
  !process.env.GF_TEST_ADMIN_URL ||
  !process.env.GF_TEST_MIGRATION_URL
)
  throw new Error('Disposable fixture required');
let admin = new pg.Client({ connectionString: process.env.GF_TEST_ADMIN_URL });
await admin.connect();
let database = new Database(process.env.GF_TEST_RUNTIME_URL, 4, {
    schemaVersion: 3,
  }),
  stock = new InventoryEngine(database),
  shopping = new ShoppingEngine(database);
let checks = 0,
  serial = 0;
let epoch: string;
async function check(name: string, work: () => Promise<void>) {
  await work();
  console.log(`ok M3 ${++checks} - ${name}`);
}
const units = Object.fromEntries(
  (await admin.query('SELECT code,id::text FROM gf.quantity_units')).rows.map(
    (r) => [r.code, r.id],
  ),
);
const location = (
  await admin.query('SELECT id::text FROM gf.locations ORDER BY id LIMIT 1')
).rows[0].id;
function cmd(action: ShoppingCommand['action'], payload: unknown) {
  return { protocol: 1, commandId: randomUUID(), epoch, action, payload };
}
function buy(barcode: string) {
  return {
    protocol: 1 as const,
    commandId: randomUUID(),
    epoch,
    action: 'inventory.purchase' as const,
    payload: {
      barcode,
      barcodeVersion: '1',
      due: { date: null, kind: 'unknown' as const },
    },
  };
}
async function product(amount = '500', unit = units.g) {
  const barcode = `m3-synthetic-${++serial}`;
  const c = {
    protocol: 1,
    commandId: randomUUID(),
    epoch,
    action: 'inventory.purchase',
    payload: {
      barcode,
      draft: {
        name: 'Synthetic interchangeable product',
        stockUnitId: unit,
        packageUnitId: unit,
        packageAmount: amount,
        locationId: location,
        ownerConfirmed: true,
      },
      due: { date: null, kind: 'unknown' },
    },
  };
  const receipt = await stock.execute(c);
  return { barcode, id: receipt.productId };
}
const type = async (typeId: string) =>
  (await shopping.types()).find((t) => t.id === typeId)!;
const item = async (typeId: string) =>
  (await shopping.list()).items.find((e) => e.type?.id === typeId);
const decimal = (v: { numerator: string; denominator: string } | null) =>
  v ? Q.fromJSON(v).toDecimal() : null;
async function makeType(minimum = '0', unitId = units.g) {
  return String(
    (
      await shopping.execute(
        cmd('type.create', { name: 'Synthetic spaghetti', unitId, minimum }),
      )
    ).result.id,
  );
}
async function assign(
  p: { barcode: string; id: string },
  typeId: string | null,
  conversion?: unknown,
) {
  const found = await stock.lookup(p.barcode);
  return shopping.execute(
    cmd('type.assign', {
      productId: p.id,
      productVersion: found!.productVersion,
      typeId,
      ownerConfirmed: true,
      ...(typeId ? { typeVersion: (await type(typeId)).version } : {}),
      ...(conversion ? { conversion } : {}),
    }),
  );
}
async function minimum(typeId: string, amount: string) {
  return shopping.execute(
    cmd('type.minimum', {
      typeId,
      version: (await type(typeId)).version,
      minimum: amount,
    }),
  );
}
async function demand(typeId: string, amount: Q, packages = '0') {
  return shopping.execute(
    cmd('shopping.demand', {
      typeId,
      typeVersion: (await type(typeId)).version,
      entryVersion: (await item(typeId))?.version ?? null,
      amount: amount.toJSON(),
      packages,
    }),
  );
}
const rejects = (code: InventoryError['code']) => (e: unknown) =>
  e instanceof InventoryError && e.code === code;
async function inventory() {
  return (
    await admin.query(
      'SELECT (SELECT jsonb_agg(jsonb_build_array(id::text,remaining::text,version::text) ORDER BY id) FROM gf.stock_batches) AS batches,(SELECT count(*)::text FROM gf.inventory_movements) AS movements,(SELECT count(*)::text FROM gf.inventory_operations) AS operations',
    )
  ).rows[0];
}
async function state() {
  return {
    inventory: await inventory(),
    types: await shopping.types(),
    list: await shopping.list(),
    receipts: (
      await admin.query(
        'SELECT count(*)::text AS n FROM gf.idempotency_records',
      )
    ).rows[0].n,
  };
}
try {
  await check(
    'explicit v3 migration preserves v2 stock, receipts and schema boundaries',
    async () => {
      const before = await inventory();
      const active = (
        await admin.query('SELECT id::text FROM gf.shopping_lists WHERE active')
      ).rows[0].id;
      await admin.query(
        'UPDATE gf.shopping_lists SET active=false WHERE id=$1',
        [active],
      );
      try {
        await assert.rejects(
          migrate(process.env.GF_TEST_MIGRATION_URL!, 3),
          /inactive shopping data/,
        );
        assert.equal(
          (await admin.query('SELECT version FROM gf.schema_contract')).rows[0]
            .version,
          2,
        );
      } finally {
        await admin.query(
          'UPDATE gf.shopping_lists SET active=true WHERE id=$1',
          [active],
        );
      }
      assert.equal(
        (await migrate(process.env.GF_TEST_MIGRATION_URL!, 3)).length,
        1,
      );
      assert.equal(
        (await migrate(process.env.GF_TEST_MIGRATION_URL!, 3)).length,
        0,
      );
      assert.deepEqual(await inventory(), before);
      assert.equal(await database.ready(), true);
      epoch = await stock.epoch();
    },
  );
  let spaghetti: string,
    a: Awaited<ReturnType<typeof product>>,
    b: Awaited<ReturnType<typeof product>>;
  await check(
    'independent nonunique types, zero minimum and exact compatible aggregation',
    async () => {
      spaghetti = await makeType();
      const duplicate = await makeType();
      assert.notEqual(spaghetti, duplicate);
      assert.equal(decimal((await type(spaghetti)).minimum), '0');
      a = await product('500');
      b = await product('0.250', units.kg);
      const before = await inventory();
      await assign(a, spaghetti);
      await assign(b, spaghetti);
      assert.deepEqual(await inventory(), before);
      assert.equal(decimal((await type(spaghetti)).available), '750');
      await minimum(spaghetti, '1000');
      assert.equal(decimal((await type(spaghetti)).automatic), '250');
    },
  );
  await check(
    'missing/incompatible conversions refuse assignment without changing physical stock',
    async () => {
      const volume = await makeType('0', units.ml),
        count = await makeType('0', units.piece),
        before = await state();
      await assert.rejects(assign(a, volume), rejects('invalid'));
      await assert.rejects(assign(a, count), rejects('invalid'));
      assert.deepEqual(await state(), before);
      await assert.rejects(
        database.transaction((c) =>
          c.query('UPDATE gf.product_types SET unit_id=$1 WHERE id=$2', [
            units.kg,
            spaghetti,
          ]),
        ),
      );
    },
  );
  await check(
    'manual demand remains independent of automatic shortage and minimum edits',
    async () => {
      await demand(spaghetti, new Q(1000n), '2');
      await minimum(spaghetti, '0');
      assert.equal(decimal((await item(spaghetti))!.manual), '1000');
      assert.equal((await item(spaghetti))!.packages, '2');
      await minimum(spaghetti, '1000');
    },
  );
  await check(
    'concurrent sibling purchases allocate shortage before additional manual demand exactly once',
    async () => {
      const commands = [buy(a.barcode), buy(b.barcode)];
      await Promise.all(commands.map((c) => stock.execute(c)));
      assert.equal(decimal((await type(spaghetti)).available), '1500');
      assert.equal(decimal((await type(spaghetti)).automatic), '0');
      assert.equal(decimal((await item(spaghetti))!.manual), '500');
      assert.equal((await item(spaghetti))!.packages, '2');
      const before = await state();
      for (const c of commands) await stock.execute(c);
      assert.deepEqual(await state(), before);
    },
  );
  await check(
    'quantityless packages decrement only when both prior A and M are zero',
    async () => {
      await stock.execute(buy(a.barcode));
      assert.equal(decimal((await item(spaghetti))!.manual), '0');
      assert.equal((await item(spaghetti))!.packages, '2');
      await stock.execute(buy(a.barcode));
      assert.equal((await item(spaghetti))!.packages, '1');
      await stock.execute(buy(a.barcode));
      assert.equal(await item(spaghetti), undefined);
    },
  );
  await check(
    'partial and complete shortage purchases preserve additional manual demand',
    async () => {
      const t = await makeType('1000'),
        p = await product('250');
      await assign(p, t);
      await demand(t, new Q(100n), '1');
      await stock.execute(buy(p.barcode));
      assert.equal(decimal((await type(t)).automatic), '500');
      assert.equal(decimal((await item(t))!.manual), '100');
      await stock.execute(buy(p.barcode));
      await stock.execute(buy(p.barcode));
      assert.equal(decimal((await type(t)).automatic), '0');
      assert.equal(decimal((await item(t))!.manual), '100');
      assert.equal((await item(t))!.packages, '1');
    },
  );
  await check(
    'typed consumption recalculates shortage without fulfilling manual or quantityless demand',
    async () => {
      const t = await makeType('1000'),
        p = await product('250');
      await assign(p, t);
      await demand(t, new Q(100n), '1');
      const consume = {
        protocol: 1,
        commandId: randomUUID(),
        epoch,
        action: 'inventory.consume',
        payload: {
          target: {
            kind: 'product',
            productId: p.id,
            amount: '100',
            unitId: units.g,
          },
        },
      };
      const r = await stock.execute(consume);
      assert.equal(decimal((await type(t)).available), '150');
      assert.equal(decimal((await type(t)).automatic), '850');
      assert.equal(decimal((await item(t))!.manual), '100');
      assert.equal((await item(t))!.packages, '1');
      assert.ok(r.shopping);
      const before = await state();
      await stock.execute(consume);
      assert.deepEqual(await state(), before);
      for (const point of [
        'before_demand',
        'after_demand',
        'before_commit',
      ] as FaultPoint[]) {
        const snapshot = await state();
        const broken = new InventoryEngine(database, {
          fault: (p) => {
            if (p === point) throw new Error('consume injected');
          },
        });
        await assert.rejects(
          broken.execute({ ...consume, commandId: randomUUID() }),
          /consume injected/,
        );
        assert.deepEqual(await state(), snapshot);
      }
    },
  );
  await check(
    'product-specific count conversion and rational demand retain exact thirds',
    async () => {
      const t = await makeType('1', units.piece),
        p = await product('333');
      await assign(p, t, {
        fromUnitId: units.g,
        toUnitId: units.piece,
        factor: { numerator: '1', denominator: '999' },
      });
      assert.deepEqual((await type(t)).available, {
        numerator: '1',
        denominator: '3',
      });
      await demand(t, new Q(2n, 3n), '1');
      await stock.execute(buy(p.barcode));
      await stock.execute(buy(p.barcode));
      await stock.execute(buy(p.barcode));
      assert.deepEqual((await item(t))!.manual, {
        numerator: '1',
        denominator: '3',
      });
      assert.equal((await item(t))!.packages, '1');
    },
  );
  await check(
    'type reassignment preserves stock, manual demand and aggregate correctness',
    async () => {
      const t = await makeType('1000'),
        before = await inventory();
      await demand(spaghetti, new Q(20n));
      await assign(b, t);
      assert.deepEqual(await inventory(), before);
      assert.equal(decimal((await item(spaghetti))!.manual), '20');
      assert.equal(decimal((await type(t)).available), '500');
      await assign(b, null);
      assert.deepEqual(await inventory(), before);
      assert.equal((await stock.lookup(b.barcode))!.typeId, null);
    },
  );
  await check(
    'observable missing mapping yields review, never a misleading aggregate or purchase',
    async () => {
      const t = await makeType('0', units.piece),
        p = await product('333');
      await assign(p, t, {
        fromUnitId: units.g,
        toUnitId: units.piece,
        factor: { numerator: '1', denominator: '333' },
      });
      const old = (
        await admin.query(
          'DELETE FROM gf.quantity_conversions WHERE product_id=$1 RETURNING from_unit_id::text,to_unit_id::text,numerator::text,denominator::text,evidence',
          [p.id],
        )
      ).rows[0];
      const read = await type(t);
      assert.equal(read.status, 'review');
      assert.equal(read.available, null);
      assert.equal(read.automatic, null);
      const before = await state();
      await assert.rejects(stock.execute(buy(p.barcode)), rejects('invalid'));
      assert.deepEqual(await state(), before);
      await admin.query(
        'INSERT INTO gf.quantity_conversions(product_id,from_unit_id,to_unit_id,numerator,denominator,evidence) VALUES($1,$2,$3,$4,$5,$6)',
        [
          p.id,
          old.from_unit_id,
          old.to_unit_id,
          old.numerator,
          old.denominator,
          old.evidence,
        ],
      );
    },
  );
  await check(
    'checking and selected finish preserve stock and unresolved demand',
    async () => {
      const one = await shopping.execute(
          cmd('shopping.text', { text: 'Synthetic free checked' }),
        ),
        two = await shopping.execute(
          cmd('shopping.text', { text: 'Synthetic free unchecked' }),
        );
      const freeId = String(one.result.id),
        uncheckedId = String(two.result.id),
        typed = (await item(spaghetti))!;
      const before = await inventory(),
        manual = typed.manual;
      const checked = await shopping.execute(
        cmd('shopping.check', {
          entryId: typed.id,
          version: typed.version,
          done: true,
        }),
      );
      const freeChecked = await shopping.execute(
        cmd('shopping.check', { entryId: freeId, version: '1', done: true }),
      );
      const list = await shopping.list();
      const flags = list.items.map((e) => e.done);
      assert.deepEqual(
        flags,
        [...flags].sort((a, b) => Number(a) - Number(b)),
      );
      await shopping.execute(
        cmd('shopping.finish', {
          entries: [
            { entryId: typed.id, version: String(checked.result.version) },
            { entryId: freeId, version: String(freeChecked.result.version) },
          ],
        }),
      );
      assert.deepEqual(await inventory(), before);
      assert.equal((await item(spaghetti))!.done, false);
      assert.deepEqual((await item(spaghetti))!.manual, manual);
      assert.ok(
        (await shopping.list()).items.some((e) => e.id === uncheckedId),
      );
      assert.ok(!(await shopping.list()).items.some((e) => e.id === freeId));
    },
  );
  await check(
    'stale finish and stale aggregate-driven checkbox revisions fail atomically',
    async () => {
      const current = (await item(spaghetti))!,
        checked = await shopping.execute(
          cmd('shopping.check', {
            entryId: current.id,
            version: current.version,
            done: true,
          }),
        );
      await stock.execute(buy(a.barcode));
      const before = await state();
      await assert.rejects(
        shopping.execute(
          cmd('shopping.finish', {
            entries: [
              { entryId: current.id, version: String(checked.result.version) },
            ],
          }),
        ),
        rejects('conflict'),
      );
      assert.deepEqual(await state(), before);
    },
  );
  await check(
    'concurrent manual edits and rapid checkbox intent never silently overwrite newer state',
    async () => {
      await demand(spaghetti, new Q(10n));
      let current = (await item(spaghetti))!;
      const version = (await type(spaghetti)).version;
      const edits = await Promise.allSettled(
        ['11', '12'].map((n) =>
          shopping.execute(
            cmd('shopping.demand', {
              typeId: spaghetti,
              typeVersion: version,
              entryVersion: current.version,
              amount: new Q(BigInt(n)).toJSON(),
              packages: '0',
            }),
          ),
        ),
      );
      assert.equal(edits.filter((r) => r.status === 'fulfilled').length, 1);
      current = (await item(spaghetti))!;
      const checks = await Promise.allSettled(
        [true, false].map((done) =>
          shopping.execute(
            cmd('shopping.check', {
              entryId: current.id,
              version: current.version,
              done,
            }),
          ),
        ),
      );
      assert.equal(checks.filter((r) => r.status === 'fulfilled').length, 1);
      current = (await item(spaghetti))!;
      await shopping.execute(
        cmd('shopping.check', {
          entryId: current.id,
          version: current.version,
          done: false,
        }),
      );
      assert.equal((await item(spaghetti))!.done, false);
    },
  );
  await check(
    'type, assignment, demand and cart mutation fault boundaries roll back all effects',
    async () => {
      for (const point of [
        'before_type',
        'after_type',
        'before_demand',
        'after_demand',
        'before_shopping',
        'after_shopping',
        'before_receipt',
        'after_receipt',
        'before_commit',
      ] as FaultPoint[]) {
        const before = await state();
        const broken = new ShoppingEngine(database, {
          fault: (p) => {
            if (p === point) throw new Error('M3 injected');
          },
        });
        let c: unknown;
        if (point.includes('type'))
          c = cmd('type.create', { name: 'Fault type', unitId: units.g });
        else if (point.includes('demand'))
          c = cmd('shopping.demand', {
            typeId: spaghetti,
            typeVersion: (await type(spaghetti)).version,
            entryVersion: (await item(spaghetti))!.version,
            amount: new Q(99n).toJSON(),
            packages: '0',
          });
        else c = cmd('shopping.text', { text: 'Fault text' });
        await assert.rejects(broken.execute(c), /M3 injected/);
        assert.deepEqual(await state(), before, point);
      }
      for (const point of [
        'before_assignment',
        'after_assignment',
      ] as FaultPoint[]) {
        const before = await state();
        const broken = new ShoppingEngine(database, {
          fault: (p) => {
            if (p === point) throw new Error('M3 injected');
          },
        });
        const found = await stock.lookup(b.barcode);
        await assert.rejects(
          broken.execute(
            cmd('type.assign', {
              productId: b.id,
              productVersion: found!.productVersion,
              typeId: spaghetti,
              typeVersion: (await type(spaghetti)).version,
              ownerConfirmed: true,
            }),
          ),
          /M3 injected/,
        );
        assert.deepEqual(await state(), before);
      }
    },
  );
  await check(
    'typed purchase failures roll back shopping, stock, history and receipt together',
    async () => {
      for (const point of [
        'after_batch',
        'after_movement',
        'before_demand',
        'after_demand',
        'after_receipt',
        'before_commit',
      ] as FaultPoint[]) {
        const before = await state();
        const broken = new InventoryEngine(database, {
          fault: (p) => {
            if (p === point) throw new Error('M3 stock injected');
          },
        });
        await assert.rejects(
          broken.execute(buy(a.barcode)),
          /M3 stock injected/,
        );
        assert.deepEqual(await state(), before, point);
      }
    },
  );
  let replay: Command,
    replayResult: Awaited<ReturnType<InventoryEngine['execute']>>;
  await check(
    'lost COMMIT receipts replay typed stock and demand reductions only once',
    async () => {
      await demand(spaghetti, new Q(1000n), '2');
      replay = buy(a.barcode);
      let injected = false;
      const broken = new InventoryEngine(database, {
        fault: (point, c) => {
          if (point === 'before_commit' && c && !injected) {
            injected = true;
            c.query = new Proxy(c.query, {
              apply(target, self, args) {
                const result = Reflect.apply(target, self, args);
                return args[0] === 'COMMIT'
                  ? result.then(() => {
                      throw new Error('lost response');
                    })
                  : result;
              },
            });
          }
        },
      });
      replayResult = await broken.execute(replay);
      assert.equal(decimal((await item(spaghetti))!.manual), '500');
      const before = await state();
      assert.deepEqual(await stock.execute(replay), replayResult);
      assert.deepEqual(await state(), before);
    },
  );
  await check(
    'cart COMMIT loss and explicit receipt reconciliation never write inventory',
    async () => {
      const current = (await item(spaghetti))!,
        c = cmd('shopping.check', {
          entryId: current.id,
          version: current.version,
          done: true,
        }),
        before = await inventory();
      const broken = new ShoppingEngine(database, {
        fault: (p) => {
          if (p === 'after_commit') throw new Error('reply lost');
        },
      });
      await assert.rejects(broken.execute(c), OutcomeUnknown);
      const receipt = await shopping.reconcile(c);
      assert.ok(receipt);
      assert.deepEqual(await shopping.execute(c), receipt);
      assert.deepEqual(await inventory(), before);
    },
  );
  await check(
    'read-only list and type queries leave all persistent data unchanged',
    async () => {
      const before = await state();
      for (let i = 0; i < 3; i++) {
        await shopping.list();
        await shopping.types();
      }
      assert.deepEqual(await state(), before);
    },
  );
  await check(
    'real PostgreSQL container restart reconstructs durable shopping and idempotency state',
    async () => {
      const container = process.env.GF_TEST_CONTAINER;
      if (!container || !/^grocyflow-m1-[a-f0-9]+$/.test(container))
        throw new Error('Disposable restart only');
      const inspect = spawnSync('docker', ['inspect', container], {
        encoding: 'utf8',
      });
      assert.equal(inspect.status, 0);
      const info = JSON.parse(inspect.stdout)[0];
      assert.equal(info.Config.Labels['com.grocyflow.m1.disposable'], 'true');
      assert.ok(
        info.NetworkSettings.Ports['5432/tcp'].some(
          (p: { HostIp: string; HostPort: string }) =>
            p.HostIp === '127.0.0.1' &&
            p.HostPort === new URL(process.env.GF_TEST_RUNTIME_URL!).port,
        ),
      );
      const before = await state();
      await database.close();
      await admin.end();
      assert.equal(
        spawnSync('docker', ['restart', container], { stdio: 'ignore' }).status,
        0,
      );
      const restarted = JSON.parse(
        spawnSync('docker', ['inspect', container], { encoding: 'utf8' })
          .stdout,
      )[0];
      const binding = restarted.NetworkSettings.Ports['5432/tcp'].find(
        (p: { HostIp: string }) => p.HostIp === '127.0.0.1',
      );
      assert.ok(binding);
      // Docker may reallocate an automatically assigned loopback host port on restart.
      for (const key of [
        'GF_TEST_ADMIN_URL',
        'GF_TEST_RUNTIME_URL',
        'GF_TEST_MIGRATION_URL',
      ]) {
        const url = new URL(process.env[key]!);
        url.port = binding.HostPort;
        process.env[key] = url.toString();
      }
      let ready = false;
      for (let i = 0; i < 100; i++) {
        const candidate = new pg.Client({
          connectionString: process.env.GF_TEST_ADMIN_URL,
          connectionTimeoutMillis: 500,
        });
        try {
          await candidate.connect();
          await candidate.query('SELECT 1');
          admin = candidate;
          ready = true;
          break;
        } catch {
          await candidate.end().catch(() => {});
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(ready, true);
      database = new Database(process.env.GF_TEST_RUNTIME_URL!, 4, {
        schemaVersion: 3,
      });
      stock = new InventoryEngine(database);
      shopping = new ShoppingEngine(database);
      assert.equal(await stock.epoch(), epoch);
      assert.deepEqual(await state(), before);
      assert.deepEqual(await stock.execute(replay), replayResult);
      assert.deepEqual(await state(), before);
    },
  );
  await check(
    'observable missing active list refuses readiness and reads without startup repair',
    async () => {
      const active = (
        await admin.query('SELECT id::text FROM gf.shopping_lists WHERE active')
      ).rows[0].id;
      await admin.query(
        'UPDATE gf.shopping_lists SET active=false WHERE id=$1',
        [active],
      );
      try {
        assert.equal(await database.ready(), false);
        await assert.rejects(shopping.list());
        assert.equal(
          (
            await admin.query(
              'SELECT count(*)::text AS n FROM gf.shopping_lists WHERE active',
            )
          ).rows[0].n,
          '0',
        );
      } finally {
        await admin.query(
          'UPDATE gf.shopping_lists SET active=true WHERE id=$1',
          [active],
        );
      }
      assert.equal(await database.ready(), true);
    },
  );
  await check(
    'real PG18 fixed-query performance evidence for M3 service paths',
    async () => {
      const samples: Record<string, Timing[]> = {
        list: [],
        check: [],
        manual: [],
        purchase: [],
        aggregate: [],
      };
      let operation = 'list';
      const observe = (t: Timing) => {
        if (
          t.phase === 'command' ||
          t.phase === 'shopping.read' ||
          t.phase === 'types.read'
        )
          samples[operation].push(t);
      };
      const shop = new ShoppingEngine(database, { observe }),
        inv = new InventoryEngine(database, { observe });
      await demand(spaghetti, new Q(100000n), '1');
      for (let i = 0; i < 30; i++) {
        operation = 'list';
        await shop.list();
        operation = 'aggregate';
        await shop.types();
        let current = (await item(spaghetti))!;
        operation = 'check';
        await shop.execute(
          cmd('shopping.check', {
            entryId: current.id,
            version: current.version,
            done: !current.done,
          }),
        );
        current = (await item(spaghetti))!;
        operation = 'manual';
        await shop.execute(
          cmd('shopping.demand', {
            typeId: spaghetti,
            typeVersion: (await type(spaghetti)).version,
            entryVersion: current.version,
            amount: new Q(100000n).toJSON(),
            packages: '1',
          }),
        );
        operation = 'purchase';
        await inv.execute(buy(a.barcode));
      }
      const percentile = (xs: number[], p: number) =>
        [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1];
      const report = {
        storage: process.env.GF_TEST_STORAGE,
        postgres: (await admin.query('SELECT version() AS v')).rows[0].v,
        durability: (
          await admin.query(
            "SELECT current_setting('fsync') AS fsync,current_setting('synchronous_commit') AS synchronous_commit,current_setting('full_page_writes') AS full_page_writes",
          )
        ).rows[0],
        operations: Object.fromEntries(
          Object.entries(samples).map(([name, rows]) => [
            name,
            {
              samples: rows.length,
              p50_ms: percentile(
                rows.map((r) => r.durationMs),
                0.5,
              ),
              p95_ms: percentile(
                rows.map((r) => r.durationMs),
                0.95,
              ),
              maximum_ms: Math.max(...rows.map((r) => r.durationMs)),
              sql_round_trips: rows.map((r) => r.sqlRoundTrips),
              durable_commits: rows.reduce(
                (n, r) => n + (r.durableCommits ?? 0),
                0,
              ),
            },
          ]),
        ),
      };
      await mkdir('test-results', { recursive: true });
      await writeFile(
        'test-results/standalone-m3-performance.json',
        JSON.stringify(report, null, 2) + '\n',
      );
      console.log(JSON.stringify(report));
    },
  );
  await check(
    'final exact batch ledger remains consistent after all shopping and typed operations',
    async () => {
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::text AS n FROM gf.stock_batches b WHERE b.remaining<>(SELECT coalesce(sum(delta),0) FROM gf.inventory_movements m WHERE m.batch_id=b.id)',
          )
        ).rows[0].n,
        '0',
      );
    },
  );
  console.log(`${checks} real PostgreSQL M3 integration cases passed`);
} finally {
  await database.close();
  await admin.end();
}
