import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { writeFile, mkdir } from 'node:fs/promises';
import pg from 'pg';
import { migrate } from '../../scripts/db-migrate.mts';
import {
  Database,
  DatabaseBusy,
} from '../../src/lib/server/database/database.ts';
import {
  InventoryEngine,
  OutcomeUnknown,
  type FaultPoint,
  type Timing,
} from '../../src/lib/server/inventory/engine.ts';
import {
  prepareDraft,
  InventoryError,
  type Command,
  type DraftProduct,
  type Purchase,
  type Consume,
} from '../../src/lib/server/inventory/contract.ts';
if (
  process.env.GF_PG_DISPOSABLE !== '1' ||
  !process.env.GF_TEST_ADMIN_URL ||
  !process.env.GF_TEST_RUNTIME_URL ||
  !process.env.GF_TEST_MIGRATION_URL
)
  throw new Error('Disposable test URLs required');
const admin = new pg.Client({
  connectionString: process.env.GF_TEST_ADMIN_URL,
});
await admin.connect();
const database = new Database(process.env.GF_TEST_RUNTIME_URL, 4, {
    schemaVersion: 2,
  }),
  engine = new InventoryEngine(database);
let checks = 0;
async function check(name: string, work: () => Promise<void>) {
  await work();
  checks++;
  console.log(`ok M2 ${checks} - ${name}`);
}
const units = Object.fromEntries(
  (await admin.query('SELECT code,id::text FROM gf.quantity_units')).rows.map(
    (r) => [r.code, r.id],
  ),
);
const location = (
  await admin.query('SELECT id::text FROM gf.locations ORDER BY id LIMIT 1')
).rows[0].id;
let epoch: string;
function command(action: 'inventory.purchase', payload: Purchase): Command;
function command(action: 'inventory.consume', payload: Consume): Command;
function command(
  action: 'inventory.initial_balance',
  payload: Purchase & { amount: string },
): Command;
function command(
  action: Command['action'],
  payload: Command['payload'],
): Command {
  return {
    protocol: 1,
    commandId: randomUUID(),
    epoch,
    action,
    payload,
  } as Command;
}
let serial = 0;
const code = () => `m2-synthetic-${++serial}`;
const draft = (size = '750'): DraftProduct =>
  prepareDraft({
    name: 'Synthetic duplicate product',
    stockUnitId: units.g,
    packageUnitId: units.package,
    packageAmount: '1',
    locationId: location,
    ownerConfirmed: true,
    conversion: {
      fromUnitId: units.package,
      toUnitId: units.g,
      factor: { numerator: size, denominator: '1' },
    },
  });
const purchase = (
  barcode = code(),
  due: Purchase['due'] = { date: null, kind: 'unknown' },
) => command('inventory.purchase', { barcode, draft: draft(), due });
const repeat = (
  barcode: string,
  due: Purchase['due'] = { date: null, kind: 'unknown' },
  locationId?: string,
) =>
  command('inventory.purchase', {
    barcode,
    barcodeVersion: '1',
    due,
    ...(locationId ? { locationId } : {}),
  });
const consume = (productId: string, amount: string, batch?: Consume['batch']) =>
  command('inventory.consume', {
    target: { kind: 'product', productId, amount, unitId: units.g },
    ...(batch ? { batch } : {}),
  });
const rejects = (code: InventoryError['code']) => (e: unknown) =>
  e instanceof InventoryError && e.code === code;
async function snapshot() {
  return (
    await admin.query(
      `SELECT (SELECT count(*)::text FROM gf.products) AS products,(SELECT jsonb_agg(jsonb_build_array(id::text,state,version::text) ORDER BY id) FROM gf.products) AS product_state,(SELECT count(*)::text FROM gf.barcodes) AS barcodes,(SELECT count(*)::text FROM gf.quantity_conversions) AS conversions,(SELECT count(*)::text FROM gf.inventory_operations) AS operations,(SELECT count(*)::text FROM gf.inventory_movements) AS movements,(SELECT count(*)::text FROM gf.idempotency_records) AS receipts,(SELECT coalesce(jsonb_agg(jsonb_build_array(id::text,remaining::text,version::text) ORDER BY id),'[]') FROM gf.stock_batches) AS batches`,
    )
  ).rows[0];
}
try {
  await check(
    'forward migration from reviewed M1 and strict schema boundary',
    async () => {
      assert.equal(
        (await migrate(process.env.GF_TEST_MIGRATION_URL!, 2)).length,
        1,
      );
      assert.equal(
        (await migrate(process.env.GF_TEST_MIGRATION_URL!, 2)).length,
        0,
      );
      assert.equal(await database.ready(), true);
      const old = new Database(process.env.GF_TEST_RUNTIME_URL!, 1, {
        schemaVersion: 1,
      });
      try {
        assert.equal(await old.ready(), false);
      } finally {
        await old.close();
      }
      epoch = await engine.epoch();
    },
  );
  await check(
    'transient abandoned drafts do not persist and invalid dates reject',
    async () => {
      const before = await snapshot();
      draft();
      assert.deepEqual(await snapshot(), before);
      for (const due of [
        { date: '2999-12-31', kind: 'best_before' },
        { date: '2027-02-29', kind: 'use_by' },
        { date: null, kind: 'use_by' },
      ])
        await assert.rejects(
          engine.execute({
            ...purchase(),
            payload: { ...(purchase().payload as Purchase), due },
          }),
          rejects('invalid'),
        );
      assert.deepEqual(await snapshot(), before);
    },
  );
  const known = code();
  let first: Awaited<ReturnType<InventoryEngine['execute']>>;
  await check(
    'atomic first purchase, duplicate names and durable same-key receipt',
    async () => {
      const cmd = purchase(known);
      first = await engine.execute(cmd);
      assert.equal(first.movements[0].remaining, '750');
      assert.deepEqual(await engine.execute(cmd), first);
      assert.equal((await engine.lookup(known))!.stockAmount, '750');
      const other = await engine.execute(purchase());
      assert.notEqual(other.productId, first.productId);
      await assert.rejects(
        engine.execute({
          ...cmd,
          payload: {
            ...(cmd.payload as Purchase),
            due: { date: '2030-01-01', kind: 'best_before' },
          },
        }),
        rejects('conflict'),
      );
    },
  );
  await check(
    'one package per repeat purchase and no known package override',
    async () => {
      const result = await engine.execute(repeat(known));
      assert.equal(result.movements[0].delta, '750');
      assert.equal((await engine.lookup(known))!.stockAmount, '1500');
      const before = await snapshot();
      await assert.rejects(
        engine.execute(purchase(known)),
        rejects('conflict'),
      );
      assert.deepEqual(await snapshot(), before);
    },
  );
  await check(
    'unknown first purchase failure matrix rolls back catalog, stock, history and receipt',
    async () => {
      const points: FaultPoint[] = [
        'before_product',
        'after_product',
        'before_batch',
        'after_batch',
        'before_movement',
        'after_movement',
        'before_receipt',
        'after_receipt',
        'before_commit',
      ];
      for (const point of points) {
        const before = await snapshot();
        const broken = new InventoryEngine(database, {
          fault: (p) => {
            if (p === point) throw new Error('injected');
          },
        });
        await assert.rejects(broken.execute(purchase()), /injected/);
        assert.deepEqual(await snapshot(), before, point);
      }
    },
  );
  await check(
    'consumption fault matrix leaves balances and revisions unchanged',
    async () => {
      for (const point of [
        'before_batch',
        'after_batch',
        'before_movement',
        'after_movement',
        'before_receipt',
        'after_receipt',
        'before_commit',
      ] as FaultPoint[]) {
        const before = await snapshot();
        const broken = new InventoryEngine(database, {
          fault: (p) => {
            if (p === point) throw new Error('injected');
          },
        });
        await assert.rejects(
          broken.execute(consume(first.productId, '1')),
          /injected/,
        );
        assert.deepEqual(await snapshot(), before, point);
      }
    },
  );
  await check(
    'same command concurrently returns exactly one effect',
    async () => {
      const cmd = repeat(known);
      const results = await Promise.all(
        Array.from({ length: 8 }, () => engine.execute(cmd)),
      );
      assert.ok(results.every((r) => r.operationId === results[0].operationId));
      assert.equal((await engine.lookup(known))!.stockAmount, '2250');
    },
  );
  await check(
    'delayed original transaction fences reconciliation and duplicate requests',
    async () => {
      let unlock!: () => void, signal!: () => void;
      const gate = new Promise<void>((resolve) => {
          unlock = resolve;
        }),
        started = new Promise<void>((resolve) => {
          signal = resolve;
        });
      const cmd = repeat(known),
        paused = new InventoryEngine(database, {
          fault: async (point) => {
            if (point === 'before_commit') {
              signal();
              await gate;
            }
          },
        });
      const original = paused.execute(cmd);
      await started;
      let finished = false;
      const reconciled = engine.reconcile(cmd).then((r) => {
          finished = true;
          return r;
        }),
        duplicate = engine.execute(cmd);
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(finished, false);
      unlock();
      const result = await original;
      assert.deepEqual(await reconciled, result);
      assert.deepEqual(await duplicate, result);
      await engine.execute(consume(first.productId, '750'));
    },
  );
  await check(
    'distinct purchases of the same barcode serialize without lost stock',
    async () => {
      await Promise.all(
        Array.from({ length: 8 }, () => engine.execute(repeat(known))),
      );
      assert.equal((await engine.lookup(known))!.stockAmount, '8250');
    },
  );
  await check(
    'concurrent creation of one barcode permits one confirmed first purchase',
    async () => {
      const barcode = code(),
        results = await Promise.allSettled([
          engine.execute(purchase(barcode)),
          engine.execute(purchase(barcode)),
        ]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      assert.equal((await engine.lookup(barcode))!.stockAmount, '750');
    },
  );
  await check(
    'FEFO allocation, NULL dates last, use-by distinction and multiple locations',
    async () => {
      const barcode = code(),
        a = await engine.execute(
          purchase(barcode, { date: '2030-03-01', kind: 'best_before' }),
        );
      const loc = (
        await admin.query(
          "INSERT INTO gf.locations(name) VALUES('Synthetic second location') RETURNING id::text",
        )
      ).rows[0].id;
      const b = await engine.execute(
        repeat(barcode, { date: '2029-01-01', kind: 'use_by' }, loc),
      );
      const undated = await engine.execute(repeat(barcode));
      const result = await engine.execute(consume(a.productId, '1000'));
      assert.deepEqual(
        result.movements.map((m) => m.batchId),
        [b.movements[0].batchId, a.movements[0].batchId],
      );
      assert.deepEqual(
        result.movements.map((m) => m.delta),
        ['-750', '-250'],
      );
      const rows = await engine.batches(a.productId);
      assert.equal(
        rows.find((r) => r.id === b.movements[0].batchId)!.date_kind,
        'use_by',
      );
      assert.equal(
        rows.find((r) => r.id === undated.movements[0].batchId)!.due_date,
        null,
      );
      const selected = await engine.execute(
        consume(a.productId, '100', {
          id: undated.movements[0].batchId,
          version: '1',
        }),
      );
      assert.equal(selected.movements[0].remaining, '650');
      const before = await snapshot();
      await assert.rejects(
        engine.execute(
          consume(a.productId, '100', {
            id: undated.movements[0].batchId,
            version: '1',
          }),
        ),
        rejects('conflict'),
      );
      assert.deepEqual(await snapshot(), before);
    },
  );
  await check(
    'concurrent last-stock consumption never produces a negative balance',
    async () => {
      const barcode = code(),
        r = await engine.execute(purchase(barcode));
      const results = await Promise.allSettled([
        engine.execute(consume(r.productId, '750')),
        engine.execute(consume(r.productId, '750')),
      ]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      assert.equal((await engine.lookup(barcode))!.stockAmount, '0');
    },
  );
  await check(
    'barcode consumption, exact decimal normalization and stale package rejection',
    async () => {
      const c = command('inventory.consume', {
        target: { kind: 'barcode', barcode: known, barcodeVersion: '1' },
      });
      await engine.execute(c);
      assert.equal((await engine.lookup(known))!.stockAmount, '7500');
      const exact = consume(first.productId, '0.500');
      const result = await engine.execute(exact);
      assert.deepEqual(
        await engine.execute({
          ...exact,
          payload: {
            target: {
              kind: 'product',
              productId: first.productId,
              amount: '0.5',
              unitId: units.g,
            },
          },
        }),
        result,
      );
      await assert.rejects(
        engine.execute(
          command('inventory.purchase', {
            barcode: known,
            barcodeVersion: '999',
            due: { date: null, kind: 'unknown' },
          }),
        ),
        rejects('conflict'),
      );
    },
  );
  await check(
    'malformed, recurring physical and incompatible mappings fail atomically',
    async () => {
      const before = await snapshot();
      const bad: DraftProduct[] = [
        { ...draft(), conversion: undefined },
        {
          ...draft(),
          conversion: {
            fromUnitId: units.package,
            toUnitId: units.g,
            factor: { numerator: '1', denominator: '3' },
          },
        },
        {
          ...draft(),
          packageUnitId: units.ml,
          conversion: {
            fromUnitId: units.ml,
            toUnitId: units.g,
            factor: { numerator: '1', denominator: '1' },
          },
        },
        {
          ...draft(),
          conversion: {
            fromUnitId: units.package,
            toUnitId: units.g,
            factor: { numerator: '0', denominator: '1' },
          },
        },
      ];
      for (const d of bad)
        await assert.rejects(
          engine.execute(
            command('inventory.purchase', {
              barcode: code(),
              draft: d,
              due: { date: null, kind: 'unknown' },
            }),
          ),
        );
      assert.deepEqual(await snapshot(), before);
    },
  );
  await check(
    'initial_balance is explicit, guarded, once-only and not fake purchase history',
    async () => {
      const barcode = code(),
        cmd = command('inventory.initial_balance', {
          barcode,
          draft: draft(),
          amount: '1999.333',
          due: { date: null, kind: 'unknown' },
        });
      await assert.rejects(
        engine.execute(cmd),
        rejects('initial_balance_disabled'),
      );
      const allowed = new InventoryEngine(database, {
          allowInitialBalance: true,
        }),
        result = await allowed.execute(cmd);
      assert.equal(result.movements[0].remaining, '1999.333');
      assert.equal(
        (await engine.history(result.productId))[0].kind,
        'initial_balance',
      );
      assert.deepEqual(await engine.execute(cmd), result);
      await assert.rejects(
        allowed.execute(
          command('inventory.initial_balance', {
            barcode,
            barcodeVersion: '1',
            amount: '1',
            due: { date: null, kind: 'unknown' },
          }),
        ),
        rejects('conflict'),
      );
    },
  );
  await check(
    'lost COMMIT acknowledgement reconciles the durable receipt before any replay',
    async () => {
      let intercepted = false;
      const cmd = repeat(known);
      const broken = new InventoryEngine(database, {
        fault: (point, c) => {
          if (point === 'before_commit' && c && !intercepted) {
            intercepted = true;
            c.query = new Proxy(c.query, {
              apply(target, thisArg, args) {
                const result = Reflect.apply(target, thisArg, args);
                return args[0] === 'COMMIT'
                  ? result.then(() => {
                      throw new Error('lost acknowledgement');
                    })
                  : result;
              },
            });
          }
        },
      });
      const result = await broken.execute(cmd);
      assert.deepEqual(await engine.reconcile(cmd), result);
      assert.deepEqual(await engine.execute(cmd), result);
    },
  );
  await check(
    'ambiguous commit plus unavailable reconciliation stays unknown until recovered',
    async () => {
      const cmd = repeat(known);
      let intercepted = false;
      const broken = new InventoryEngine(database, {
        fault: (point, c) => {
          if (point === 'reconciliation') throw new Error('unavailable');
          if (point === 'before_commit' && c && !intercepted) {
            intercepted = true;
            c.query = new Proxy(c.query, {
              apply(target, thisArg, args) {
                const result = Reflect.apply(target, thisArg, args);
                return args[0] === 'COMMIT'
                  ? result.then(() => {
                      throw new Error('lost acknowledgement');
                    })
                  : result;
              },
            });
          }
        },
      });
      await assert.rejects(broken.execute(cmd), OutcomeUnknown);
      const result = await engine.reconcile(cmd);
      assert.ok(result);
      assert.deepEqual(await engine.execute(cmd), result);
    },
  );
  await check(
    'COMMIT transport loss before server delivery cannot create a partial booking',
    async () => {
      const cmd = purchase(),
        before = await snapshot();
      let dropped = false;
      const broken = new InventoryEngine(database, {
        fault: (point, c) => {
          if (point === 'before_commit' && c && !dropped) {
            dropped = true;
            c.query = new Proxy(c.query, {
              apply(target, thisArg, args) {
                return args[0] === 'COMMIT'
                  ? Promise.reject(new Error('undelivered COMMIT'))
                  : Reflect.apply(target, thisArg, args);
              },
            });
          }
        },
      });
      await assert.rejects(broken.execute(cmd), OutcomeUnknown);
      assert.equal(await engine.reconcile(cmd), null);
      assert.deepEqual(await snapshot(), before);
      const receipt = await engine.execute(cmd);
      assert.deepEqual(await engine.execute(cmd), receipt);
    },
  );
  await check(
    'lock timeout rolls back safely without disabling later inventory commands',
    async () => {
      const barcode = code(),
        first = await engine.execute(purchase(barcode));
      let signal!: () => void, unlock!: () => void;
      const reached = new Promise<void>((resolve) => {
          signal = resolve;
        }),
        gate = new Promise<void>((resolve) => {
          unlock = resolve;
        });
      const holder = new InventoryEngine(database, {
        fault: async (point) => {
          if (point === 'before_commit') {
            signal();
            await gate;
          }
        },
      });
      const pending = holder.execute(repeat(barcode));
      await reached;
      const delayed = consume(first.productId, '1');
      try {
        await assert.rejects(
          engine.execute(delayed),
          (e: unknown) => e instanceof pg.DatabaseError && e.code === '55P03',
        );
      } finally {
        unlock();
        await pending;
      }
      assert.equal(await engine.reconcile(delayed), null);
      const result = await engine.execute(delayed);
      assert.deepEqual(await engine.execute(delayed), result);
    },
  );
  await check(
    'confirmed COMMIT with lost response survives a new application process',
    async () => {
      const cmd = repeat(known);
      const broken = new InventoryEngine(database, {
        fault: (point) => {
          if (point === 'after_commit') throw new Error('response lost');
        },
      });
      await assert.rejects(broken.execute(cmd), OutcomeUnknown);
      const result = spawnSync(
        process.execPath,
        ['tests/standalone/inventory-worker.mts'],
        {
          encoding: 'utf8',
          env: { ...process.env, GF_TEST_COMMAND: JSON.stringify(cmd) },
        },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), await engine.reconcile(cmd));
    },
  );
  await check(
    'process exit before COMMIT rolls back and same-key re-entry executes once',
    async () => {
      const cmd = purchase();
      const before = await snapshot();
      const result = spawnSync(
        process.execPath,
        ['tests/standalone/inventory-worker.mts'],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            GF_TEST_COMMAND: JSON.stringify(cmd),
            GF_WORKER_FAULT: 'before_commit',
          },
        },
      );
      assert.equal(result.status, 77, result.stderr);
      assert.equal(await engine.reconcile(cmd), null);
      assert.deepEqual(await snapshot(), before);
      const receipt = await engine.execute(cmd);
      assert.deepEqual(await engine.execute(cmd), receipt);
    },
  );
  await check(
    'database constraints forbid unmatched balances, signs and orphan receipts',
    async () => {
      await assert.rejects(
        database.transaction(async (c) => {
          await c.query(
            'UPDATE gf.stock_batches SET remaining=remaining+1 WHERE id=$1',
            [first.movements[0].batchId],
          );
          await c.query(
            "INSERT INTO gf.inventory_movements(operation_id,batch_id,product_id,unit_id,location_id,delta,quantity_snapshot) SELECT $1,id,product_id,unit_id,location_id,1,'{}' FROM gf.stock_batches WHERE id=$2",
            [first.operationId, first.movements[0].batchId],
          );
        }),
      );
      await assert.rejects(
        database.transaction((c) =>
          c.query(
            'UPDATE gf.stock_batches SET remaining=remaining+1 WHERE id=$1',
            [first.movements[0].batchId],
          ),
        ),
      );
      await assert.rejects(
        database.transaction((c) =>
          c.query(
            "INSERT INTO gf.idempotency_records(command_id,epoch,action,request_sha256,receipt) VALUES($1,$2,'inventory.purchase',repeat('a',64),'{}')",
            [randomUUID(), epoch],
          ),
        ),
      );
      await assert.rejects(
        database.transaction((c) =>
          c.query("UPDATE gf.products SET state='active' WHERE state='draft'"),
        ),
      );
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::text AS n FROM gf.stock_batches WHERE remaining<0',
          )
        ).rows[0].n,
        '0',
      );
    },
  );
  await check(
    'sanitized real PG18 purchase/consume benchmark with durability enabled',
    async () => {
      const samples: { purchase: Timing[]; consume: Timing[] } = {
        purchase: [],
        consume: [],
      };
      let phase: 'purchase' | 'consume' = 'purchase';
      const observed = new InventoryEngine(database, {
        observe: (t) => {
          if (t.phase === 'command') samples[phase].push(t);
        },
      });
      const barcode = code(),
        first = await engine.execute(purchase(barcode));
      for (let i = 0; i < 30; i++) {
        phase = 'purchase';
        await observed.execute(repeat(barcode));
        phase = 'consume';
        await observed.execute(consume(first.productId, '750'));
      }
      const percentile = (xs: number[], p: number) =>
        [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1];
      const summarize = (rows: Timing[]) => ({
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
        durable_commits: rows.reduce((n, r) => n + (r.durableCommits ?? 0), 0),
      });
      const report = {
        storage:
          process.env.GF_TEST_STORAGE ??
          'disposable Docker tmpfs; not TIMBERHOME HDD/Btrfs',
        postgres: (await admin.query('SELECT version() AS version')).rows[0]
          .version,
        durability: (
          await admin.query(
            "SELECT current_setting('fsync') AS fsync,current_setting('synchronous_commit') AS synchronous_commit,current_setting('full_page_writes') AS full_page_writes",
          )
        ).rows[0],
        purchase: summarize(samples.purchase),
        consume: summarize(samples.consume),
      };
      await mkdir('test-results', { recursive: true });
      await writeFile(
        'test-results/standalone-m2-performance.json',
        JSON.stringify(report, null, 2) + '\n',
      );
      console.log(JSON.stringify(report));
    },
  );
  await check(
    'bounded admission refuses excess waiters and drains accepted reads',
    async () => {
      const busy = new Database(process.env.GF_TEST_RUNTIME_URL!, 1, {
          schemaVersion: 2,
        }),
        held = await busy.pool.connect();
      try {
        const accepted = Array.from({ length: 32 }, () =>
          busy.read('SELECT 1'),
        );
        await assert.rejects(busy.read('SELECT 1'), DatabaseBusy);
        held.release();
        await Promise.all(accepted);
      } finally {
        await busy.close();
      }
    },
  );
  await check(
    'all persisted batches equal immutable movement sums',
    async () => {
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::text AS n FROM gf.stock_batches b WHERE b.remaining<>(SELECT coalesce(sum(delta),0) FROM gf.inventory_movements m WHERE m.batch_id=b.id)',
          )
        ).rows[0].n,
        '0',
      );
      assert.equal(
        (
          await admin.query(
            'SELECT count(*)::text AS n FROM gf.inventory_operations o WHERE NOT EXISTS(SELECT 1 FROM gf.idempotency_records r WHERE r.command_id=o.command_id)',
          )
        ).rows[0].n,
        '0',
      );
    },
  );
  console.log(`${checks} real PostgreSQL M2 integration cases passed`);
} finally {
  await database.close();
  await admin.end();
}
