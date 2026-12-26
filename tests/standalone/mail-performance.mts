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
import {
  InventoryEngine,
  type Timing,
} from '../../src/lib/server/inventory/engine.ts';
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
// Test-only observation needs visibility of the runtime role's wait fields.
// Never broaden the production migration/runtime grants for monitoring.
const monitorClient = new pg.Client({
  connectionString: process.env.GF_TEST_ADMIN_URL!,
  application_name: 'grocyflow-performance-monitor',
});
await monitorClient.connect();
assert.equal(
  (
    await monitorClient.query(
      "SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','MEMBER') AS allowed FROM pg_roles WHERE rolname=current_user",
    )
  ).rows[0].allowed,
  true,
);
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
let timingSamples: Record<string, number[]> | undefined;
const observe = (timing: Timing) => {
  if (!timingSamples) return;
  (timingSamples[timing.phase] ??= []).push(timing.durationMs);
  if (timing.sqlRoundTrips !== undefined)
    (timingSamples.sqlRoundTrips ??= []).push(timing.sqlRoundTrips);
};
let stock = new oldEngine.InventoryEngine(db, { observe });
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
  measurementsMs: number[];
  databaseTimings: Record<
    string,
    { samples: number; p95: number; max: number }
  >;
};
async function benchmark(work: () => Promise<unknown>): Promise<Stats> {
  const times: number[] = [];
  const timings: Record<string, number[]> = {};
  for (let i = 0; i < 120; i++) {
    timingSamples = i >= 20 ? timings : undefined;
    const start = performance.now();
    await work();
    if (i >= 20) times.push(performance.now() - start);
    timingSamples = undefined;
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
    measurementsMs: times,
    databaseTimings: Object.fromEntries(
      Object.entries(timings).map(([name, values]) => {
        values.sort((a, b) => a - b);
        return [
          name,
          {
            samples: values.length,
            p95: values[Math.ceil(values.length * 0.95) - 1],
            max: values.at(-1)!,
          },
        ];
      }),
    ),
  };
}
const results: Record<string, { purchase: Stats; consume: Stats }> = {};
const resources: Record<string, unknown> = {};
const observedWorker: { current?: Database } = {};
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
  const cpuStart = process.cpuUsage();
  const usage = {
    samples: 0,
    maxRssBytes: 0,
    maxMainConnections: 0,
    maxWorkerConnections: 0,
    maxPoolWaiters: 0,
    maxDatabaseLockWaiters: 0,
    maxIdleInTransaction: 0,
  };
  let probe: Promise<void> | undefined;
  const sample = async () => {
    const row = (
      await monitorClient.query(
        "SELECT count(*) FILTER(WHERE wait_event_type='Lock')::int AS locks,count(*) FILTER(WHERE state='idle in transaction')::int AS idle FROM pg_stat_activity WHERE application_name='grocyflow-standalone'",
      )
    ).rows[0];
    usage.samples++;
    usage.maxRssBytes = Math.max(usage.maxRssBytes, process.memoryUsage().rss);
    usage.maxMainConnections = Math.max(
      usage.maxMainConnections,
      db.pool.totalCount,
    );
    usage.maxWorkerConnections = Math.max(
      usage.maxWorkerConnections,
      observedWorker.current?.pool.totalCount ?? 0,
    );
    usage.maxPoolWaiters = Math.max(
      usage.maxPoolWaiters,
      db.pool.waitingCount + (observedWorker.current?.pool.waitingCount ?? 0),
    );
    usage.maxDatabaseLockWaiters = Math.max(
      usage.maxDatabaseLockWaiters,
      row.locks,
    );
    usage.maxIdleInTransaction = Math.max(usage.maxIdleInTransaction, row.idle);
  };
  await sample();
  const monitor = setInterval(() => {
    if (!probe)
      probe = sample().finally(() => {
        probe = undefined;
      });
  }, 1000);
  try {
    results[name] = {
      purchase: await benchmark(purchase),
      consume: await benchmark(consume),
    };
  } finally {
    clearInterval(monitor);
    await probe;
  }
  resources[name] = { ...usage, cpuMicroseconds: process.cpuUsage(cpuStart) };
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
stock = new m3Engine.InventoryEngine(db, { observe });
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
stock = new InventoryEngine(db, { observe });
const current = (await new Identity(db).session(login.token))!;
actor = (fn) => withActor(current, fn);
const acceptedEngine = await archived('accepted', 'server/inventory/engine.ts');
const acceptedContext = await archived('accepted', 'server/auth-context.ts');
async function paired(mode: string) {
  const candidate = stock,
    candidateActor = actor;
  stock = new acceptedEngine.InventoryEngine(db, { observe });
  actor = (fn) => acceptedContext.withActor(current, fn);
  await measure('accepted_' + mode);
  stock = candidate;
  actor = candidateActor;
  await measure('m4_' + mode);
}
const workerDb = new Database(runtimeUrl, 1, { schemaVersion: 9 });
observedWorker.current = workerDb;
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
async function setDelivery(frequency: 'daily' | 'immediate') {
  let prefs = await withActor(current, () => mail.profile());
  await withActor(current, () =>
    mail.saveProfile({
      revision: prefs.revision,
      enabled: true,
      events: { stockChanged: true },
      frequency,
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
}
try {
  startWorker();
  await paired('smtp_off');
  await stopWorker();
  await setDelivery('immediate');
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
    await paired('smtp_on');
  } finally {
    await stopWorker();
  }
  assert.ok(received > 0, 'Healthy SMTP must actually overlap measured work');

  // A single synthetic calendar boundary. Keep the 30s production worker cadence.
  const priorReceived = received;
  {
    await setDelivery('daily');

    await mail.tick();
    await owner.query(
      "UPDATE gf.mail_schedule SET next_due=clock_timestamp()-interval '1 second' WHERE user_id=$1",
      [current.userId],
    );
    startWorker();
    try {
      await paired('daily_digest');
    } finally {
      await stopWorker();
    }
  }
  const dailyReceived = received - priorReceived;
  assert.equal(dailyReceived, 1, 'One local daily digest');
  {
    await setDelivery('immediate');

    await mail.tick();
  }
  await owner.query('UPDATE gf.smtp_config SET port=1');
  await owner.query(
    "INSERT INTO gf.mail_outbox(user_id,job_kind,logical_slot,recipient,preference_revision,config_version,message_id,subject,body) SELECT user_id,'digest','broken-smtp',confirmed_address,revision,2,$2,'Synthetic broken SMTP','Synthetic' FROM gf.mail_preferences WHERE user_id=$1",
    [current.userId, randomUUID()],
  );
  startWorker();
  await paired('smtp_broken');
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
  await paired('queue_full');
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
                deltaVsAcceptedM4:
                  value[k].p95 -
                  results[name.replace('m4_', 'accepted_')][k].p95,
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
      accepted: process.env.GF_PERF_ACCEPTED_COMMIT,
    },
    storage: process.env.GF_TEST_STORAGE,
    method:
      'Actual archived v0.6.0 and accepted M3 engines, same durable PG18 cluster, same per-product batch topology, explicit schema upgrades; 100 samples after 20 warmups per operation/phase, 250ms intent pacing outside measurements; worker separate pool max=1 at actual production cadence 30000ms',
    received,
    dailyReceived,
    results,
    resources,
    resourceMethod:
      'One read-only pg_stat_activity probe per second in every phase; sampled pool sizes/waiters, lock waiters, idle transactions, process RSS and phase CPU. Sampling is observational, not an exhaustive lock trace.',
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
  await monitorClient.end();
  await rm(temp, { recursive: true, force: true });
}
