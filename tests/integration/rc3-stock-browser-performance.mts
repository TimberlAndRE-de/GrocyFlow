import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
async function native(path: string) {
  const r = await fetch(base + '/api/' + path, { headers });
  assert.ok(r.ok);
  return r.json();
}
async function command(
  page: import('@playwright/test').Page,
  path: string,
  body: Record<string, unknown>,
) {
  const op = await (await page.request.get(origin + '/api/operation')).json();
  const r = await page.request.post(origin + '/api/' + path, {
    headers: { Origin: origin },
    data: { ...op, ...body },
  });
  assert.ok(r.ok(), await r.text());
  return r.json();
}
const master = await native('objects/products'),
  barcodes = await native('objects/product_barcodes'),
  units = await native('objects/quantity_units');
const piece = String(
    units.find((u: { name: string }) => u.name === 'Stück').id,
  ),
  pack = String(units.find((u: { name: string }) => u.name === 'Packung').id);
function known(index: number) {
  const p = master.find((p: { name: string }) =>
    p.name.startsWith('Benchmark product ' + index + ' '),
  );
  assert.ok(p);
  const b = barcodes.find(
    (b: { product_id: string }) => String(b.product_id) === String(p.id),
  );
  assert.ok(b);
  return { p, code: b.barcode };
}
const purchaseProduct = known(0),
  consumeProduct = known(1),
  batchProduct = known(2);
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
  page.setDefaultTimeout(120000);
  await page.goto(origin + '/login');
  await page.getByLabel('Passwort', { exact: true }).fill('benchmark-password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  async function idle() {
    await page.waitForFunction(
      () =>
        document.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
  }
  async function screen(tab: 'Bestand' | 'Einkaufsliste') {
    await idle();
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await page.getByRole('searchbox', { name: 'Produkte suchen' }).fill('');
  }
  async function scan(code: string, mode = 'Einlagern') {
    await screen('Bestand');
    await page.getByRole('button', { name: mode, exact: true }).click();
    await page.getByLabel('Barcode manuell eingeben').fill(code);
  }
  async function knownDialog(code: string) {
    await scan(code);
    await page
      .getByRole('button', { name: 'Barcode verwenden', exact: true })
      .click();
    const d = page.getByRole('dialog', {
      name: 'Einlagerung bestätigen',
      exact: true,
    });
    await d.waitFor();
    await d
      .getByRole('button', { name: 'Einlagerung buchen', exact: true })
      .waitFor();
    return d;
  }
  async function completed(text: string) {
    await page.waitForFunction(
      (text) =>
        document.querySelector('main')?.getAttribute('aria-busy') === 'false' &&
        [...document.querySelectorAll('main [role="status"]')].some((p) =>
          p.textContent?.includes(text),
        ),
      text,
      { timeout: 120000 },
    );
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  }
  async function measure(
    operation: string,
    prepare: () => Promise<{
      run: () => Promise<void>;
      finish: () => Promise<void>;
    }>,
  ) {
    console.log(
      JSON.stringify({
        progress: 'prepare-' + label,
        mode: slow ? 'slow-1-2s' : 'native',
        operation,
      }),
    );
    const task = await prepare();
    await page.evaluate(() => {
      const state = window as unknown as { rc3Feedback: number | null };
      state.rc3Feedback = null;
      document.addEventListener(
        'click',
        () => {
          const t = performance.now();
          function paint() {
            if (
              document.querySelector('main')?.getAttribute('aria-busy') ===
              'true'
            )
              state.rc3Feedback = performance.now() - t;
            else requestAnimationFrame(paint);
          }
          requestAnimationFrame(paint);
        },
        { once: true, capture: true },
      );
    });
    calls = [];
    const begin = performance.now();
    await task.run();
    await task.finish();
    const elapsed = performance.now() - begin;
    const observed = calls.slice();
    const feedback = await page.evaluate(
      () => (window as unknown as { rc3Feedback: number | null }).rc3Feedback,
    );
    assert.notEqual(
      feedback,
      null,
      'busy feedback must paint before completion',
    );
    results.push({
      label,
      mode: slow ? 'slow-1-2s' : 'native',
      operation,
      feedback_ms: feedback,
      completed_ms: elapsed,
      reads: observed.filter((c) => c.method === 'GET').length,
      writes: observed.filter((c) => c.method !== 'GET').length,
      journal_writes: observed.filter((c) => c.journal).length,
    });
  }
  try {
    for (const mode of ['native', 'slow-1-2s']) {
      slow = mode !== 'native';
      for (let i = 0; i < 3; i++) {
        await measure('manual-entry-create', async () => {
          await screen('Einkaufsliste');
          await page
            .getByRole('button', { name: 'Hinzufügen', exact: true })
            .click();
          const d = page.getByRole('dialog', {
            name: 'Zur Einkaufsliste',
            exact: true,
          });
          await d
            .getByRole('combobox', { name: 'Eintrag', exact: true })
            .selectOption('free');
          const text = 'UI free ' + randomUUID();
          await d.getByLabel('Was fehlt?').fill(text);
          return {
            run: () =>
              d
                .getByRole('button', { name: 'Hinzufügen', exact: true })
                .click(),
            finish: async () => {
              await completed('Einkaufsliste aktualisiert');
              await page
                .getByRole('heading', { name: text, exact: true })
                .waitFor();
            },
          };
        });
        await measure('manual-product-demand-create', async () => {
          await screen('Bestand');
          const name = 'UI manual type ' + randomUUID();
          const type = await command(page, 'types', {
            action: 'create',
            name,
            unit: piece,
            minimum: 0,
          });
          await page.reload();
          await screen('Einkaufsliste');
          await page
            .getByRole('button', { name: 'Hinzufügen', exact: true })
            .click();
          const d = page.getByRole('dialog', {
            name: 'Zur Einkaufsliste',
            exact: true,
          });
          await d
            .getByRole('combobox', { name: 'Eintrag', exact: true })
            .selectOption('type');
          await d
            .getByRole('combobox', { name: 'Produkttyp', exact: true })
            .selectOption(String(type.id));
          await d.getByLabel('Zusätzliche Menge').fill('1');
          return {
            run: () =>
              d
                .getByRole('button', { name: 'Hinzufügen', exact: true })
                .click(),
            finish: async () => {
              await completed('Einkaufsliste aktualisiert');
              await page.getByRole('heading', { name, exact: true }).waitFor();
            },
          };
        });
        await measure('known-purchase', async () => {
          const d = await knownDialog(purchaseProduct.code);
          return {
            run: () =>
              d
                .getByRole('button', {
                  name: 'Einlagerung buchen',
                  exact: true,
                })
                .click(),
            finish: () => completed('Einlagerung gebucht'),
          };
        });
        await measure('purchase-new-parent', async () => {
          await screen('Bestand');
          const code = 'UI_PARENT_' + randomUUID();
          const created = await command(page, 'create', {
            name: 'UI unassigned ' + randomUUID(),
            barcode: code,
            unit: piece,
            packageAmount: 1,
            location: String(purchaseProduct.p.location_id),
          });
          assert.ok(created.productId);
          await page.reload();
          const d = await knownDialog(code);
          await d
            .getByRole('combobox', { name: 'Produkttyp', exact: true })
            .selectOption('__new');
          await d
            .getByLabel('Typname', { exact: true })
            .fill('UI new parent ' + randomUUID());
          await d
            .getByRole('combobox', { name: 'Einheit', exact: true })
            .selectOption(pack);
          await page.waitForFunction(() => {
            const button = [
              ...document.querySelectorAll('[role="dialog"] button'),
            ].find((b) => b.textContent?.trim() === 'Einlagerung buchen') as
              HTMLButtonElement | undefined;
            return button && !button.disabled;
          });
          return {
            run: () =>
              d
                .getByRole('button', {
                  name: 'Einlagerung buchen',
                  exact: true,
                })
                .click(),
            finish: () => completed('Einlagerung gebucht'),
          };
        });
        if (label.startsWith('rc2-')) {
          const code = 'UI_UNKNOWN_' + randomUUID();
          await scan(code);
          calls = [];
          const begin = performance.now();
          await page
            .getByRole('button', { name: 'Barcode verwenden', exact: true })
            .click();
          await page.waitForFunction(
            () =>
              [...document.querySelectorAll('main [role="alert"]')].some((p) =>
                p.textContent?.includes('null'),
              ),
            {},
            { timeout: 30000 },
          );
          await idle();
          assert.equal(
            await page
              .getByRole('dialog', { name: 'Neues Produkt', exact: true })
              .count(),
            0,
          );
          results.push({
            label,
            mode: slow ? 'slow-1-2s' : 'native',
            operation: 'unknown-purchase',
            outcome: 'blocked-native-null-lookup',
            feedback_ms: null,
            completed_ms: null,
            failed_ms: performance.now() - begin,
            reads: calls.filter((c) => c.method === 'GET').length,
            writes: calls.filter((c) => c.method !== 'GET').length,
            journal_writes: calls.filter((c) => c.journal).length,
          });
        } else {
          await measure('unknown-purchase', async () => {
            const code = 'UI_UNKNOWN_' + randomUUID();
            await scan(code);
            await page
              .getByRole('button', { name: 'Barcode verwenden', exact: true })
              .click();
            const d = page.getByRole('dialog', {
              name: 'Neues Produkt',
              exact: true,
            });
            await d.waitFor();
            await d
              .getByLabel('Produktname', { exact: true })
              .fill('UI unknown ' + randomUUID());
            await d
              .getByRole('combobox', { name: 'Bestandseinheit', exact: true })
              .selectOption(piece);
            await d
              .getByLabel('Inhalt einer Packung', { exact: true })
              .fill('1');
            return {
              run: async () => {
                await d
                  .getByRole('button', { name: 'Produkt anlegen', exact: true })
                  .click();
                const add = page.getByRole('dialog', {
                  name: 'Einlagerung bestätigen',
                  exact: true,
                });
                await add.waitFor();
                await add
                  .getByRole('button', {
                    name: 'Einlagerung buchen',
                    exact: true,
                  })
                  .click();
              },
              finish: () => completed('Einlagerung gebucht'),
            };
          });
        }
        await measure('barcode-consume', async () => {
          await scan(consumeProduct.code, 'Verbrauchen');
          return {
            run: () =>
              page
                .getByRole('button', { name: 'Barcode verwenden', exact: true })
                .click(),
            finish: () => completed('Verbrauch gebucht'),
          };
        });
        await measure('exact-batch-consume', async () => {
          await screen('Bestand');
          await page
            .getByRole('searchbox', { name: 'Produkte suchen' })
            .fill(batchProduct.p.name);
          const rows = await native(
            'objects/stock?query%5B%5D=product_id%3D' + batchProduct.p.id,
          );
          assert.equal(rows.length, 1);
          const action = page.getByRole('button', {
            name: 'Charge ' + rows[0].id + ' verbrauchen',
            exact: true,
          });
          if (!(await action.count()))
            await page
              .getByRole('heading', { name: batchProduct.p.name, exact: true })
              .click();
          await action.click();
          const d = page.getByRole('dialog');
          await d.getByRole('spinbutton').fill('1');
          return {
            run: () =>
              d
                .getByRole('button', { name: 'Verbrauchen', exact: true })
                .click(),
            finish: () => completed('ausgewählte Charge verbraucht'),
          };
        });
        console.log(
          JSON.stringify({
            progress: 'stock-browser-' + label,
            mode,
            sample: i + 1,
            samples: 3,
          }),
        );
      }
    }
  } catch (error) {
    mkdirSync('.cache/rc3-results', { recursive: true });
    await page.screenshot({
      path: '.cache/rc3-results/ui-failure-' + label + '.png',
      fullPage: true,
    });
    writeFileSync(
      '.cache/rc3-results/ui-failure-' + label + '.html',
      await page.content(),
    );
    throw error;
  }
  const summaries = [];
  for (const mode of ['native', 'slow-1-2s'])
    for (const operation of [
      ...new Set(results.map((r) => String(r.operation))),
    ]) {
      const rows = results.filter(
          (r) => r.mode === mode && r.operation === operation,
        ),
        feedback = rows
          .filter((r) => typeof r.feedback_ms === 'number')
          .map((r) => Number(r.feedback_ms))
          .sort((a, b) => a - b),
        completed = rows
          .filter((r) => typeof r.completed_ms === 'number')
          .map((r) => Number(r.completed_ms))
          .sort((a, b) => a - b);
      summaries.push({
        mode,
        operation,
        n: rows.length,
        successful_samples: completed.length,
        feedback_p50_ms: feedback[1] ?? null,
        feedback_p95_ms: feedback[2] ?? null,
        completed_p50_ms: completed[1] ?? null,
        completed_p95_ms: completed[2] ?? null,
        reads: rows[0].reads,
        writes: rows[0].writes,
        journal_writes: rows[0].journal_writes,
      });
    }
  mkdirSync('.cache/rc3-results', { recursive: true });
  writeFileSync(
    '.cache/rc3-results/rc3-stock-browser-' + label + '.json',
    JSON.stringify(
      {
        grocy: '4.7.1',
        label,
        method:
          'Real mobile-width Chromium UI,3 native/3 slow samples per flow, reduced motion. Pending feedback is click→RAF with main aria-busy=true; completion includes modal closure/native views and automation click/wait overhead. Pre-submit scans/previews/typing and isolated setup through GrocyFlow APIs are excluded. Unknown includes create+known lookup+purchase. No OFF/image network. Native API counts include frontend refreshes.',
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
