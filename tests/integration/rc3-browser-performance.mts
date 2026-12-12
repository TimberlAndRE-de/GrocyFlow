import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
if (process.env.GROCY_TEST_DISPOSABLE !== '1')
  throw Error('Explicit disposable fixture required');
const base = process.env.GROCY_TEST_URL || '';
if (!['http://127.0.0.1:4187', 'http://127.0.0.1:4193'].includes(base))
  throw Error('Dedicated benchmark fixtures only');
const label = process.env.BENCH_LABEL || '';
if (!/^[a-z0-9-]+$/.test(label)) throw Error('Required result label');
const appPort = String(Number(new URL(base).port) + 1),
  proxyPort = Number(appPort) + 1,
  origin = 'http://localhost:' + appPort;
const headers = { 'GROCY-API-KEY': 'fixture-only-v03-key' };
const info = await (await fetch(base + '/api/system/info', { headers })).json();
assert.equal(info.grocy_version.Version, '4.7.1');
const lists = await (
  await fetch(base + '/api/objects/shopping_lists', { headers })
).json();
const list = lists.find((l: { name: string }) =>
  l.name.startsWith('RC3 benchmark ' + label + ' '),
);
assert.ok(list, 'completed API benchmark required');
let slow = false,
  ordinal = 0;
let calls: { method: string; journal: boolean }[] = [];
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
    });
    res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(bytes);
  } catch {
    res.writeHead(502).end('{}');
  }
});
await new Promise<void>((r) => proxy.listen(proxyPort, '127.0.0.1', r));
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
    GROCYFLOW_METADATA_SECRET: 'benchmark-fixture-metadata-secret-at-least-32',
    GROCYFLOW_SHOPPING_LIST_ID: String(list.id),
    GROCYFLOW_EXCLUSIVE_WRITER: 'true',
    LOG_LEVEL: 'error',
  },
});
app.stdout.on('data', (d) => (logs += d));
app.stderr.on('data', (d) => (logs += d));
const browser = await chromium.launch();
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
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  await page.goto(origin + '/login');
  await page.getByLabel('Passwort', { exact: true }).fill('benchmark-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await page.getByRole('tab', { name: 'Einkaufsliste', exact: true }).click();
  const name = 'Benchmark free 20',
    article = page
      .locator('article')
      .filter({ has: page.getByRole('heading', { name, exact: true }) });
  for (const mode of ['native', 'slow-1-2s']) {
    slow = mode !== 'native';
    for (let i = 0; i < 5; i++) {
      const wanted = !(await article.getByRole('checkbox').isChecked());
      await page.evaluate(
        ({ name, wanted }) => {
          const state = window as unknown as { rc3PaintMs: number | null };
          state.rc3PaintMs = null;
          document.addEventListener(
            'change',
            () => {
              const t = performance.now();
              function observed() {
                const heading = [...document.querySelectorAll('h3')].find(
                  (h) => h.textContent === name,
                );
                const input = heading
                  ?.closest('article')
                  ?.querySelector('input');
                const group = heading
                  ?.closest('section')
                  ?.getAttribute('aria-label');
                if (
                  input?.checked === wanted &&
                  group === (wanted ? 'Im Einkaufswagen' : 'Noch einkaufen')
                )
                  state.rc3PaintMs = performance.now() - t;
                else requestAnimationFrame(observed);
              }
              requestAnimationFrame(observed);
            },
            { once: true, capture: true },
          );
        },
        { name, wanted },
      );
      calls = [];
      const begin = performance.now();
      await article.getByRole('checkbox').setChecked(wanted);
      await page.waitForFunction(
        () =>
          (window as unknown as { rc3PaintMs: number | null }).rc3PaintMs !==
          null,
        {},
        { timeout: 120000 },
      );
      await page
        .getByRole('button', { name: 'Hinzufügen', exact: true })
        .waitFor();
      await page.waitForFunction(
        () => {
          const add = [...document.querySelectorAll('button')].find(
            (b) => b.textContent?.trim() === 'Hinzufügen',
          );
          return add && !add.disabled;
        },
        {},
        { timeout: 120000 },
      );
      const elapsed = performance.now() - begin;
      const visible = await page.evaluate(
        () => (window as unknown as { rc3PaintMs: number }).rc3PaintMs,
      );
      results.push({
        label,
        mode,
        wanted,
        visible_ms: visible,
        persisted_and_reconciled_ms: elapsed,
        reads: calls.filter((c) => c.method === 'GET').length,
        writes: calls.filter((c) => c.method !== 'GET').length,
        journal_writes: calls.filter((c) => c.journal).length,
      });
      console.log(
        JSON.stringify({
          progress: 'browser-' + label,
          mode,
          sample: i + 1,
          visible_ms: visible,
          persisted_ms: elapsed,
        }),
      );
    }
  }
  const summaries = [];
  for (const mode of ['native', 'slow-1-2s']) {
    const rows = results.filter((r) => r.mode === mode),
      visible = rows.map((r) => Number(r.visible_ms)).sort((a, b) => a - b),
      persisted = rows
        .map((r) => Number(r.persisted_and_reconciled_ms))
        .sort((a, b) => a - b);
    summaries.push({
      mode,
      n: rows.length,
      visible_p50_ms: visible[2],
      visible_p95_ms: visible[4],
      persisted_p50_ms: persisted[2],
      persisted_p95_ms: persisted[4],
      reads: rows[0].reads,
      writes: rows[0].writes,
      journal_writes: rows[0].journal_writes,
    });
  }
  mkdirSync('.cache/rc3-results', { recursive: true });
  writeFileSync(
    '.cache/rc3-results/rc3-browser-' + label + '.json',
    JSON.stringify(
      {
        grocy: '4.7.1',
        label,
        method:
          'Real mobile-width Chromium UI against the completed realistic native-API fixture; five alternating check/uncheck samples per mode. Visible response means checkbox AND correct shopping group painted, not merely browser native input toggling. Persisted/reconciled includes frontend refresh, excludes login/initial load. Same deterministic1/1.5/2-second write injection.',
        results,
        summaries,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ label, result: 'passed', summaries }));
} finally {
  await browser.close();
  if (app.exitCode === null && app.signalCode === null) {
    app.kill();
    await new Promise((r) => app.once('exit', r));
  }
  await new Promise<void>((resolve, reject) =>
    proxy.close((error) => (error ? reject(error) : resolve())),
  );
}
