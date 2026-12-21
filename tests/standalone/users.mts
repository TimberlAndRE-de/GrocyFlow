import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { migrate } from '../../scripts/db-migrate.mts';
import { Database } from '../../src/lib/server/database/database.ts';
import { Identity, provisionAdmin } from '../../src/lib/server/identity.ts';
import { Users, AccountError } from '../../src/lib/server/users.ts';
import { withActor, type Actor } from '../../src/lib/server/auth-context.ts';
import { Experience } from '../../src/lib/server/experience.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
if (process.env.GF_PG_DISPOSABLE !== '1')
  throw Error('Disposable fixture required');
const migrationUrl = process.env.GF_TEST_MIGRATION_URL!,
  runtimeUrl = process.env.GF_TEST_RUNTIME_URL!;
const migration = new pg.Client({ connectionString: migrationUrl });
await migration.connect();
await migration.query('SET ROLE gf_migration');
let checks = 0;
async function check(name: string, work: () => Promise<void>) {
  await work();
  console.log(`ok users ${++checks} - ${name}`);
}
await migrate(migrationUrl, 5);
let db = new Database(runtimeUrl, 4, { schemaVersion: 5 });
let stock = new InventoryEngine(db);
const epoch = await stock.epoch();
const unit = (
  await db.read("SELECT id::text FROM gf.quantity_units WHERE code='g'")
)[0].id;
const location = (await db.read('SELECT id::text FROM gf.locations LIMIT 1'))[0]
  .id;
const command = (action: string, payload: unknown) => ({
  protocol: 1 as const,
  commandId: randomUUID(),
  epoch,
  action,
  payload,
});
await stock.execute(
  command('inventory.purchase', {
    barcode: '0000000000017',
    draft: {
      name: 'Synthetic M2 stock',
      stockUnitId: unit,
      packageUnitId: unit,
      packageAmount: '125.25',
      locationId: location,
      ownerConfirmed: true,
    },
    due: { date: null, kind: 'unknown' },
  }),
);
const buy = () =>
  stock.execute(
    command('inventory.purchase', {
      barcode: '0000000000017',
      barcodeVersion: '1',
      due: { date: null, kind: 'unknown' },
    }),
  );
async function benchmark(work: () => Promise<unknown>) {
  const times: number[] = [];
  for (let i = 0; i < 60; i++) {
    const start = performance.now();
    await work();
    if (i >= 10) times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { samples: 50, p50: times[24], p95: times[47] };
}
const baseline = await benchmark(buy);
await db.close();
await migrate(migrationUrl, 6);
await provisionAdmin(migration, {
  username: 'root.admin',
  displayName: 'Synthetic Admin',
  password: 'Synthetic root password',
});
await migration.query(
  'UPDATE gf.users SET must_change_password=false,temporary_expires_at=NULL',
);
await migration.query(
  "SELECT gf.record_notice('off:m2','off','warning','Synthetic previous notice','{}',true,'one')",
);
await migration.query('UPDATE gf.notifications SET seen_at=now()');
const schema6 = new Database(runtimeUrl, 4, { schemaVersion: 6 });
const retainedLogin = await new Identity(schema6).login(
  'root.admin',
  'Synthetic root password',
  'synthetic-before-m2',
  true,
);
assert.equal(retainedLogin.status, 200);
await schema6.close();
const snapshot = (
  await migration.query(
    'SELECT count(*)::text AS n,sum(remaining)::text AS quantity FROM gf.stock_batches',
  )
).rows;
await migrate(migrationUrl, 7);
db = new Database(runtimeUrl, 10, { schemaVersion: 7 });
stock = new InventoryEngine(db);
const identity = new Identity(db),
  users = new Users(db),
  experience = new Experience(db);
const rootPassword = 'Synthetic root password',
  userPassword = 'Synthetic user password';
async function login(name: string, password = userPassword) {
  await migration.query('DELETE FROM gf.login_rate_limits');
  const result = await identity.login(name, password, 'synthetic', true);
  assert.equal(result.status, 200);
  const actor = await identity.session(result.token);
  assert.ok(actor);
  return { actor, token: result.token! };
}
let root = await login('root.admin', rootPassword);
const as = <T,>(actor: Actor, work: () => T) => withActor(actor, work);
const create = (name: string, role = 'user') =>
  as(root.actor, () =>
    users.execute(
      {
        action: 'create',
        username: name,
        displayName: 'Test ' + name,
        email: null,
        role,
        password: userPassword,
      },
      true,
    ),
  );
const profile = (actor: Actor) => as(actor, () => users.profile());
async function edit(
  actor: Actor,
  target: Record<string, unknown>,
  changes: Record<string, unknown>,
) {
  return as(actor, () =>
    users.execute(
      {
        action: 'update',
        id: target.id,
        version: target.version,
        displayName: target.displayName,
        email: target.email,
        role: target.role,
        active: target.active,
        ...changes,
      },
      true,
    ),
  );
}
await check(
  'schema 6 to 7 preserves business stock and historical global read state without assigning it',
  async () => {
    assert.equal(await db.ready(), true);
    assert.equal(
      (await identity.session(retainedLogin.token))!.userId,
      root.actor.userId,
    );
    assert.deepEqual(
      (
        await migration.query(
          'SELECT count(*)::text AS n,sum(remaining)::text AS quantity FROM gf.stock_batches',
        )
      ).rows,
      snapshot,
    );
    const notices = await as(root.actor, () => experience.notifications());
    assert.equal(notices[0].seen_at, null);
    assert.equal(
      (
        await db.read(
          'SELECT count(*)::text AS n FROM gf.notification_user_state',
        )
      )[0].n,
      '0',
    );
  },
);
let alice = await create('Alice.User');
await create('bob.user');
await check(
  'administrator creates normalized immutable accounts, temporary passwords and private metadata',
  async () => {
    assert.equal(alice.username, 'alice.user');
    assert.equal(alice.mustChangePassword, true);
    assert.ok(Date.parse(alice.temporaryExpiresAt) - Date.now() <= 86400000);
    assert.ok(!JSON.stringify(alice).includes('argon2'));
    assert.equal(alice.email, null);
  },
);
let a = await login('alice.user'),
  b = await login('bob.user');
await check(
  'temporary password restricts profile access until M1 password change',
  async () => {
    assert.equal(a.actor.mustChangePassword, true);
    await assert.rejects(() => profile(a.actor));
    await identity.changePassword(
      a.actor,
      userPassword,
      'Synthetic Alice permanent password',
    );
    await identity.changePassword(
      b.actor,
      userPassword,
      'Synthetic Bob permanent password',
    );
    assert.equal(await identity.session(a.token), null);
  },
);
a = await login('alice.user', 'Synthetic Alice permanent password');
b = await login('bob.user', 'Synthetic Bob permanent password');
await check(
  'normal user cannot list, create or inspect foreign sessions',
  async () => {
    for (const work of [
      () => users.list(),
      () =>
        users.execute(
          {
            action: 'create',
            username: 'intruder',
            displayName: 'X',
            email: null,
            role: 'admin',
            password: userPassword,
          },
          true,
        ),
      () => users.sessions(root.actor.userId),
    ])
      await assert.rejects(() => as(a.actor, work));
    assert.equal(
      (
        await db.read(
          "SELECT count(*)::text AS n FROM gf.users WHERE username='intruder'",
        )
      )[0].n,
      '0',
    );
  },
);
await check(
  'own Unicode profile/email update and foreign profile injection rejection',
  async () => {
    const p = await profile(a.actor);
    const r = await as(a.actor, () =>
      users.execute({
        action: 'update',
        version: p.version,
        displayName: 'Änne 🍎',
        email: 'synthetic@example.invalid',
      }),
    );
    assert.equal(r.displayName, 'Änne 🍎');
    assert.equal(r.email, 'synthetic@example.invalid');
    await assert.rejects(() =>
      as(a.actor, () =>
        users.execute({
          action: 'update',
          id: b.actor.userId,
          version: '1',
          displayName: 'bad',
          email: null,
        }),
      ),
    );
    await assert.rejects(() =>
      as(a.actor, () =>
        users.execute({
          action: 'update',
          username: 'renamed',
          version: r.version,
          displayName: 'bad',
          email: null,
        }),
      ),
    );
    await assert.rejects(() =>
      as(a.actor, () =>
        users.execute({
          action: 'update',
          version: r.version,
          displayName: 'bad',
          email: 'bad\n@example.invalid',
        }),
      ),
    );
  },
);
await check(
  'profile version conflicts do not overwrite concurrent edits',
  async () => {
    const p = await profile(a.actor);
    await as(a.actor, () =>
      users.execute({
        action: 'update',
        version: p.version,
        displayName: p.displayName,
        email: null,
      }),
    );
    await assert.rejects(
      () =>
        as(a.actor, () =>
          users.execute({
            action: 'update',
            version: p.version,
            displayName: 'stale',
            email: null,
          }),
        ),
      (e: unknown) => e instanceof AccountError && e.status === 409,
    );
  },
);
await check(
  'login name cannot change, be deleted, or be reused after deactivation',
  async () => {
    alice = await profile(a.actor);
    await edit(root.actor, alice, { active: false });
    assert.equal(await identity.session(a.token), null);
    await assert.rejects(() => profile(a.actor));
    await assert.rejects(() => create('alice.user'));
    await assert.rejects(() =>
      db.transaction((c) =>
        c.query('DELETE FROM gf.users WHERE id=$1', [alice.id]),
      ),
    );
    await assert.rejects(() =>
      db.transaction((c) =>
        c.query("UPDATE gf.users SET username='changed' WHERE id=$1", [
          alice.id,
        ]),
      ),
    );
    const latest = (await as(root.actor, () => users.list())).find(
      (u) => u.id === alice.id,
    )!;
    await edit(root.actor, latest, { active: true });
    assert.equal(await identity.session(a.token), null);
    a = await login('alice.user', 'Synthetic Alice permanent password');
  },
);
await check(
  'administrative edits preserve Unicode/email and role changes revoke all old sessions',
  async () => {
    alice = await profile(a.actor);
    await edit(root.actor, alice, {
      role: 'admin',
      displayName: 'Änne Admin',
      email: 'admin@example.invalid',
    });
    assert.equal(await identity.session(a.token), null);
    a = await login('alice.user', 'Synthetic Alice permanent password');
    assert.equal(a.actor.role, 'admin');
    alice = await profile(a.actor);
    await edit(root.actor, alice, { role: 'user' });
    assert.equal(await identity.session(a.token), null);
    a = await login('alice.user', 'Synthetic Alice permanent password');
    assert.equal(a.actor.role, 'user');
  },
);
await check(
  'administrative password reset revokes sessions and cannot place password in receipts',
  async () => {
    alice = await profile(a.actor);
    await as(root.actor, () =>
      users.execute(
        {
          action: 'reset',
          id: alice.id,
          version: alice.version,
          password: 'Synthetic reset password',
        },
        true,
      ),
    );
    assert.equal(await identity.session(a.token), null);
    a = await login('alice.user', 'Synthetic reset password');
    assert.equal(a.actor.mustChangePassword, true);
    assert.equal(
      (
        await db.read(
          "SELECT count(*)::text AS n FROM gf.idempotency_records WHERE receipt::text LIKE '%Synthetic reset password%'",
        )
      )[0].n,
      '0',
    );
    await identity.changePassword(
      a.actor,
      'Synthetic reset password',
      'Synthetic Alice permanent password',
    );
    a = await login('alice.user', 'Synthetic Alice permanent password');
  },
);
await check(
  'expired temporary password is denied, admin can replace it',
  async () => {
    const u = await create('expired.user');
    await migration.query(
      "UPDATE gf.users SET temporary_expires_at=now()-interval '1 second' WHERE id=$1",
      [u.id],
    );
    await migration.query('DELETE FROM gf.login_rate_limits');
    assert.equal(
      (await identity.login('expired.user', userPassword, 'synthetic', false))
        .status,
      401,
    );
    await as(root.actor, () =>
      users.execute(
        {
          action: 'reset',
          id: u.id,
          version: u.version,
          password: userPassword,
        },
        true,
      ),
    );
    assert.equal((await login('expired.user')).actor.mustChangePassword, true);
  },
);
await check(
  'own and admin session views expose public IDs only and target user is checked',
  async () => {
    const extra = await login(
      'alice.user',
      'Synthetic Alice permanent password',
    );
    const list = await as(a.actor, () => users.sessions());
    assert.equal(list.length, 2);
    assert.ok(list.some((s) => s.current));
    assert.ok(
      !/token_hash|sessionHash|csrf|generation|context/.test(
        JSON.stringify(list),
      ),
    );
    await assert.rejects(() =>
      as(b.actor, () =>
        users.execute({
          action: 'revoke',
          id: a.actor.userId,
          sessionId: list[0].id,
        }),
      ),
    );
    await as(a.actor, () =>
      users.execute({
        action: 'revoke',
        sessionId: list.find((s) => !s.current)!.id,
      }),
    );
    assert.equal(await identity.session(extra.token), null);
    const adminList = await as(root.actor, () =>
      users.sessions(b.actor.userId),
    );
    await as(root.actor, () =>
      users.execute(
        { action: 'revoke', id: b.actor.userId, sessionId: adminList[0].id },
        true,
      ),
    );
    assert.equal(await identity.session(b.token), null);
    b = await login('bob.user', 'Synthetic Bob permanent password');
  },
);
await check(
  'personal defaults are isolated, email disabled, household timezone and camera remain separate',
  async () => {
    const pa = await as(a.actor, () => experience.preferences()),
      pb = await as(b.actor, () => experience.preferences());
    assert.equal(pa.value.delivery.emailOptIn, false);
    assert.equal(pa.value.delivery.time, '08:00');
    assert.equal(pa.value.delivery.timezone, db.timezone);
    assert.equal(pa.value.backupFailure, false);
    assert.ok(!JSON.stringify(pa).includes('camera'));
    const next = {
      ...pa.value,
      theme: 'dark',
      sound: false,
      vibration: false,
      sort: 'date-desc',
      off: false,
    };
    await as(a.actor, () =>
      experience.execute(
        command('profile.preferences', { version: pa.version, value: next }),
      ),
    );
    const changed = await as(a.actor, () => experience.preferences());
    assert.equal(changed.value.theme, 'dark');
    assert.deepEqual(await as(b.actor, () => experience.preferences()), pb);
    const device = await login(
      'alice.user',
      'Synthetic Alice permanent password',
    );
    assert.deepEqual(
      await as(device.actor, () => experience.preferences()),
      changed,
    );
    await assert.rejects(() =>
      as(a.actor, () =>
        experience.execute(
          command('profile.preferences', {
            version: changed.version,
            value: { ...next, cameraId: 'private-device' },
          }),
        ),
      ),
    );
    assert.equal((await experience.householdPreferences()).value.off, true);
    await assert.rejects(() =>
      as(a.actor, () =>
        experience.execute(
          command('profile.preferences', {
            version: changed.version,
            value: {
              ...changed.value,
              delivery: { ...changed.value.delivery, timezone: 'Invalid/Zone' },
            },
          }),
        ),
      ),
    );
    await as(a.actor, () =>
      experience.execute(
        command('profile.preferences', {
          version: changed.version,
          value: {
            ...changed.value,
            delivery: {
              ...changed.value.delivery,
              emailOptIn: true,
              frequency: 'weekly',
              time: '09:15',
              weekday: 4,
            },
          },
        }),
      ),
    );
    const optedIn = await as(a.actor, () => experience.preferences());
    assert.equal(optedIn.value.delivery.emailOptIn, true);
    assert.equal(optedIn.value.delivery.frequency, 'weekly');
    assert.equal(optedIn.value.delivery.time, '09:15');
    assert.equal(
      (await as(b.actor, () => experience.preferences())).value.delivery
        .emailOptIn,
      false,
    );
  },
);
await check(
  'personal disabling cannot stop events or change another user read status',
  async () => {
    await experience.notice(
      'off:independent',
      'off',
      'warning',
      'Synthetic independent notice',
      {},
      true,
      'one',
    );
    assert.ok(
      !(await as(a.actor, () => experience.notifications())).some(
        (n) => n.title === 'Synthetic independent notice',
      ),
    );
    const notices = await as(b.actor, () => experience.notifications());
    const n = notices.find((n) => n.title === 'Synthetic independent notice')!;
    assert.ok(n);
    await as(b.actor, () =>
      experience.execute(command('notifications.read', { ids: [n.id] })),
    );
    const pa = await as(a.actor, () => experience.preferences());
    await as(a.actor, () =>
      experience.execute(
        command('profile.preferences', {
          version: pa.version,
          value: { ...pa.value, off: true },
        }),
      ),
    );
    assert.equal(
      (await as(a.actor, () => experience.notifications())).find(
        (x) => x.id === n.id,
      )!.seen_at,
      null,
    );
    assert.ok(
      (await as(b.actor, () => experience.notifications())).find(
        (x) => x.id === n.id,
      )!.seen_at,
    );
    assert.equal(
      (
        await db.read('SELECT seen_at FROM gf.notifications WHERE id=$1', [
          n.id,
        ])
      )[0].seen_at,
      null,
    );
  },
);
await check(
  'technical backup notifications are admin-only including read operations and settings',
  async () => {
    await experience.notice(
      'backup:m2',
      'backupFailure',
      'error',
      'Synthetic technical failure',
      {},
      true,
      'one',
    );
    const n = (await as(root.actor, () => experience.notifications())).find(
      (n) => n.kind === 'backupFailure',
    )!;
    assert.ok(n);
    assert.ok(
      !(await as(a.actor, () => experience.notifications())).some(
        (x) => x.id === n.id,
      ),
    );
    await as(a.actor, () =>
      experience.execute(command('notifications.read', { ids: [n.id] })),
    );
    assert.equal(
      (
        await db.read(
          'SELECT count(*)::text AS n FROM gf.notification_user_state WHERE user_id=$1 AND notification_id=$2',
          [a.actor.userId, n.id],
        )
      )[0].n,
      '0',
    );
    const p = await as(a.actor, () => experience.preferences());
    await assert.rejects(() =>
      as(a.actor, () =>
        experience.execute(
          command('profile.preferences', {
            version: p.version,
            value: { ...p.value, backupFailure: true },
          }),
        ),
      ),
    );
  },
);
await check(
  'simultaneous self demotions cannot remove the last administrator',
  async () => {
    await create('second.admin', 'admin');
    let second = await login('second.admin');
    await identity.changePassword(
      second.actor,
      userPassword,
      'Synthetic second permanent password',
    );
    second = await login('second.admin', 'Synthetic second permanent password');
    const r = await profile(root.actor),
      s = await profile(second.actor);
    const results = await Promise.allSettled([
      edit(root.actor, r, { role: 'user' }),
      edit(second.actor, s, { role: 'user' }),
    ]);
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(
      (
        await db.read(
          "SELECT count(*)::text AS n FROM gf.users WHERE active AND role='admin'",
        )
      )[0].n,
      '1',
    );
    await migration.query(
      "UPDATE gf.users SET role='admin' WHERE username='root.admin'",
    );
    root = await login('root.admin', rootPassword);
  },
);
await check(
  'simultaneous cross-admin deactivation serializes actor validation and preserves an admin',
  async () => {
    const second = (await as(root.actor, () => users.list())).find(
      (x) => x.username === 'second.admin',
    )!;
    await edit(root.actor, second, { role: 'admin', active: true });
    const other = await login(
      'second.admin',
      'Synthetic second permanent password',
    );
    const r = await profile(root.actor),
      s = await profile(other.actor);
    const results = await Promise.allSettled([
      edit(root.actor, s, { active: false }),
      edit(other.actor, r, { active: false }),
    ]);
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(
      (
        await db.read(
          "SELECT count(*)::text AS n FROM gf.users WHERE active AND role='admin'",
        )
      )[0].n,
      '1',
    );
    await migration.query(
      "UPDATE gf.users SET active=true,role='admin' WHERE username='root.admin'",
    );
    root = await login('root.admin', rootPassword);
  },
);
await check(
  'revocation waits for an authorized transaction and all later stock commands fail',
  async () => {
    const target = await profile(b.actor);
    let acquired!: () => void, release!: () => void;
    const locked = new Promise<void>((r) => (acquired = r)),
      resume = new Promise<void>((r) => (release = r));
    const { lockActor } = await import('../../src/lib/server/auth-context.ts');
    const running = as(b.actor, () =>
      db.transaction(async (c) => {
        await lockActor(c, 'inventory.purchase');
        acquired();
        await resume;
        await c.query('SELECT 1');
      }),
    );
    await locked;
    let finished = false;
    const revoke = edit(root.actor, target, { active: false }).then(() => {
      finished = true;
    });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(finished, false);
    release();
    await Promise.all([running, revoke]);
    assert.equal(await identity.session(b.token), null);
    await assert.rejects(() => as(b.actor, buy));
  },
);
await check(
  'paired schema 5 versus schema 7 stock booking p95 gate',
  async () => {
    const upgraded = await as(root.actor, () => benchmark(buy));
    const allowance = Math.max(baseline.p95 * 0.1, 20);
    await mkdir('test-results', { recursive: true });
    await writeFile(
      'test-results/v100-m2-engine-performance.json',
      JSON.stringify(
        {
          baseline,
          upgraded,
          allowanceMs: allowance,
          storage: process.env.GF_TEST_STORAGE,
          container: process.env.GF_TEST_CONTAINER,
        },
        null,
        2,
      ),
    );
    assert.ok(upgraded.p95 <= baseline.p95 + allowance);
    console.log(JSON.stringify({ baseline, upgraded, allowanceMs: allowance }));
  },
);
await check(
  'runtime grants do not permit changing immutable names, deleting users or old actor bindings',
  async () => {
    await assert.rejects(() =>
      db.transaction((c) =>
        c.query("UPDATE gf.users SET username='reused' WHERE id=$1", [
          a.actor.userId,
        ]),
      ),
    );
    await assert.rejects(() =>
      db.transaction((c) =>
        c.query('DELETE FROM gf.users WHERE id=$1', [a.actor.userId]),
      ),
    );
    const perms = (
      await db.read(
        "SELECT has_table_privilege(current_user,'gf.notification_user_state','SELECT') AS read,has_table_privilege(current_user,'gf.users','DELETE') AS delete",
      )
    )[0];
    assert.equal(perms.read, true);
    assert.equal(perms.delete, false);
  },
);
await db.close();
await migration.end();
console.log(`M2 PostgreSQL checks passed: ${checks}`);
