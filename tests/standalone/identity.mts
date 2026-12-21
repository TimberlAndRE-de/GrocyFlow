import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { migrate } from '../../scripts/db-migrate.mts';
import { Database } from '../../src/lib/server/database/database.ts';
import {
  Identity,
  provisionAdmin,
  passwordHash,
} from '../../src/lib/server/identity.ts';
import { withActor, type Actor } from '../../src/lib/server/auth-context.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
import {
  CommandExecutor,
  OutcomeUnknown,
} from '../../src/lib/server/inventory/commands.ts';
if (
  process.env.GF_PG_DISPOSABLE !== '1' ||
  !process.env.GF_TEST_MIGRATION_URL ||
  !process.env.GF_TEST_RUNTIME_URL
)
  throw Error('Disposable fixture required');
const migration = new pg.Client({
  connectionString: process.env.GF_TEST_MIGRATION_URL,
});
await migration.connect();
await migration.query('SET ROLE gf_migration');
const admin = new pg.Client({
  connectionString: process.env.GF_TEST_ADMIN_URL,
});
await admin.connect();
let checks = 0;
async function check(name: string, work: () => Promise<void>) {
  await work();
  console.log(`ok identity ${++checks} - ${name}`);
}
const runtime = process.env.GF_TEST_RUNTIME_URL;
await migrate(process.env.GF_TEST_MIGRATION_URL, 5);
const old = new Database(runtime, 4, { schemaVersion: 5 });
const oldStock = new InventoryEngine(old);
const epoch = await oldStock.epoch();
const unit = (
  await old.read("SELECT id::text FROM gf.quantity_units WHERE code='g'")
)[0].id;
const location = (
  await old.read('SELECT id::text FROM gf.locations LIMIT 1')
)[0].id;
const cmd = (action: string, payload: unknown) => ({
  protocol: 1 as const,
  commandId: randomUUID(),
  epoch,
  action,
  payload,
});
await oldStock.execute(
  cmd('inventory.purchase', {
    barcode: '0000000000017',
    draft: {
      name: 'Synthetic migration stock',
      stockUnitId: unit,
      packageUnitId: unit,
      packageAmount: '125.25',
      locationId: location,
      ownerConfirmed: true,
    },
    due: { date: '2027-01-01', kind: 'best_before' },
  }),
);
const preserved = [
  'products',
  'barcodes',
  'stock_batches',
  'inventory_operations',
  'inventory_movements',
  'idempotency_records',
  'shopping_entries',
  'manual_shopping_demand',
  'product_types',
  'product_images',
];
async function benchmark(work: () => Promise<unknown>) {
  const times: number[] = [];
  for (let i = 0; i < 60; i++) {
    const start = performance.now();
    await work();
    if (i >= 10) times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { samples: times.length, p50: times[24], p95: times[47] };
}
const baseline = await benchmark(() =>
  oldStock.execute(
    cmd('inventory.purchase', {
      barcode: '0000000000017',
      barcodeVersion: '1',
      due: { date: null, kind: 'unknown' },
    }),
  ),
);
async function snapshot() {
  const result: Record<string, unknown> = {};
  for (const table of preserved) {
    result[table] = (
      await admin.query(
        `SELECT coalesce(jsonb_agg(j ORDER BY j::text),'[]') AS data FROM (SELECT to_jsonb(t)-'actor_user_id' AS j FROM gf.${table} t) q`,
      )
    ).rows[0].data;
  }
  return result;
}
const before = await snapshot();
await old.close();
await check(
  'populated schema 5 upgrades additively without changing business tuples',
  async () => {
    assert.equal(
      (await migrate(process.env.GF_TEST_MIGRATION_URL!, 6)).length,
      1,
    );
    assert.deepEqual(await snapshot(), before);
    assert.equal(
      (await migrate(process.env.GF_TEST_MIGRATION_URL!, 6)).length,
      0,
    );
  },
);
const db = new Database(runtime, 4, { schemaVersion: 6 }),
  identity = new Identity(db),
  stock = new InventoryEngine(db);
let alice: Actor, bob: Actor, aliceToken: string;
try {
  await check(
    'historical records remain actorless and direct unauthenticated engine calls fail',
    async () => {
      assert.equal(
        (
          await db.read(
            'SELECT count(*)::int AS n FROM gf.inventory_operations WHERE actor_user_id IS NOT NULL',
          )
        )[0].n,
        0,
      );
      await assert.rejects(
        stock.execute(
          cmd('inventory.purchase', {
            barcode: '0000000000017',
            barcodeVersion: '1',
            due: { date: null, kind: 'unknown' },
          }),
        ),
      );
    },
  );
  await check(
    'first administrator bootstrap is exclusive and recovery is private',
    async () => {
      const c2 = new pg.Client({
        connectionString: process.env.GF_TEST_MIGRATION_URL,
      });
      await c2.connect();
      await c2.query('SET ROLE gf_migration');
      const input = {
        username: 'Alice.Admin',
        displayName: 'Synthetic Admin',
        password: 'Synthetic initial password',
      };
      const results = await Promise.allSettled([
        provisionAdmin(migration, input),
        provisionAdmin(c2, input),
      ]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      await c2.end();
      assert.equal(
        (await db.read('SELECT count(*)::int AS n FROM gf.users'))[0].n,
        1,
      );
    },
  );
  await check(
    'initial password grants only a forced-change session; change revokes all sessions',
    async () => {
      const login = await identity.login(
        'ALICE.ADMIN',
        'Synthetic initial password',
        '127.0.0.1',
        false,
      );
      assert.equal(login.status, 200);
      aliceToken = login.token!;
      alice = (await identity.session(aliceToken))!;
      assert.equal(alice.mustChangePassword, true);
      await assert.rejects(
        withActor(alice, () =>
          stock.execute(
            cmd('inventory.purchase', {
              barcode: '0000000000017',
              barcodeVersion: '1',
              due: { date: null, kind: 'unknown' },
            }),
          ),
        ),
      );
      await identity.changePassword(
        alice,
        'Synthetic initial password',
        'Synthetic personal password',
      );
      assert.equal(await identity.session(aliceToken), null);
      const fresh = await identity.login(
        'alice.admin',
        'Synthetic personal password',
        '127.0.0.2',
        true,
      );
      assert.equal(fresh.status, 200);
      assert.equal(fresh.seconds, 30 * 86400);
      aliceToken = fresh.token!;
      alice = (await identity.session(aliceToken))!;
      const hash = await passwordHash('Synthetic other password');
      await migration.query(
        "INSERT INTO gf.users(username,display_name,role,password_hash,must_change_password) VALUES('bob.user','Synthetic User','user',$1,false)",
        [hash],
      );
      const second = await identity.login(
        'bob.user',
        'Synthetic other password',
        '127.0.0.3',
        false,
      );
      assert.equal(second.seconds, 12 * 3600);
      bob = (await identity.session(second.token!))!;
    },
  );
  let command: ReturnType<typeof cmd>;
  await check(
    'same actor concurrent replay commits exactly once; foreign actor cannot replay or reconcile',
    async () => {
      command = cmd('inventory.purchase', {
        barcode: '0000000000017',
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      });
      const [a, b] = await Promise.all([
        withActor(alice, () => stock.execute(command)),
        withActor(alice, () => stock.execute(command)),
      ]);
      assert.deepEqual(a, b);
      assert.equal(
        (
          await db.read(
            'SELECT count(*)::int AS n FROM gf.inventory_operations WHERE command_id=$1',
            [command.commandId],
          )
        )[0].n,
        1,
      );
      assert.equal(
        (
          await db.read(
            'SELECT actor_user_id::text FROM gf.idempotency_records WHERE command_id=$1',
            [command.commandId],
          )
        )[0].actor_user_id,
        alice.userId,
      );
      await assert.rejects(withActor(bob, () => stock.execute(command)));
      await assert.rejects(
        withActor(bob, () => new CommandExecutor(db).reconcile(command)),
      );
    },
  );
  await check(
    'paired schema-5/schema-6 engine p95 stays within the approved M1 overhead budget',
    async () => {
      const current = await benchmark(() =>
        withActor(alice, () =>
          stock.execute(
            cmd('inventory.purchase', {
              barcode: '0000000000017',
              barcodeVersion: '1',
              due: { date: null, kind: 'unknown' },
            }),
          ),
        ),
      );
      const report = {
        environment:
          'Synthetic Windows host / durable Docker PG18; engine only, not smartphone or NAS',
        baseline,
        current,
        allowedAdditionalMs: Math.max(baseline.p95 * 0.1, 20),
      };
      await mkdir('test-results', { recursive: true });
      await writeFile(
        'test-results/m1-paired-engine.json',
        JSON.stringify(report, null, 2),
      );
      console.log(JSON.stringify(report));
      assert.ok(
        current.p95 - baseline.p95 <= report.allowedAdditionalMs,
        'Paired engine p95 regression',
      );
    },
  );
  await check(
    'response loss reconciles the original durable command without a duplicate',
    async () => {
      const c = cmd('inventory.purchase', {
        barcode: '0000000000017',
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      });
      const faulty = new InventoryEngine(db, {
        fault: (point) => {
          if (point === 'after_commit') throw Error('synthetic response loss');
        },
      });
      await assert.rejects(
        withActor(alice, () => faulty.execute(c)),
        OutcomeUnknown,
      );
      assert.ok(
        await withActor(alice, () => new CommandExecutor(db).reconcile(c)),
      );
      await withActor(alice, () => stock.execute(c));
      assert.equal(
        (
          await db.read(
            'SELECT count(*)::int AS n FROM gf.inventory_operations WHERE command_id=$1',
            [c.commandId],
          )
        )[0].n,
        1,
      );
    },
  );
  await check(
    'distinct users book concurrently with exact balance invariants',
    async () => {
      const jobs = Array.from({ length: 8 }, (_, i) =>
        withActor(i % 2 ? alice : bob, () =>
          stock.execute(
            cmd('inventory.purchase', {
              barcode: '0000000000017',
              barcodeVersion: '1',
              due: { date: null, kind: 'unknown' },
            }),
          ),
        ),
      );
      await Promise.all(jobs);
      assert.equal(
        (
          await db.read(
            'SELECT count(*)::int AS n FROM gf.stock_batches b WHERE b.remaining<>(SELECT coalesce(sum(delta),0) FROM gf.inventory_movements WHERE batch_id=b.id)',
          )
        )[0].n,
        0,
      );
    },
  );
  await check(
    'last active administrator cannot be disabled, deleted, demoted or renamed',
    async () => {
      for (const sql of [
        "UPDATE gf.users SET active=false WHERE username='alice.admin'",
        "UPDATE gf.users SET role='user' WHERE username='alice.admin'",
        "DELETE FROM gf.users WHERE username='alice.admin'",
        "UPDATE gf.users SET username='new.name' WHERE username='alice.admin'",
      ])
        await assert.rejects(migration.query(sql));
    },
  );
  await check(
    'revocation survives a new service and fences pending commands',
    async () => {
      let entered!: () => void, release!: () => void;
      const reached = new Promise<void>((r) => (entered = r)),
        hold = new Promise<void>((r) => (release = r));
      const delayed = new InventoryEngine(db, {
        fault: async (point) => {
          if (point === 'before_commit') {
            entered();
            await hold;
          }
        },
      });
      const booking = withActor(alice, () =>
        delayed.execute(
          cmd('inventory.purchase', {
            barcode: '0000000000017',
            barcodeVersion: '1',
            due: { date: null, kind: 'unknown' },
          }),
        ),
      );
      await reached;
      let revoked = false;
      const logout = identity.logout(aliceToken).then(() => {
        revoked = true;
      });
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(
        revoked,
        false,
        'Revocation must serialize with an already authorized command',
      );
      release();
      await booking;
      await logout;
      assert.equal(await new Identity(db).session(aliceToken), null);
      await assert.rejects(
        withActor(alice, () =>
          stock.execute(
            cmd('inventory.purchase', {
              barcode: '0000000000017',
              barcodeVersion: '1',
              due: { date: null, kind: 'unknown' },
            }),
          ),
        ),
      );
    },
  );
  await check(
    'deactivation invalidates another user session immediately',
    async () => {
      await migration.query('UPDATE gf.users SET active=false WHERE id=$1', [
        bob.userId,
      ]);
      await assert.rejects(
        withActor(bob, () =>
          stock.execute(
            cmd('inventory.purchase', {
              barcode: '0000000000017',
              barcodeVersion: '1',
              due: { date: null, kind: 'unknown' },
            }),
          ),
        ),
      );
    },
  );
  await check(
    'persistent rate limit survives service replacement and cannot be bypassed with another IP',
    async () => {
      for (let i = 0; i < 5; i++)
        assert.equal(
          (
            await identity.login(
              'missing.user',
              'Synthetic wrong password',
              '192.0.2.' + i,
              false,
            )
          ).status,
          401,
        );
      assert.equal(
        (
          await new Identity(db).login(
            'missing.user',
            'Synthetic wrong password',
            '192.0.2.99',
            false,
          )
        ).status,
        429,
      );
    },
  );
  await check(
    'operator recovery revokes sessions and restores forced change without a new account',
    async () => {
      await provisionAdmin(
        migration,
        {
          username: 'alice.admin',
          displayName: 'ignored',
          password: 'Synthetic recovery password',
        },
        true,
      );
      const login = await identity.login(
        'alice.admin',
        'Synthetic recovery password',
        '192.0.2.100',
        false,
      );
      assert.equal(login.status, 200);
      assert.equal(
        (await identity.session(login.token!))!.mustChangePassword,
        true,
      );
    },
  );
  await check(
    'restore auth-generation rotation invalidates all saved session tokens',
    async () => {
      await migration.query('UPDATE gf.auth_state SET generation=$1', [
        randomUUID(),
      ]);
      assert.equal(await identity.session(aliceToken), null);
      assert.equal(
        await identity.session(randomBytes(32).toString('base64url')),
        null,
      );
    },
  );
  console.log(`${checks} M1 PG18 identity checks passed`);
} finally {
  await db.close();
  await migration.end();
  await admin.end();
}
