import assert from 'node:assert/strict';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { SMTPServer } from 'smtp-server';
import { Database } from '../../src/lib/server/database/database.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
import { Identity, provisionAdmin } from '../../src/lib/server/identity.ts';
import { withActor } from '../../src/lib/server/auth-context.ts';
import { Mail } from '../../src/lib/server/mail.ts';
import { createMailKey } from '../../src/lib/server/mail-key.ts';
import { migrate } from '../../scripts/db-migrate.mts';
if (process.env.GF_PG_DISPOSABLE !== '1')
  throw Error('Isolated synthetic performance fixture required');
const migrationUrl = process.env.GF_TEST_MIGRATION_URL!,
  runtimeUrl = process.env.GF_TEST_RUNTIME_URL!;
const owner = new pg.Client({ connectionString: migrationUrl });
await owner.connect();
await owner.query('SET ROLE gf_migration');
const temp = await mkdtemp(join(tmpdir(), 'grocyflow-mail-perf-'));
async function archived(kind: string, path: string) {
  return import(
    pathToFileURL(resolve('.cache/m4-baselines', kind, 'src/lib', path)).href
  );
}
const oldDb = (await archived('v060', 'server/database/database.ts')) as {
  Database: typeof Database;
};
const oldEngine = (await archived('v060', 'server/inventory/engine.ts')) as {
  InventoryEngine: typeof InventoryEngine;
};
await migrate(migrationUrl, 5);
let db = new oldDb.Database(runtimeUrl, 4, { schemaVersion: 5 });
let stock = new oldEngine.InventoryEngine(db);
const epoch = await stock.epoch();
const unit = (
  await db.read("SELECT id::text FROM gf.quantity_units WHERE code='g'")
)[0].id;
const location = (await db.read('SELECT id::text FROM gf.locations LIMIT 1'))[0]
  .id;
const cmd = (action: string, payload: unknown) => ({
  protocol: 1 as const,
  commandId: randomUUID(),
  epoch,
  action,
  payload,
});
const first = await stock.execute(
  cmd('inventory.purchase', {
    barcode: '0000000000017',
    draft: {
      name: 'Synthetic paired latency fixture',
      stockUnitId: unit,
      packageUnitId: unit,
      packageAmount: '5000',
      locationId: location,
      ownerConfirmed: true,
    },
    due: { date: null, kind: 'unknown' },
  }),
);
// Dedicated one-gram barcode avoids changing metadata or package contracts.
await owner.query(
  "INSERT INTO gf.barcodes(code,product_id,unit_id,package_amount) VALUES('0000000000024',$1,$2,1)",
  [first.productId, unit],
);
let actor: (fn: () => Promise<unknown>) => Promise<unknown> = (fn) => fn();
let activeProduct = first.productId,
  activeBarcode = '0000000000024',
  fixtureNumber = 0;
const purchase = () =>
  actor(() =>
    stock.execute(
      cmd('inventory.purchase', {
        barcode: activeBarcode,
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      }),
    ),
  );
const consume = () =>
  actor(() =>
    stock.execute(
      cmd('inventory.consume', {
        target: {
          kind: 'product',
          productId: activeProduct,
          amount: '1',
          unitId: unit,
        },
      }),
    ),
  );
type Stats = {
  samples: number;
  warmups: number;
  p50: number;
  p95: number;
  max: number;
};
async function benchmark(work: () => Promise<unknown>): Promise<Stats> {
  const times: number[] = [];
  for (let i = 0; i < 120; i++) {
    const start = performance.now();
    await work();
    if (i >= 20) times.push(performance.now() - start);
    // Same paced scanner workload in every phase. Idle intent time is outside
    // the measured operation, and each phase spans the real 30-second worker.
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  times.sort((a, b) => a - b);
  return {
    samples: 100,
    warmups: 20,
    p50: times[49],
    p95: times[94],
    max: times[99],
  };
}
const results: Record<string, { purchase: Stats; consume: Stats }> = {};
async function measure(name: string) {
  // Match per-product batch topology in every phase. Reusing the same product
  // would otherwise compare 120 batches in v0.6.0 with 720 in the last phase.
  fixtureNumber++;
  const initial = (await actor(() =>
    stock.execute(
      cmd('inventory.purchase', {
        barcode: 'perf-bulk-' + fixtureNumber,
        draft: {
          name: 'Synthetic paired ' + name,
          stockUnitId: unit,
          packageUnitId: unit,
          packageAmount: '5000',
          locationId: location,
          ownerConfirmed: true,
        },
        due: { date: null, kind: 'unknown' },
      }),
    ),
  )) as { productId: string };
  activeProduct = initial.productId;
  activeBarcode = 'perf-one-' + fixtureNumber;
  await owner.query(
    'INSERT INTO gf.barcodes(code,product_id,unit_id,package_amount) VALUES($1,$2,$3,1)',
    [activeBarcode, activeProduct, unit],
  );
  results[name] = {
    purchase: await benchmark(purchase),
    consume: await benchmark(consume),
  };
  console.log(name + ': ' + JSON.stringify(results[name]));
}
await measure('v060_actual_tag');
await db.close();
await migrate(migrationUrl, 8);
await provisionAdmin(owner, {
  username: 'mail.perf',
  displayName: 'Synthetic performance admin',
  password: 'Synthetic performance password',
});
await owner.query(
  "UPDATE gf.users SET must_change_password=false,temporary_expires_at=NULL,email='performance@example.invalid'",
);
const m3Db = (await archived('m3', 'server/database/database.ts')) as {
  Database: typeof Database;
};
const m3Engine = (await archived('m3', 'server/inventory/engine.ts')) as {
  InventoryEngine: typeof InventoryEngine;
};
const m3Identity = (await archived('m3', 'server/identity.ts')) as {
  Identity: typeof Identity;
};
const m3Context = (await archived('m3', 'server/auth-context.ts')) as {
  withActor: typeof withActor;
};
db = new m3Db.Database(runtimeUrl, 4, { schemaVersion: 8 });
stock = new m3Engine.InventoryEngine(db);
const login = await new m3Identity.Identity(db).login(
  'mail.perf',
  'Synthetic performance password',
  'synthetic',
  true,
);
assert.equal(login.status, 200);
const session = (await new m3Identity.Identity(db).session(login.token))!;
actor = (fn) => m3Context.withActor(session, fn);
await measure('m3_actual_129b39f');
await db.close();
await migrate(migrationUrl, 9);
db = new Database(runtimeUrl, 4, { schemaVersion: 9 });
stock = new InventoryEngine(db);
const current = (await new Identity(db).session(login.token))!;
actor = (fn) => withActor(current, fn);
const workerDb = new Database(runtimeUrl, 1, { schemaVersion: 9 });
const keyPath = join(temp, 'smtp-key.json');
await createMailKey(keyPath);
const container = process.env.GF_TEST_CONTAINER!;
function localDocker(args: string[]) {
  const result = spawnSync('docker', ['exec', container, ...args], {
    encoding: 'utf8',
  });
  if (result.status !== 0)
    throw Error('Synthetic certificate operation failed');
  return result.stdout;
}
localDocker([
  'openssl',
  'req',
  '-x509',
  '-newkey',
  'rsa:2048',
  '-nodes',
  '-days',
  '2',
  '-subj',
  '/CN=localhost',
  '-addext',
  'subjectAltName=DNS:localhost,IP:127.0.0.1',
  '-keyout',
  '/tmp/m4-perf-key.pem',
  '-out',
  '/tmp/m4-perf-cert.pem',
]);
const cert = localDocker(['cat', '/tmp/m4-perf-cert.pem']),
  key = localDocker(['cat', '/tmp/m4-perf-key.pem']);
let received = 0;
const sink = new SMTPServer({
  key,
  cert,
  authOptional: true,
  logger: false,
  onData(stream, _session, callback) {
    stream.resume();
    stream.on('end', () => {
      received++;
      callback();
    });
  },
});
sink.on('error', () => {});
await new Promise<void>((resolve) => sink.listen(0, '127.0.0.1', resolve));
const port = sink.server.address();
assert.ok(port && typeof port !== 'string');
let workerFailures = 0;
const mail = new Mail(workerDb, {
  keyPath,
  ca: cert,
  onFailure: () => {
    workerFailures++;
  },
});
let timer: ReturnType<typeof setInterval> | undefined;
let tick: Promise<void> | undefined;
function startWorker() {
  timer = setInterval(() => {
    if (!tick)
      tick = mail.tick(false).finally(() => {
        tick = undefined;
      });
  }, 30000);
}
async function stopWorker() {
  if (timer) clearInterval(timer);
  await tick;
  await mail.drain();
  timer = undefined;
}
try {
  startWorker();
  await measure('m4_smtp_off');
  await stopWorker();
  let prefs = await withActor(current, () => mail.profile());
  await withActor(current, () =>
    mail.saveProfile({
      revision: prefs.revision,
      enabled: true,
      events: { stockChanged: true },
      frequency: 'immediate',
      time: '08:00',
      timezone: 'Europe/Berlin',
      weekday: 1,
    }),
  );
  prefs = await withActor(current, () => mail.profile());
  await withActor(current, () =>
    mail.confirmProfile({
      revision: prefs.revision,
      address: prefs.address,
      confirm: true,
    }),
  );
  await withActor(current, () =>
    mail.saveConfig({
      version: '1',
      host: 'localhost',
      port: port.port,
      tls_mode: 'starttls',
      relay: true,
      username: '',
      password: '',
      clearPassword: true,
      sender_name: 'Synthetic performance',
      sender_address: 'sender@example.invalid',
    }),
  );
  assert.equal((await withActor(current, () => mail.verify())).ok, true);
  await withActor(current, () =>
    mail.control({ action: 'enable', version: '2' }),
  );
  // Initialize the persistent first window before measuring; due processing
  // and SMTP then run at the exact production cadence, including real TLS.
  await mail.tick();
  startWorker();
  try {
    await measure('m4_smtp_on');
  } finally {
    await stopWorker();
  }
  assert.ok(received > 0, 'Healthy SMTP must actually overlap measured work');
  await owner.query('UPDATE gf.smtp_config SET port=1');
  await owner.query(
    "INSERT INTO gf.mail_outbox(user_id,job_kind,logical_slot,recipient,preference_revision,config_version,message_id,subject,body) SELECT user_id,'digest','broken-smtp',confirmed_address,revision,2,$2,'Synthetic broken SMTP','Synthetic' FROM gf.mail_preferences WHERE user_id=$1",
    [current.userId, randomUUID()],
  );
  startWorker();
  await measure('m4_smtp_broken');
  await stopWorker();
  await owner.query(
    "INSERT INTO gf.mail_outbox(user_id,job_kind,logical_slot,recipient,preference_revision,config_version,message_id,subject,body) SELECT p.user_id,'digest','full-'||n,p.confirmed_address,p.revision,2,gen_random_uuid()::text,'Synthetic queue','Synthetic' FROM gf.mail_preferences p CROSS JOIN generate_series(1,greatest(0,5000-(SELECT count(*)::int FROM gf.mail_outbox WHERE state IN ('pending','leased','dispatching','retry_wait')))) n WHERE p.user_id=$1",
    [current.userId],
  );
  await owner.query(
    "UPDATE gf.mail_schedule SET next_due=clock_timestamp()-interval '1 second' WHERE user_id=$1",
    [current.userId],
  );
  startWorker();
  await measure('m4_queue_full');
  await stopWorker();
  assert.equal(
    (await db.read('SELECT reason FROM gf.mail_control'))[0].reason,
    'queue_capacity',
  );
  assert.equal(
    workerFailures,
    0,
    'No hidden worker/database failures during measurement',
  );
  const budgets = Object.fromEntries(
    ['purchase', 'consume'].map((kind) => {
      const base = results.v060_actual_tag[kind as 'purchase' | 'consume'].p95;
      return [kind, Math.max(base * 0.1, 20)];
    }),
  );
  const comparisons = Object.fromEntries(
    Object.entries(results)
      .filter(([name]) => name.startsWith('m4_'))
      .map(([name, value]) => [
        name,
        Object.fromEntries(
          ['purchase', 'consume'].map((kind) => {
            const k = kind as 'purchase' | 'consume';
            const delta = value[k].p95 - results.v060_actual_tag[k].p95;
            return [
              kind,
              {
                deltaVsV060: delta,
                deltaVsM3: value[k].p95 - results.m3_actual_129b39f[k].p95,
                budget: budgets[kind],
                pass: delta <= budgets[kind],
              },
            ];
          }),
        ),
      ]),
  );
  const report = {
    version: 1,
    baselineCommits: {
      v060: process.env.GF_PERF_V060_COMMIT,
      m3: process.env.GF_PERF_M3_COMMIT,
    },
    storage: process.env.GF_TEST_STORAGE,
    method:
      'Actual archived v0.6.0 and accepted M3 engines, same durable PG18 cluster, same per-product batch topology, explicit schema upgrades; 100 samples after 20 warmups per operation/phase, 250ms intent pacing outside measurements; worker separate pool max=1 at actual production cadence 30000ms',
    received,
    results,
    comparisons,
  };
  await mkdir('test-results', { recursive: true });
  await writeFile(
    'test-results/v100-m4-performance.json',
    JSON.stringify(report, null, 2) + '\n',
  );
  for (const comparison of Object.values(comparisons))
    for (const result of Object.values(comparison))
      assert.ok(result.pass, JSON.stringify(report));
  console.log(
    'PASS: cumulative paired p95 max(10%,20ms), actual v0.6.0 and M3, SMTP off/on/broken/full queue',
  );
} finally {
  await stopWorker();
  mail.stop();
  await new Promise<void>((resolve) => sink.close(() => resolve()));
  await workerDb.close();
  await db.close();
  await owner.end();
  await rm(temp, { recursive: true, force: true });
}
