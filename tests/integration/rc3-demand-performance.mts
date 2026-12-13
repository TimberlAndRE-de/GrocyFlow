import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
if (process.env.GROCY_TEST_DISPOSABLE !== '1')
  throw Error('Explicit disposable fixture required');
const base = process.env.GROCY_TEST_URL || '';
if (!['http://127.0.0.1:4187', 'http://127.0.0.1:4193'].includes(base))
  throw Error('Dedicated benchmark fixtures only');
const label = process.env.BENCH_LABEL || '';
if (!/^[a-z0-9-]+$/.test(label)) throw Error('Required result label');
const appPort = String(Number(new URL(base).port) + 1),
  proxyPort = Number(appPort) + 1,
  origin = 'http://localhost:' + appPort,
  headers = { 'GROCY-API-KEY': 'fixture-only-v03-key' };
const info = await (await fetch(base + '/api/system/info', { headers })).json();
assert.equal(info.grocy_version.Version, '4.7.1');
const lists = await (
    await fetch(base + '/api/objects/shopping_lists', { headers })
  ).json(),
  list = lists.find((l: { name: string }) =>
    l.name.startsWith('RC3 benchmark ' + label + ' '),
  );
assert.ok(list, 'completed main benchmark required');
let slow = false,
  ordinal = 0;
let calls: { method: string; journal: boolean; bytes: number }[] = [];
const proxy = createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    if (slow && req.method !== 'GET') {
      ordinal++;
      await new Promise((r) =>
        setTimeout(r, [1000, 1500, 2000][(ordinal - 1) % 3]),
      );
    }
    const r = await fetch(base + req.url, {
      method: req.method,
      headers: { ...headers, 'Content-Type': 'application/json' },
      body,
    });
    const bytes = Buffer.from(await r.arrayBuffer());
    calls.push({
      method: req.method || 'GET',
      journal: body?.toString().includes('GFJ3_') || false,
      bytes: body?.length || 0,
    });
    res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(bytes);
  } catch {
    res.writeHead(502).end('{}');
  }
});
await new Promise<void>((r) => proxy.listen(proxyPort, '127.0.0.1', r));
const app = spawn(process.execPath, [process.env.BENCH_APP_BUILD || 'build'], {
  stdio: 'ignore',
  env: {
    ...process.env,
    PORT: appPort,
    HOST: '127.0.0.1',
    ORIGIN: origin,
    GROCY_URL: 'http://127.0.0.1:' + proxyPort,
    GROCY_API_KEY: 'fixture-only-v03-key',
    GROCYFLOW_PASSWORD: 'benchmark-password',
    GROCYFLOW_SESSION_SECRET: 'benchmark-session-secret-at-least-32',
    GROCYFLOW_METADATA_SECRET: 'benchmark-fixture-metadata-secret-at-least-32',
    GROCYFLOW_SHOPPING_LIST_ID: String(list.id),
    GROCYFLOW_EXCLUSIVE_WRITER: 'true',
    LOG_LEVEL: 'error',
  },
});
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
const results: Record<string, unknown>[] = [];
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(origin + '/login')).ok) break;
    } catch {
      /* Starting. */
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
  const shop = await request('shopping'),
    targets = shop.types.filter(
      (t: { id: string; name: string }) =>
        t.name.startsWith('Benchmark new type ') &&
        !shop.items.some(
          (i: { productId: string }) => i.productId === String(t.id),
        ),
    );
  assert.equal(targets.length, 15);
  for (const mode of ['native', 'slow-1-2s']) {
    slow = mode !== 'native';
    const n = slow ? 5 : 10;
    for (let i = 0; i < n; i++) {
      const op = await request('operation'),
        parentId = String(targets[(slow ? 10 : 0) + i].id);
      calls = [];
      const begin = performance.now();
      await request('shopping', 'POST', {
        ...op,
        action: 'manual',
        parentId,
        amount: 1,
      });
      const elapsed = performance.now() - begin;
      const observed = calls.slice();
      const after = await request('shopping');
      const item = after.items.find(
        (i: { productId: string }) => i.productId === parentId,
      );
      assert.equal(item.manual, 1);
      results.push({
        label,
        mode,
        operation: 'manual-product-demand-create',
        elapsed_ms: elapsed,
        reads: observed.filter((c) => c.method === 'GET').length,
        writes: observed.filter((c) => c.method !== 'GET').length,
        journal_writes: observed.filter((c) => c.journal).length,
        journal_bytes: observed
          .filter((c) => c.journal)
          .reduce((n, c) => n + c.bytes, 0),
      });
    }
  }
  const summaries = [];
  for (const mode of ['native', 'slow-1-2s']) {
    const rows = results.filter((r) => r.mode === mode),
      ms = rows.map((r) => Number(r.elapsed_ms)).sort((a, b) => a - b);
    summaries.push({
      mode,
      operation: 'manual-product-demand-create',
      n: rows.length,
      p50_ms: ms[Math.ceil(ms.length * 0.5) - 1],
      p95_ms: ms[Math.ceil(ms.length * 0.95) - 1],
      reads: rows[0].reads,
      writes: rows[0].writes,
      journal_writes: rows[0].journal_writes,
    });
  }
  mkdirSync('.cache/rc3-results', { recursive: true });
  writeFileSync(
    '.cache/rc3-results/rc3-demand-' + label + '.json',
    JSON.stringify(
      {
        grocy: '4.7.1',
        label,
        method:
          'Supplemental first quantified demand-row creation, using the15 types created by the completed main benchmark; same native backend,10 native/5 slow samples. Does not conflate free-text row creation with product demand. Post-submit verification reads excluded from operation timing/counts.',
        results,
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
