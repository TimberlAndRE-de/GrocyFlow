import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { migrate } from '../../scripts/db-migrate.mts';
import { Database } from '../../src/lib/server/database/database.ts';
import {
  Identity,
  provisionAdmin,
  passwordHash,
} from '../../src/lib/server/identity.ts';
import {
  withActor,
  lockActor,
  type Actor,
} from '../../src/lib/server/auth-context.ts';
import {
  InventoryEngine,
  OutcomeUnknown,
} from '../../src/lib/server/inventory/engine.ts';
import { CommandExecutor } from '../../src/lib/server/inventory/commands.ts';
import { ShoppingEngine } from '../../src/lib/server/shopping/engine.ts';
import { Activity } from '../../src/lib/server/activity.ts';
import { Users } from '../../src/lib/server/users.ts';
import { Experience } from '../../src/lib/server/experience.ts';
if (process.env.GF_PG_DISPOSABLE !== '1')
  throw Error('Disposable synthetic fixture required');
const migrationUrl = process.env.GF_TEST_MIGRATION_URL!,
  runtimeUrl = process.env.GF_TEST_RUNTIME_URL!;
const owner = new pg.Client({ connectionString: migrationUrl });
await owner.connect();
await owner.query('SET ROLE gf_migration');
let checks = 0;
async function check(name: string, work: () => Promise<void>) {
  await work();
  console.log(`ok activity ${++checks} - ${name}`);
}
await migrate(migrationUrl, 5);
let db = new Database(runtimeUrl, 4, { schemaVersion: 5 }),
  stock = new InventoryEngine(db);
const epoch = await stock.epoch(),
  unit = (
    await db.read("SELECT id::text FROM gf.quantity_units WHERE code='g'")
  )[0].id,
  location = (await db.read('SELECT id::text FROM gf.locations LIMIT 1'))[0].id;
const cmd = (action: string, payload: unknown) => ({
  protocol: 1 as const,
  commandId: randomUUID(),
  epoch,
  action,
  payload,
});
await stock.execute(
  cmd('inventory.purchase', {
    barcode: '0000000000017',
    draft: {
      name: 'Synthetic journal apple',
      stockUnitId: unit,
      packageUnitId: unit,
      packageAmount: '125.25',
      locationId: location,
      ownerConfirmed: true,
    },
    due: { date: null, kind: 'unknown' },
  }),
);
const buy = (
  command = cmd('inventory.purchase', {
    barcode: '0000000000017',
    barcodeVersion: '1',
    due: { date: null, kind: 'unknown' },
  }),
) => stock.execute(command);
async function benchmark(work: () => Promise<unknown>) {
  const times: number[] = [];
  for (let i = 0; i < 60; i++) {
    const start = performance.now();
    await work();
    if (i >= 10) times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { samples: 50, warmups: 10, p50: times[24], p95: times[47] };
}
const v060 = await benchmark(() => buy());
await db.close();
await migrate(migrationUrl, 7);
await provisionAdmin(owner, {
  username: 'journal.admin',
  displayName: 'Synthetic Admin',
  password: 'Synthetic journal password',
});
await owner.query(
  'UPDATE gf.users SET must_change_password=false,temporary_expires_at=NULL',
);
await owner.query(
  "INSERT INTO gf.users(username,display_name,role,password_hash,must_change_password)VALUES('journal.user','Synthetic Member','user',$1,false)",
  [await passwordHash('Synthetic member password')],
);
db = new Database(runtimeUrl, 6, { schemaVersion: 7 });
stock = new InventoryEngine(db);
const login = await new Identity(db).login(
  'journal.admin',
  'Synthetic journal password',
  'synthetic',
  true,
);
assert.equal(login.status, 200);
let admin = (await new Identity(db).session(login.token))!;
const as = <T,>(actor: Actor, work: () => T) => withActor(actor, work);
const m2 = await as(admin, () => benchmark(() => buy()));
const receipts = (
  await owner.query(
    'SELECT jsonb_agg(receipt ORDER BY command_id) AS value FROM gf.idempotency_records',
  )
).rows[0].value;
const legacyNull = (
  await owner.query(
    'SELECT count(*)::text AS n FROM gf.inventory_operations WHERE actor_user_id IS NULL',
  )
).rows[0].n;
await db.close();
await migrate(migrationUrl, 8);
db = new Database(runtimeUrl, 8, { schemaVersion: 8 });
stock = new InventoryEngine(db);
const identity = new Identity(db);
admin = (await identity.session(login.token))!;
const userLogin = await identity.login(
    'journal.user',
    'Synthetic member password',
    'synthetic',
    true,
  ),
  user = (await identity.session(userLogin.token))!;
const history = new Activity(db),
  shopping = new ShoppingEngine(db),
  users = new Users(db);
const page = (actor = admin, p: Record<string, string> = {}) =>
  as(actor, () => history.list(new URLSearchParams(p)));
const count = async () =>
  Number(
    (await db.read('SELECT count(*)::text AS n FROM gf.activity_groups'))[0].n,
  );
const product = (
  await db.read(
    "SELECT id::text FROM gf.products WHERE name='Synthetic journal apple'",
  )
)[0].id;
await check(
  'populated 7 to 8 preserves receipt JSON, sessions, old actors and creates no historical events',
  async () => {
    assert.equal(await db.ready(), true);
    assert.equal(await count(), 0);
    assert.deepEqual(
      (
        await owner.query(
          'SELECT jsonb_agg(receipt ORDER BY command_id) AS value FROM gf.idempotency_records',
        )
      ).rows[0].value,
      receipts,
    );
    assert.equal(
      (
        await db.read(
          'SELECT count(*)::text AS n FROM gf.inventory_operations WHERE actor_user_id IS NULL',
        )
      )[0].n,
      legacyNull,
    );
    const old = await page(user, { actor: 'legacy', limit: '2' });
    assert.ok('items' in old && old.items.length === 2);
    if ('items' in old) {
      assert.equal(old.items[0].actorName, 'Nicht erfasst (Altbestand)');
      assert.equal(old.items[0].changes[0].before, null);
    }
  },
);
const purchase = cmd('inventory.purchase', {
  barcode: '0000000000017',
  barcodeVersion: '1',
  due: { date: null, kind: 'unknown' },
});
await check(
  'purchase journal is atomic, grouped, actor-bound and exact with readable immutable labels',
  async () => {
    await as(admin, () => buy(purchase));
    const rows = await db.read(
      'SELECT id::text,actor_user_id::text FROM gf.activity_groups WHERE command_id=$1',
      [purchase.commandId],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actor_user_id, admin.userId);
    const journal = await page(admin, { action: 'inventory.purchase' });
    assert.ok(
      'items' in journal &&
        journal.items.some((entry) => entry.actorId === admin.userId),
    );
    const d = await db.read(
      "SELECT object_name,after_value FROM gf.activity_changes WHERE group_id=$1 AND object_type='inventory_movements'",
      [rows[0].id],
    );
    assert.equal(d[0].object_name, 'Synthetic journal apple');
    assert.equal(d[0].after_value.delta, '125.25');
    assert.equal(d[0].after_value.unit, 'Gramm');
  },
);
await check(
  'replay and concurrent identical commands produce exactly one activity group',
  async () => {
    const before = await count();
    await as(admin, () => Promise.all([buy(purchase), buy(purchase)]));
    assert.equal(await count(), before);
  },
);
await check('failed work rolls back both mutation and journal', async () => {
  const before = await count(),
    amount = (
      await db.read('SELECT amount FROM gf.stock_totals WHERE product_id=$1', [
        product,
      ])
    )[0].amount;
  await assert.rejects(() =>
    as(admin, () =>
      new InventoryEngine(db, {
        fault: (p) => {
          if (p === 'after_movement') throw Error('Synthetic rollback');
        },
      }).execute(
        cmd('inventory.purchase', {
          barcode: '0000000000017',
          barcodeVersion: '1',
          due: { date: null, kind: 'unknown' },
        }),
      ),
    ),
  );
  assert.equal(await count(), before);
  assert.equal(
    (
      await db.read('SELECT amount FROM gf.stock_totals WHERE product_id=$1', [
        product,
      ])
    )[0].amount,
    amount,
  );
});
await check(
  'required journal failure prevents an otherwise successful booking',
  async () => {
    const before = await count(),
      amount = (
        await db.read(
          'SELECT amount FROM gf.stock_totals WHERE product_id=$1',
          [product],
        )
      )[0].amount;
    await owner.query(
      "CREATE FUNCTION gf.synthetic_history_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic required journal failure'; END $$; CREATE TRIGGER synthetic_history_failure BEFORE INSERT ON gf.activity_changes FOR EACH ROW EXECUTE FUNCTION gf.synthetic_history_failure()",
    );
    try {
      await assert.rejects(() => as(admin, () => buy()));
    } finally {
      await owner.query(
        'DROP TRIGGER synthetic_history_failure ON gf.activity_changes;DROP FUNCTION gf.synthetic_history_failure()',
      );
    }
    assert.equal(await count(), before);
    assert.equal(
      (
        await db.read(
          'SELECT amount FROM gf.stock_totals WHERE product_id=$1',
          [product],
        )
      )[0].amount,
      amount,
    );
  },
);
await check(
  'lost committed response and receipt lookup never append duplicate history',
  async () => {
    const c = cmd('inventory.purchase', {
        barcode: '0000000000017',
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      }),
      before = await count();
    await assert.rejects(
      () =>
        as(admin, () =>
          new InventoryEngine(db, {
            fault: (p) => {
              if (p === 'after_commit') throw Error('synthetic response loss');
            },
          }).execute(c),
        ),
      OutcomeUnknown,
    );
    assert.ok(await as(admin, () => stock.reconcile(c)));
    await as(admin, () => buy(c));
    assert.equal(await count(), before + 1);
  },
);
await check(
  'consumption stores exact negative quantities and batch before/after state',
  async () => {
    await as(user, () =>
      stock.execute(
        cmd('inventory.consume', {
          target: {
            kind: 'barcode',
            barcode: '0000000000017',
            barcodeVersion: '1',
          },
        }),
      ),
    );
    const rows = await db.read(
      "SELECT d.after_value FROM gf.activity_changes d JOIN gf.activity_groups g ON g.id=d.group_id WHERE g.action='inventory.consume' AND d.object_type='inventory_movements'",
    );
    assert.ok(rows.length);
    assert.equal(rows[0].after_value.delta, '-125.25');
  },
);
await check(
  'product rename preserves old snapshots and legacy adoption labels',
  async () => {
    const c = cmd('catalog.profile', {});
    await as(admin, () =>
      new CommandExecutor(db).execute(c, async (s) => {
        await s.query('UPDATE gf.products SET name=$1 WHERE id=$2', [
          'Synthetic renamed apple',
          product,
        ]);
        return { ...c, result: { productId: product } };
      }),
    );
    const old = await db.read(
      "SELECT object_name FROM gf.activity_changes WHERE object_type='inventory_movements' ORDER BY id LIMIT 1",
    );
    assert.equal(old[0].object_name, 'Synthetic journal apple');
    assert.equal(
      (
        await db.read(
          'SELECT name FROM gf.activity_legacy_labels WHERE product_id=$1',
          [product],
        )
      )[0].name,
      'Synthetic journal apple',
    );
  },
);
await check(
  'multiple shopping positions finish as one complete grouped operation',
  async () => {
    const ids: Array<{ entryId: string; version: string }> = [];
    for (const text of ['Synthetic basket one', 'Synthetic basket two']) {
      const r = await as(user, () =>
        shopping.execute(cmd('shopping.text', { text })),
      );
      const checked = await as(user, () =>
        shopping.execute(
          cmd('shopping.check', {
            entryId: (r.result as { id: string }).id,
            version: '1',
            done: true,
          }),
        ),
      );
      ids.push({
        entryId: (r.result as { id: string }).id,
        version: (checked.result as { version: string }).version,
      });
    }
    const c = cmd('shopping.finish', { entries: ids });
    await as(user, () => shopping.execute(c));
    const groups = await db.read(
      'SELECT id::text FROM gf.activity_groups WHERE command_id=$1',
      [c.commandId],
    );
    assert.equal(groups.length, 1);
    const changes = await db.read(
      "SELECT * FROM gf.activity_changes WHERE group_id=$1 AND object_type='shopping_entries'",
      [groups[0].id],
    );
    assert.equal(changes.length, 2);
    assert.ok(
      changes.every(
        (x) => x.after_value === null && x.before_value.done === true,
      ),
    );
  },
);
await check(
  'cancellation without mutation is not a successful household activity',
  async () => {
    const before = await count();
    await as(user, () =>
      db.transaction(async (c) => {
        await lockActor(c, 'inventory.purchase');
        await c.query(
          'INSERT INTO gf.command_cancellations(command_id,epoch,action) VALUES($1,$2,$3)',
          [randomUUID(), epoch, 'inventory.purchase'],
        );
      }),
    );
    assert.equal(await count(), before);
  },
);
await check(
  'administrative changes are bounded and never exposed to ordinary users',
  async () => {
    const created = await as(admin, () =>
      users.execute(
        {
          action: 'create',
          username: 'journal.extra',
          displayName: 'Synthetic Extra',
          email: 'synthetic@example.invalid',
          role: 'user',
          password: 'Synthetic temporary password',
        },
        true,
      ),
    );
    assert.ok(created.id);
    await as(admin, () =>
      users.execute(
        {
          action: 'reset',
          id: created.id,
          version: created.version,
          password: 'Synthetic changed temporary password',
        },
        true,
      ),
    );
    const privateRows = await page(admin, { scope: 'admin' });
    assert.ok(
      'items' in privateRows &&
        privateRows.items.some((x) => x.action === 'admin.user.reset'),
    );
    await assert.rejects(() => page(user, { scope: 'admin' }));
    const publicRows = await page(user);
    assert.ok(
      'items' in publicRows &&
        publicRows.items.every((x) => !x.action.startsWith('admin.')),
    );
    assert.ok(
      !/password_hash|argon2|sessionHash|token_hash|csrf|synthetic@example.invalid|Synthetic changed temporary password/.test(
        JSON.stringify(privateRows),
      ),
    );
  },
);
await check(
  'deactivated accounts remain referenced and self administrative changes still work',
  async () => {
    const other = await as(admin, () =>
      users.execute(
        {
          action: 'create',
          username: 'journal.second.admin',
          displayName: 'Synthetic Second Admin',
          role: 'admin',
          password: 'Synthetic second password',
        },
        true,
      ),
    );
    await owner.query(
      'UPDATE gf.users SET must_change_password=false,temporary_expires_at=NULL WHERE id=$1',
      [other.id],
    );
    const own = await as(admin, () => users.profile());
    await as(admin, () =>
      users.execute(
        {
          action: 'update',
          id: own.id,
          version: own.version,
          displayName: own.displayName,
          email: null,
          role: 'admin',
          active: false,
        },
        true,
      ),
    );
    assert.equal(await identity.session(login.token), null);
    const newLogin = await identity.login(
      'journal.second.admin',
      'Synthetic second password',
      'synthetic',
      true,
    );
    admin = (await identity.session(newLogin.token))!;
    const old = await page(admin, { actor: own.id });
    assert.ok(
      'items' in old &&
        old.items.some((x) => x.actorName === 'Synthetic Admin'),
    );
  },
);
await check(
  'runtime cannot insert, edit or delete committed journal rows',
  async () => {
    await assert.rejects(() =>
      db.transaction((c) =>
        c.query('UPDATE gf.activity_groups SET actor_name=$1', ['forged']),
      ),
    );
    await assert.rejects(() =>
      db.transaction((c) => c.query('DELETE FROM gf.activity_changes')),
    );
    await assert.rejects(() =>
      db.transaction((c) =>
        c.query(
          "INSERT INTO gf.activity_groups(scope,action,actor_name,actor_kind)VALUES('business','fake','fake','user')",
        ),
      ),
    );
    await assert.rejects(() =>
      owner.query("UPDATE gf.activity_groups SET actor_name='forged'"),
    );
  },
);
await check(
  'stable snapshot pagination excludes late commits and concurrent new activities',
  async () => {
    let entered!: () => void, release!: () => void;
    const held = new Promise<void>((r) => (entered = r)),
      resume = new Promise<void>((r) => (release = r));
    const category = (
        await db.read(
          'SELECT id::text FROM gf.categories WHERE app_group LIMIT 1',
        )
      )[0].id,
      c = cmd('master.category', {});
    const late = as(admin, () =>
      new CommandExecutor(db).execute(c, async (s) => {
        await s.query(
          'UPDATE gf.categories SET position=position+1 WHERE id=$1',
          [category],
        );
        entered();
        await resume;
        return { ...c, result: { id: category } };
      }),
    );
    await held;
    const first = await page(admin, { limit: '1' });
    assert.ok('items' in first);
    if (!('items' in first)) return;
    release();
    await late;
    const lateId = (
      await db.read(
        'SELECT id::text FROM gf.activity_groups WHERE command_id=$1',
        [c.commandId],
      )
    )[0].id;
    const seen = new Set(first.items.map((x) => x.source + ':' + x.id));
    let next = first.cursor;
    while (next) {
      const part = await page(admin, { limit: '50', cursor: next });
      assert.ok('items' in part);
      if (!('items' in part)) break;
      for (const item of part.items) {
        assert.ok(!seen.has(item.source + ':' + item.id));
        seen.add(item.source + ':' + item.id);
      }
      next = part.cursor;
    }
    assert.ok(!seen.has('event:' + lateId));
    const fresh = await page(admin, { action: 'master.category' });
    assert.ok('items' in fresh && fresh.items.some((x) => x.id === lateId));
  },
);
await check(
  'identical timestamps have a stable tie break with no duplicate pages',
  async () => {
    await owner.query(
      "INSERT INTO gf.activity_groups(scope,action,actor_user_id,actor_name,actor_kind,occurred_at) SELECT 'business','master.rule',$1,'Synthetic tied actor','user','2026-01-01' FROM generate_series(1,9)",
      [admin.userId],
    );
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const p = await page(admin, {
        action: 'master.rule',
        limit: '2',
        ...(cursor ? { cursor } : {}),
      });
      assert.ok('items' in p);
      if (!('items' in p)) break;
      for (const row of p.items) {
        assert.ok(!seen.has(row.id));
        seen.add(row.id);
      }
      cursor = p.cursor;
    } while (cursor);
    assert.equal(seen.size, 9);
  },
);
await check(
  '100000 entries preserve bounded pages, selective filters and actual index plans',
  async () => {
    await owner.query("SET statement_timeout='120s'");
    await owner.query(
      `WITH inserted AS(INSERT INTO gf.activity_groups(scope,action,actor_user_id,actor_name,actor_kind,occurred_at) SELECT 'business',CASE WHEN i%2=0 THEN 'inventory.purchase' ELSE 'master.type' END,CASE WHEN i%3=0 THEN $1::uuid ELSE $2::uuid END,'Synthetic Scale Actor','user','2026-02-01'::timestamptz+i*interval '1 second' FROM generate_series(1,100000)i RETURNING id) INSERT INTO gf.activity_changes(group_id,object_type,object_id,object_name,product_id,after_value) SELECT id,'products',$3::text,'Synthetic scale '||lpad((row_number()OVER())::text,6,'0'),$3::bigint,'{"name":"Synthetic scale"}'::jsonb FROM inserted`,
      [admin.userId, user.userId, product],
    );
    await owner.query(
      'ANALYZE gf.activity_groups; ANALYZE gf.activity_changes; ANALYZE gf.inventory_operations',
    );
    const captured = { sql: '', values: [] as unknown[] };
    const wrapped = new WeakSet<object>();
    db.pool.on('acquire', (client) => {
      if (wrapped.has(client)) return;
      wrapped.add(client);
      client.query = new Proxy(client.query, {
        apply(target, self, args) {
          if (
            typeof args[0] === 'string' &&
            args[0].includes('FROM gf.activity_feed f')
          ) {
            captured.sql = args[0];
            captured.values = args[1];
          }
          return Reflect.apply(target, self, args);
        },
      });
    });
    const cases: Record<string, Record<string, string>> = {
      recent: {},
      actor: { actor: admin.userId },
      action: { action: 'master.type' },
      product: { product },
      search: { q: 'Synthetic scale 00001' },
      period: { from: '2026-02-01', until: '2026-02-01' },
      combined: {
        actor: admin.userId,
        action: 'master.type',
        product,
        from: '2026-02-01',
        until: '2026-02-02',
      },
    };
    const results: Record<string, unknown> = {};
    for (const [name, filters] of Object.entries(cases)) {
      const times: number[] = [];
      for (let i = 0; i < 12; i++) {
        const start = performance.now(),
          p = await page(admin, filters);
        assert.ok('items' in p && p.items.length <= 25);
        if (i >= 2) times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      const plan = (
        await owner.query(
          'EXPLAIN(ANALYZE,BUFFERS,FORMAT JSON) ' + captured.sql,
          captured.values,
        )
      ).rows[0]['QUERY PLAN'];
      assert.ok(JSON.stringify(plan).includes('Index'));
      results[name] = {
        p50: times[4],
        p95: times[9],
        samples: 10,
        warmups: 2,
        plan,
      };
    }
    await mkdir('test-results', { recursive: true });
    await writeFile(
      'test-results/v100-m3-history-scale.json',
      JSON.stringify(
        { entries: 100000, results, storage: process.env.GF_TEST_STORAGE },
        null,
        2,
      ),
    );
  },
);
// Preserve the measurement order and report immediately. Assert the same budget
// after the remaining functional cases so a slow run still exercises them.
const m3 = await as(admin, () => benchmark(() => buy()));
const allowance = Math.max(v060.p95 * 0.1, 20);
await writeFile(
  'test-results/v100-m3-engine-performance.json',
  JSON.stringify(
    {
      v060,
      m2,
      m3,
      allowanceMs: allowance,
      deltaFromV060: m3.p95 - v060.p95,
      deltaFromM2: m3.p95 - m2.p95,
      storage: process.env.GF_TEST_STORAGE,
    },
    null,
    2,
  ),
);
console.log(JSON.stringify({ v060, m2, m3, allowance }));
await check(
  'concurrent household members retain their own actor and exact ledger integrity',
  async () => {
    const commands = Array.from({ length: 8 }, () =>
      cmd('inventory.purchase', {
        barcode: '0000000000017',
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      }),
    );
    await Promise.all(
      commands.map((c, i) => as(i % 2 ? user : admin, () => buy(c))),
    );
    const rows = await db.read(
      'SELECT command_id::text,actor_user_id::text FROM gf.activity_groups WHERE command_id=ANY($1::uuid[])',
      [commands.map((c) => c.commandId)],
    );
    assert.equal(rows.length, 8);
    for (let i = 0; i < 8; i++)
      assert.equal(
        rows.find((r) => r.command_id === commands[i].commandId)!.actor_user_id,
        i % 2 ? user.userId : admin.userId,
      );
    assert.equal(
      (
        await db.read(
          'SELECT count(*)::text AS n FROM gf.stock_batches b WHERE b.remaining<>(SELECT coalesce(sum(delta),0) FROM gf.inventory_movements WHERE batch_id=b.id)',
        )
      )[0].n,
      '0',
    );
  },
);
await check(
  'calendar-derived demand has a real System actor and repeated reconciliation creates no duplicate',
  async () => {
    const type = await as(admin, () =>
      shopping.execute(
        cmd('type.create', {
          name: 'Synthetic calendar journal',
          unitId: unit,
          minimum: '1',
        }),
      ),
    );
    await owner.query('UPDATE gf.products SET type_id=$1 WHERE id=$2', [
      (type.result as { id: string }).id,
      product,
    ]);
    await owner.query(
      "UPDATE gf.stock_batches SET due_date='2027-01-01',date_kind='best_before' WHERE product_id=$1",
      [product],
    );
    let clock = Date.parse('2027-01-01T10:00:00Z');
    const calendarDb = new Database(runtimeUrl, 4, {
        schemaVersion: 8,
        now: () => clock,
      }),
      calendar = new Experience(calendarDb);
    await calendar.check();
    clock += 86400000;
    await calendar.check();
    const events = await db.read(
      "SELECT id::text,actor_user_id,actor_kind,actor_name FROM gf.activity_groups WHERE action='system.planning'",
    );
    assert.ok(events.length);
    assert.equal(events.at(-1)!.actor_user_id, null);
    assert.equal(events.at(-1)!.actor_kind, 'system');
    assert.equal(events.at(-1)!.actor_name, 'System');
    await calendar.check();
    assert.equal(
      (
        await db.read(
          "SELECT count(*)::text AS n FROM gf.activity_groups WHERE action='system.planning'",
        )
      )[0].n,
      String(events.length),
    );
    await calendarDb.close();
  },
);
await check(
  'own password and session security events are secret-free and admin-only',
  async () => {
    await identity.changePassword(
      user,
      'Synthetic member password',
      'Synthetic new member password',
    );
    const again = await identity.login(
        'journal.user',
        'Synthetic new member password',
        'synthetic',
        true,
      ),
      actor = (await identity.session(again.token))!;
    await as(actor, () =>
      users.execute({ action: 'revoke', sessionId: 'all' }),
    );
    assert.equal(await identity.session(again.token), null);
    const p = await page(admin, {
      scope: 'admin',
      action: 'security.password.change',
    });
    assert.ok('items' in p && p.items.length === 1);
    assert.ok(
      !/Synthetic new member password|argon2|token_hash|password_hash|csrf/.test(
        JSON.stringify(p),
      ),
    );
    const sessions = await page(admin, {
      scope: 'admin',
      action: 'security.session.revoke',
    });
    assert.ok('items' in sessions && sessions.items.length === 1);
  },
);
await check(
  'technical retention never removes permanent business history',
  async () => {
    const oldBusiness = (
      await owner.query(
        "INSERT INTO gf.activity_groups(scope,action,actor_name,actor_kind,occurred_at)VALUES('business','system.planning','Synthetic old system','system','2020-01-01')RETURNING id::text",
      )
    ).rows[0].id;
    const oldAdmin = (
      await owner.query(
        "INSERT INTO gf.activity_groups(scope,action,actor_name,actor_kind,occurred_at)VALUES('admin','security.admin.recover','Synthetic old operator','system','2020-01-01')RETURNING id::text",
      )
    ).rows[0].id;
    await owner.query(
      "INSERT INTO gf.activity_changes(group_id,object_type,object_id,object_name,after_value)VALUES($1,'users','old','Synthetic old operator','{}')",
      [oldAdmin],
    );
    await db.transaction((c) => c.query('SELECT gf.activity_prune_security()'));
    assert.equal(
      (
        await db.read(
          'SELECT count(*)::text AS n FROM gf.activity_groups WHERE id=$1',
          [oldAdmin],
        )
      )[0].n,
      '0',
    );
    assert.equal(
      (
        await db.read(
          'SELECT count(*)::text AS n FROM gf.activity_groups WHERE id=$1',
          [oldBusiness],
        )
      )[0].n,
      '1',
    );
  },
);
await check(
  'restore generation fences cursors while preserving visibility of all restored committed history',
  async () => {
    const prior = await page(admin, { limit: '1' });
    assert.ok('items' in prior && prior.cursor);
    await owner.query('UPDATE gf.auth_state SET generation=gen_random_uuid()');
    const fresh = await identity.login(
      'journal.second.admin',
      'Synthetic second password',
      'synthetic',
      true,
    );
    admin = (await identity.session(fresh.token))!;
    if ('items' in prior)
      await assert.rejects(() =>
        page(admin, { limit: '1', cursor: prior.cursor! }),
      );
    const current = await page(admin, { action: 'system.planning' });
    assert.ok('items' in current && current.items.length > 0);
  },
);
await check(
  'normalized product changes retain exact nutrition values and bound text without copying raw evidence',
  async () => {
    const command = cmd('catalog.profile', {}),
      exact = '0.123456789012345678901234567890';
    await as(admin, () =>
      new CommandExecutor(db).execute(command, async (s) => {
        await s.query(
          'INSERT INTO gf.product_profile(product_id,metadata)VALUES($1,$2::jsonb)ON CONFLICT(product_id)DO UPDATE SET metadata=excluded.metadata',
          [
            product,
            JSON.stringify({
              ingredients: {
                state: 'value',
                value: 'Synthetic ingredient '.repeat(1000),
              },
              nutrition: {
                state: 'value',
                value: { salt_100g: exact, unneededRaw: 'must not be copied' },
              },
              source: 'https://synthetic.invalid/private',
              imageSource: 'https://synthetic.invalid/image',
            }),
          ],
        );
        return { ...command, result: { productId: product } };
      }),
    );
    const rows = await db.read(
      "SELECT d.after_value FROM gf.activity_changes d JOIN gf.activity_groups g ON g.id=d.group_id WHERE g.command_id=$1 AND d.object_type='product_profile'",
      [command.commandId],
    );
    assert.equal(rows[0].after_value.metadata.nutrition.value.salt_100g, exact);
    assert.ok(
      rows[0].after_value.metadata.ingredients.value.endsWith('(gekürzt)'),
    );
    assert.ok(
      !/unneededRaw|must not be copied|synthetic.invalid/.test(
        JSON.stringify(rows),
      ),
    );
  },
);
await db.close();
await owner.end();
await check(
  'paired cumulative p95 stays within the v060 budget and records M2 separately',
  async () => {
    assert.ok(m3.p95 <= v060.p95 + allowance);
  },
);
console.log(`${checks} M3 PG18 history checks passed`);
