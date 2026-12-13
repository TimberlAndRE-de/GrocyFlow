import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import { seal, STATE_FIELD } from '../../src/lib/server/journal.ts';
if (process.env.GROCY_TEST_DISPOSABLE !== '1')
  throw Error('Explicit disposable fixture required');
const base = process.env.GROCY_TEST_URL || 'http://127.0.0.1:4184';
if (
  ![
    'http://127.0.0.1:4184',
    'http://127.0.0.1:4187',
    'http://127.0.0.1:4193',
  ].includes(base)
)
  throw Error('Only disposable loopback backend is allowed');
const label = process.env.BENCH_LABEL || 'candidate';
if (!/^[a-z0-9-]+$/.test(label)) throw Error('Invalid result label');
const fastN = Number(process.env.BENCH_FAST_SAMPLES || 10),
  slowN = Number(process.env.BENCH_SLOW_SAMPLES || 5);
if (
  !Number.isSafeInteger(fastN) ||
  !Number.isSafeInteger(slowN) ||
  fastN < 1 ||
  slowN < 1 ||
  fastN > 10 ||
  slowN > 5
)
  throw Error('Bounded samples required');
const key = 'benchmark-fixture-metadata-secret-at-least-32';
mkdirSync('.cache/rc3-results', { recursive: true });
const appPort = String(Number(new URL(base).port) + 1),
  proxyPort = Number(appPort) + 1;
async function backend<T = unknown>(
  p: string,
  m = 'GET',
  b?: unknown,
): Promise<T> {
  const r = await fetch(base + '/api/' + p, {
    method: m,
    headers: {
      'GROCY-API-KEY': 'fixture-only-v03-key',
      'Content-Type': 'application/json',
    },
    body: b === undefined ? undefined : JSON.stringify(b),
  });
  if (!r.ok) throw Error('fixture ' + r.status + ' ' + p);
  return r.status === 204 ? (undefined as T) : r.json();
}
async function create(p: string, b: unknown) {
  return String(
    (await backend<{ created_object_id: string }>('objects/' + p, 'POST', b))
      .created_object_id,
  );
}
assert.equal(
  (await backend<{ grocy_version: { Version: string } }>('system/info'))
    .grocy_version.Version,
  '4.7.1',
);
const existing = await backend<{ id: string; name: string }[]>(
  'objects/quantity_units',
);
async function unit(name: string) {
  return String(
    existing.find((u) => u.name === name)?.id ||
      (await create('quantity_units', { name, name_plural: name })),
  );
}
const piece = await unit('Stück'),
  pack = await unit('Packung'),
  loc = String((await backend<{ id: string }[]>('objects/locations'))[0].id),
  stamp = randomUUID();
const list = await create('shopping_lists', {
  name: 'RC3 benchmark ' + label + ' ' + stamp,
});
async function product(
  name: string,
  parent: string | null = null,
  virtual = false,
) {
  return create('products', {
    name: name + ' ' + stamp,
    location_id: loc,
    qu_id_stock: piece,
    qu_id_purchase: piece,
    qu_id_consume: piece,
    qu_id_price: piece,
    parent_product_id: parent,
    no_own_stock: virtual ? 1 : 0,
    cumulate_min_stock_amount_of_sub_products: virtual ? 1 : 0,
  });
}
const types: string[] = [],
  products: { id: string; code: string }[] = [];
for (let i = 0; i < 20; i++)
  types.push(await product('Benchmark type ' + i, null, true));
for (let i = 0; i < 100; i++) {
  const id = await product(
    'Benchmark product ' + i,
    i < 80 ? types[Math.floor(i / 4)] : null,
  );
  const code = 'BENCH_' + stamp + '_' + i;
  await create('product_barcodes', {
    product_id: id,
    barcode: code,
    qu_id: piece,
    amount: 1,
  });
  products.push({ id, code });
  await backend('stock/products/' + id + '/add', 'POST', {
    amount: 100,
    best_before_date: '2030-12-01',
    location_id: loc,
    stock_label_type: 0,
  });
}
if (
  !(
    await backend<{ entity: string; name: string }[]>('objects/userfields')
  ).some((f) => f.entity === 'shopping_list' && f.name === STATE_FIELD)
)
  await create('userfields', {
    entity: 'shopping_list',
    name: STATE_FIELD,
    caption: 'Legacy benchmark fixture',
    type: 'text-multi-line',
    show_as_column_in_tables: 0,
    input_required: 0,
  });
const rowIds: string[] = [];
for (let i = 0; i < 40; i++) {
  const isFree = i >= 20,
    note = 'GFR3_' + randomUUID();
  const row = await create('shopping_list', {
    shopping_list_id: list,
    product_id: isFree ? null : types[i],
    qu_id: isFree ? null : piece,
    amount: isFree ? 1 : 500,
    done: 0,
    note,
  });
  rowIds.push(row);
  await backend('userfields/shopping_list/' + row, 'PUT', {
    [STATE_FIELD]: seal(
      {
        v: 3,
        kind: isFree ? 'free' : 'demand',
        text: isFree ? 'Benchmark free ' + i : undefined,
        revision: randomUUID(),
        manual: isFree ? 0 : 500,
        unknown: 0,
        expectedAmount: isFree ? 1 : 500,
        expectedDone: 0,
        expectedNote: note,
        scope: { row, list, product: isFree ? '' : types[i] },
      },
      key,
    ),
  });
}
for (let i = 0; i < 10; i++)
  await create('shopping_list', {
    shopping_list_id: list,
    product_id: null,
    amount: 1,
    done: 0,
    note: 'Unrelated native ' + i,
  });
const actualInitial = {
  products: (await backend<unknown[]>('objects/products')).length,
  batches: (await backend<unknown[]>('objects/stock')).length,
  shopping_rows: 50,
};
// All fixture seeding is complete before starting the sole application writer.
let slow = false,
  writeOrdinal = 0;
let nativeCalls: {
  method: string;
  journal: boolean;
  bytes: number;
  elapsed: number;
}[] = [];
const proxy = createServer(async (req, res) => {
  const begin = performance.now();
  try {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const write = req.method !== 'GET';
    if (slow && write) {
      writeOrdinal++;
      await new Promise((r) =>
        setTimeout(r, [1000, 1500, 2000][(writeOrdinal - 1) % 3]),
      );
    }
    const r = await fetch(base + req.url, {
      method: req.method,
      headers: {
        'GROCY-API-KEY': 'fixture-only-v03-key',
        'Content-Type': 'application/json',
      },
      body,
    });
    const bytes = Buffer.from(await r.arrayBuffer());
    nativeCalls.push({
      method: req.method || 'GET',
      journal: body?.toString().includes('GFJ3_') || false,
      bytes: body?.length || 0,
      elapsed: performance.now() - begin,
    });
    res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(bytes);
  } catch {
    res.writeHead(502).end('{}');
  }
});
await new Promise<void>((r) => proxy.listen(proxyPort, '127.0.0.1', r));
const origin = 'http://localhost:' + appPort;
let logs = '';
const app = spawn(process.execPath, [process.env.BENCH_APP_BUILD || 'build'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...process.env,
    PORT: appPort,
    HOST: '127.0.0.1',
    ORIGIN: origin,
    GROCY_URL: 'http://127.0.0.1:' + proxyPort,
    GROCY_API_KEY: 'fixture-only-v03-key',
    GROCYFLOW_PASSWORD: 'benchmark-password',
    GROCYFLOW_SESSION_SECRET: 'benchmark-session-secret-at-least-32',
    GROCYFLOW_METADATA_SECRET: key,
    GROCYFLOW_SHOPPING_LIST_ID: list,
    GROCYFLOW_EXCLUSIVE_WRITER: 'true',
    LOG_LEVEL: 'debug',
  },
});
app.stdout.on('data', (d) => (logs += d));
app.stderr.on('data', (d) => (logs += d));
let cookie = '';
async function request(path: string, method = 'GET', body?: unknown) {
  const r = await fetch(origin + '/api/' + path, {
    method,
    headers: {
      Cookie: cookie,
      Origin: origin,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) throw Error('app ' + r.status + ' ' + d.message);
  return d;
}
async function command(path: string, body: Record<string, unknown>) {
  const op = await request('operation');
  return request(path, 'POST', { ...body, ...op });
}
async function shopping() {
  return request('shopping');
}
async function check(done: boolean) {
  const s = await shopping(),
    row = s.items.find((i: { id: string }) => i.id === rowIds[20]);
  return {
    action: 'check',
    id: row.id,
    revision: row.revision,
    listRevision: s.revision,
    done,
  };
}
const results: Record<string, unknown>[] = [];
async function measure(
  operation: string,
  prepare: () => Promise<() => Promise<unknown>>,
) {
  const run = await prepare();
  nativeCalls = [];
  const begin = performance.now();
  await run();
  const elapsed = performance.now() - begin;
  const calls = nativeCalls;
  results.push({
    label,
    mode: slow ? 'slow-1-2s' : 'native',
    operation,
    elapsed_ms: elapsed,
    reads: calls.filter((c) => c.method === 'GET').length,
    writes: calls.filter((c) => c.method !== 'GET').length,
    journal_writes: calls.filter((c) => c.journal).length,
    journal_bytes: calls
      .filter((c) => c.journal)
      .reduce((n, c) => n + c.bytes, 0),
  });
}
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(origin + '/login')).ok) break;
    } catch {
      /* Waiting for local application startup. */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const login = await fetch(origin + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Origin: origin,
      Accept: 'text/html',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'password=benchmark-password',
  });
  assert.equal(login.status, 303);
  cookie = login.headers.get('set-cookie')!.split(';')[0];
  await command('shopping', await check(false)); // exclude the one-time RC2 carrier migration
  for (const mode of ['native', 'slow-1-2s']) {
    slow = mode !== 'native';
    const n = slow ? slowN : fastN;
    for (let i = 0; i < n; i++) {
      await measure('check', async () => {
        const p = await check(true);
        return () => command('shopping', p);
      });
      await measure('uncheck', async () => {
        const p = await check(false);
        return () => command('shopping', p);
      });
      await measure(
        'manual-entry-create',
        async () => () =>
          command('shopping', {
            action: 'free',
            text: 'Benchmark new free ' + randomUUID(),
          }),
      );
      await measure(
        'known-purchase',
        async () => () =>
          command('add', {
            barcode: products[0].code,
            productId: products[0].id,
            stockUnit: piece,
            packageAmount: 1,
            parentId: types[0],
            expiry: '',
            location: loc,
          }),
      );
      const unassigned = products[80 + (slow ? fastN : 0) + i];
      await measure(
        'purchase-new-parent',
        async () => () =>
          command('add', {
            barcode: unassigned.code,
            productId: unassigned.id,
            stockUnit: piece,
            packageAmount: 1,
            parentId: '__new',
            previous: '',
            name: 'Benchmark new type ' + randomUUID(),
            unit: pack,
            minimum: 0,
            expiry: '',
            location: loc,
          }),
      );
      await measure('unknown-purchase', async () => {
        const code = 'UNKNOWN_' + randomUUID();
        return async () => {
          const c = await command('create', {
            barcode: code,
            name: 'Benchmark unknown ' + randomUUID(),
            unit: piece,
            packageAmount: 1,
            location: loc,
          });
          const lookup = await request(
            'lookup?barcode=' + encodeURIComponent(code),
          );
          await command('add', {
            barcode: code,
            productId: c.productId,
            stockUnit: piece,
            packageAmount: lookup.stockAmount,
            parentId: '',
            expiry: '',
            location: loc,
          });
        };
      });
      await measure(
        'barcode-consume',
        async () => () => command('consume', { barcode: products[1].code }),
      );
      await measure('exact-batch-consume', async () => {
        const inv = await request('stock');
        const row = inv.batches.find(
          (b: { product_id: string }) =>
            String(b.product_id) === products[2].id,
        );
        assert.ok(row, 'batch fixture');
        const preview = await request('batch?id=' + row.id);
        return () =>
          command('batch-consume', {
            entryId: row.id,
            revision: preview.revision,
            stockUnit: piece,
            amount: 1,
          });
      });
      writeFileSync(
        '.cache/rc3-results/rc3-benchmark-' + label + '.json',
        JSON.stringify(
          {
            grocy: '4.7.1',
            actual_initial: actualInitial,
            fixture: {
              products: 120,
              batches: 100,
              managed_shopping_rows: 40,
              native_rows: 10,
            },
            fast_samples: fastN,
            slow_samples: slowN,
            results,
          },
          null,
          2,
        ),
      );
      console.log(
        JSON.stringify({ progress: label, mode, sample: i + 1, samples: n }),
      );
    }
  }
  const summaries = [];
  for (const mode of ['native', 'slow-1-2s'])
    for (const operation of [
      ...new Set(results.map((r) => String(r.operation))),
    ]) {
      const rows = results.filter(
        (r) => r.mode === mode && r.operation === operation,
      );
      const durations = rows
        .map((r) => Number(r.elapsed_ms))
        .sort((a, b) => a - b);
      summaries.push({
        mode,
        operation,
        n: rows.length,
        p50_ms: durations[Math.ceil(durations.length * 0.5) - 1],
        p95_ms: durations[Math.ceil(durations.length * 0.95) - 1],
        reads: rows[0].reads,
        writes: rows[0].writes,
        journal_writes: rows[0].journal_writes,
        journal_bytes_p50: rows
          .map((r) => Number(r.journal_bytes))
          .sort((a, b) => a - b)[Math.ceil(rows.length * 0.5) - 1],
      });
    }
  writeFileSync(
    '.cache/rc3-results/rc3-benchmark-' + label + '-summary.json',
    JSON.stringify(
      {
        grocy: '4.7.1',
        label,
        actual_initial: actualInitial,
        method:
          'Same-host Node runtime; exact extracted RC2 published build versus candidate build. Native writes delayed deterministically 1000/1500/2000ms before forwarding; native reads unmodified. Empirical nearest-rank percentiles, limited sample count. Mutation measurements exclude user think-time and pre-submit previews; unknown includes create+lookup+purchase; no OFF/image network.',
        summaries,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ label, result: 'passed', summaries }));
} finally {
  if (app.exitCode === null && app.signalCode === null) {
    app.kill();
    await new Promise((r) => app.once('exit', r));
  }
  await new Promise<void>((resolve, reject) =>
    proxy.close((error) => (error ? reject(error) : resolve())),
  );
}
