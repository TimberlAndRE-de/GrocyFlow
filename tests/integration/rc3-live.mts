import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import {
  journal,
  recordRepair,
  seal,
  STATE_FIELD,
  type IO,
  type NativeRow,
} from '../../src/lib/server/journal.ts';
if (process.env.GROCY_TEST_DISPOSABLE !== '1')
  throw Error('Explicit disposable fixture required');
const base = process.env.GROCY_TEST_URL || 'http://127.0.0.1:4184';
if (base !== 'http://127.0.0.1:4184')
  throw Error('Loopback disposable fixture only');
const key = 'rc3-live-metadata-secret-at-least-32-characters';
async function backend<T = unknown>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const r = await fetch(base + '/api/' + path, {
    method,
    headers: {
      'GROCY-API-KEY': 'fixture-only-v03-key',
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw Error('fixture ' + r.status + ' ' + path);
  return r.status === 204 ? (undefined as T) : r.json();
}
async function create(path: string, body: unknown) {
  return String(
    (
      await backend<{ created_object_id: string }>(
        'objects/' + path,
        'POST',
        body,
      )
    ).created_object_id,
  );
}
assert.equal(
  (await backend<{ grocy_version: { Version: string } }>('system/info'))
    .grocy_version.Version,
  '4.7.1',
);
const units = await backend<{ id: string; name: string }[]>(
  'objects/quantity_units',
);
async function unit(name: string) {
  return String(
    units.find((u) => u.name === name)?.id ||
      (await create('quantity_units', { name, name_plural: name })),
  );
}
const gram = await unit('g'),
  pack = await unit('Packung'),
  loc = String((await backend<{ id: string }[]>('objects/locations'))[0].id);
const list = await create('shopping_lists', {
  name: 'RC3 live ' + randomUUID(),
});
const parent = await create('products', {
  name: 'RC3 Sandwich-Brot ' + randomUUID(),
  location_id: loc,
  qu_id_stock: pack,
  qu_id_purchase: pack,
  qu_id_consume: pack,
  qu_id_price: pack,
  no_own_stock: 1,
  cumulate_min_stock_amount_of_sub_products: 1,
});
const products: string[] = [];
async function bread(size: number, code: string) {
  const id = await create('products', {
    name: 'RC3 American Sandwich ' + size + ' ' + randomUUID(),
    location_id: loc,
    qu_id_stock: gram,
    qu_id_purchase: gram,
    qu_id_consume: gram,
    qu_id_price: gram,
  });
  products.push(id);
  await create('product_barcodes', {
    product_id: id,
    barcode: code,
    qu_id: gram,
    amount: size,
  });
  return id;
}
const code750 = '4061458022033',
  code333 = 'RC3_' + randomUUID(),
  code271 = 'RC3_' + randomUUID();
const p750 = await bread(750, code750),
  p333 = await bread(333, code333),
  p271 = await bread(271, code271);
const code997 = 'RC3_' + randomUUID(),
  p997 = await bread(997, code997),
  code991 = 'RC3_' + randomUUID(),
  p991 = await bread(991, code991);
// Seed the actual legacy schema explicitly: RC3 no longer needs it for new rows.
if (
  !(
    await backend<{ entity: string; name: string }[]>('objects/userfields')
  ).some((f) => f.entity === 'shopping_list' && f.name === STATE_FIELD)
)
  await create('userfields', {
    entity: 'shopping_list',
    name: STATE_FIELD,
    caption: 'Legacy fixture',
    type: 'text-multi-line',
    show_as_column_in_tables: 0,
    input_required: 0,
  });
const legacy = await create('shopping_list', {
  shopping_list_id: list,
  product_id: parent,
  qu_id: pack,
  amount: 2,
  done: 0,
  note: 'GFR3_rc3_legacy',
});
const oldState = seal(
  {
    v: 3,
    kind: 'demand',
    revision: randomUUID(),
    manual: 2,
    unknown: 0,
    expectedAmount: 2,
    expectedDone: 0,
    expectedNote: 'GFR3_rc3_legacy',
    scope: { row: legacy, list, product: parent },
  },
  key,
);
await backend('userfields/shopping_list/' + legacy, 'PUT', {
  [STATE_FIELD]: oldState,
});
let armMismatch = false,
  mismatchedRead = false,
  dropConversion = false;
let armPostStockFault = false,
  postStockFault = false;
let readbackFault = false,
  armReadbackFault = false,
  dropRow = '';
let calls: { method: string; path: string; journal: boolean }[] = [];
const proxy = createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const path = (req.url || '').replace(/^\/api\//, '');
    calls.push({
      method: req.method || 'GET',
      path,
      journal: body?.toString().includes('GFJ3_') || false,
    });
    if (
      readbackFault &&
      req.method === 'GET' &&
      path === 'objects/quantity_unit_conversions_resolved'
    ) {
      readbackFault = false;
      res.writeHead(502).end('{}');
      return;
    }
    const r = await fetch(base + req.url, {
      method: req.method,
      headers: {
        'GROCY-API-KEY': 'fixture-only-v03-key',
        'Content-Type': 'application/json',
      },
      body,
    });
    let bytes = Buffer.from(await r.arrayBuffer());
    if (
      mismatchedRead &&
      req.method === 'GET' &&
      path === 'objects/quantity_unit_conversions_resolved'
    ) {
      mismatchedRead = false;
      bytes = Buffer.from(
        JSON.stringify(
          JSON.parse(bytes.toString()).map(
            (c: { product_id: string; factor: number }) =>
              String(c.product_id) === p997
                ? { ...c, factor: Number(c.factor) * 2 }
                : c,
          ),
        ),
      );
    }
    if (
      armMismatch &&
      req.method === 'POST' &&
      path === 'objects/quantity_unit_conversions'
    ) {
      armMismatch = false;
      mismatchedRead = true;
    }
    if (
      dropConversion &&
      req.method === 'POST' &&
      path === 'objects/quantity_unit_conversions'
    ) {
      dropConversion = false;
      assert.ok(r.ok);
      res.destroy();
      return;
    }
    if (
      postStockFault &&
      req.method === 'GET' &&
      path === 'objects/quantity_unit_conversions_resolved'
    ) {
      postStockFault = false;
      bytes = Buffer.from(
        JSON.stringify(
          JSON.parse(bytes.toString()).map(
            (c: { product_id: string; factor: number }) =>
              String(c.product_id) === p750
                ? { ...c, factor: Number(c.factor) * 2 }
                : c,
          ),
        ),
      );
    }
    if (
      armPostStockFault &&
      req.method === 'POST' &&
      path === 'stock/products/' + p750 + '/add'
    ) {
      armPostStockFault = false;
      postStockFault = true;
    }
    if (
      armReadbackFault &&
      req.method === 'POST' &&
      path === 'objects/quantity_unit_conversions'
    ) {
      armReadbackFault = false;
      readbackFault = true;
    }
    if (
      dropRow &&
      req.method === 'PUT' &&
      path === 'objects/shopping_list/' + dropRow
    ) {
      dropRow = '';
      assert.equal(r.status, 204);
      res.destroy();
      return;
    }
    res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(bytes);
  } catch {
    res.writeHead(502).end('{}');
  }
});
await new Promise<void>((r) => proxy.listen(4186, '127.0.0.1', r));
const origin = 'http://localhost:4185';
let logs = '';
function start() {
  const p = spawn(process.execPath, ['build-rc3'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PORT: '4185',
      HOST: '127.0.0.1',
      ORIGIN: origin,
      GROCY_URL: 'http://127.0.0.1:4186',
      GROCY_API_KEY: 'fixture-only-v03-key',
      GROCYFLOW_PASSWORD: 'rc3-fixture-password',
      GROCYFLOW_SESSION_SECRET:
        'rc3-live-session-secret-at-least-32-characters',
      GROCYFLOW_METADATA_SECRET: key,
      GROCYFLOW_SHOPPING_LIST_ID: list,
      GROCYFLOW_EXCLUSIVE_WRITER: 'true',
      LOG_LEVEL: 'debug',
    },
  });
  p.stdout.on('data', (d) => (logs += d));
  p.stderr.on('data', (d) => (logs += d));
  return p;
}
let app = start(),
  cookie = '',
  checks = 0;
async function stop() {
  if (app.exitCode === null && app.signalCode === null) {
    app.kill();
    await new Promise((r) => app.once('exit', r));
  }
}
async function ready() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(origin + '/login')).ok) return;
    } catch {
      /* Waiting for local application startup. */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw Error('application not ready');
}
async function login() {
  await ready();
  const r = await fetch(origin + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Origin: origin,
      Accept: 'text/html',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'password=rc3-fixture-password',
  });
  assert.equal(r.status, 303);
  cookie = r.headers.get('set-cookie')!.split(';')[0];
}
async function appRequest(path: string, method = 'GET', body?: unknown) {
  const r = await fetch(origin + '/api/' + path, {
    method,
    headers: {
      Cookie: cookie,
      Origin: origin,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, data: await r.json() };
}
async function command(path: string, body: Record<string, unknown>) {
  const op = (await appRequest('operation')).data.operation;
  const result = await appRequest(path, 'POST', { ...body, operation: op });
  return { ...result, op };
}
async function shop() {
  const s = await appRequest('shopping');
  assert.equal(s.status, 200);
  return s.data;
}
async function purchase(id: string, code: string, size: number) {
  return command('add', {
    barcode: code,
    productId: id,
    stockUnit: gram,
    packageAmount: size,
    parentId: parent,
    previous: '',
    factor: 1 / size,
    expiry: '',
    location: loc,
  });
}
async function nativeRows() {
  return backend<NativeRow[]>(
    'objects/shopping_list?query%5B%5D=shopping_list_id%3D' + list,
  );
}
try {
  await login();
  // First legacy migration validates native product/unit and preserves the old UF.
  let s = await shop(),
    item = s.items.find((i: { id: string }) => i.id === legacy);
  await backend('objects/shopping_list/' + legacy, 'PUT', { qu_id: gram });
  let result = await command('shopping', {
    action: 'check',
    id: legacy,
    revision: item.revision,
    listRevision: s.revision,
    done: true,
  });
  assert.equal(result.status, 400);
  assert.equal(
    (await backend<NativeRow>('objects/shopping_list/' + legacy)).note,
    'GFR3_rc3_legacy',
  );
  checks++;
  await backend('objects/shopping_list/' + legacy, 'PUT', { qu_id: pack });
  s = await shop();
  item = s.items.find((i: { id: string }) => i.id === legacy);
  result = await command('shopping', {
    action: 'check',
    id: legacy,
    revision: item.revision,
    listRevision: s.revision,
    done: true,
  });
  assert.equal(result.status, 200);
  const migrated = await backend<NativeRow>('objects/shopping_list/' + legacy);
  assert.ok(migrated.note?.startsWith('GFS4_'));
  assert.equal(migrated.userfields?.[STATE_FIELD], oldState);
  checks++;
  // Warm atomic checks have precisely three writes and no inventory/product reads.
  s = await shop();
  item = s.items.find((i: { id: string }) => i.id === legacy);
  calls = [];
  result = await command('shopping', {
    action: 'check',
    id: legacy,
    revision: item.revision,
    done: false,
  });
  assert.equal(result.status, 200);
  assert.equal(calls.filter((c) => c.method !== 'GET').length, 3);
  assert.equal(calls.filter((c) => c.journal).length, 2);
  assert.equal(calls.filter((c) => c.method === 'GET').length, 4);
  assert.ok(
    !calls.some(
      (c) => c.path === 'objects/products' || c.path === 'stock/volatile',
    ),
  );
  checks++;
  // Competing clients with one observed revision cannot overwrite each other.
  s = await shop();
  item = s.items.find((i: { id: string }) => i.id === legacy);
  const competing = await Promise.all([
    command('shopping', {
      action: 'check',
      id: legacy,
      revision: item.revision,
      done: true,
    }),
    command('shopping', {
      action: 'check',
      id: legacy,
      revision: item.revision,
      done: false,
    }),
  ]);
  assert.deepEqual(competing.map((r) => r.status).sort(), [200, 400]);
  checks++;
  // Exact production package and 333g reciprocal: one stock booking, no phantom demand.
  result = await purchase(p750, code750, 750);
  assert.equal(result.status, 200, JSON.stringify(result));
  assert.equal(
    String(
      (await backend<{ parent_product_id: string }>('objects/products/' + p750))
        .parent_product_id,
    ),
    parent,
  );
  assert.equal(
    (
      await backend<{ amount: number }[]>(
        'objects/stock?query%5B%5D=product_id%3D' + p750,
      )
    ).reduce((n, r) => n + Number(r.amount), 0),
    750,
  );
  checks++;
  result = await purchase(p333, code333, 333);
  assert.equal(result.status, 200, JSON.stringify(result));
  s = await shop();
  assert.ok(
    !s.items.some((i: { productId: string }) => i.productId === parent),
  );
  checks++;
  // Native aggregate minimums expose the actual 750g floating residual; it is not real demand.
  assert.equal(
    (
      await command('types', {
        action: 'minimum',
        id: parent,
        previous: 0,
        minimum: 3,
      })
    ).status,
    200,
  );
  assert.equal((await purchase(p750, code750, 750)).status, 200);
  const nativeMissing = (
    await backend<{
      missing_products: { id: string; amount_missing: number }[];
    }>('stock/volatile')
  ).missing_products.find((m) => String(m.id) === parent);
  assert.ok(
    nativeMissing &&
      nativeMissing.amount_missing > 0 &&
      nativeMissing.amount_missing < 1e-11,
  );
  assert.ok(
    !(await shop()).items.some(
      (i: { productId: string }) => i.productId === parent,
    ),
  );
  checks++;
  // A lost readback is verified without replaying the conversion or booking stock.
  armReadbackFault = true;
  result = await purchase(p271, code271, 271);
  assert.equal(result.status, 400, JSON.stringify(result));
  assert.match(result.data.message, /Umrechnung best/);
  assert.equal(result.data.uncertain, undefined);
  assert.equal(
    (await backend<unknown[]>('objects/stock?query%5B%5D=product_id%3D' + p271))
      .length,
    0,
  );
  assert.equal(
    (
      await backend<{ parent_product_id: string | null }>(
        'objects/products/' + p271,
      )
    ).parent_product_id,
    null,
  );
  assert.equal(journal(await nativeRows(), key, list).pending.length, 0);
  checks++;
  const conversionsBefore = await backend<unknown[]>(
    'objects/quantity_unit_conversions',
  );
  result = await purchase(p271, code271, 271);
  assert.equal(result.status, 200);
  assert.equal(
    (await backend<unknown[]>('objects/quantity_unit_conversions')).length,
    conversionsBefore.length,
  );
  checks++;
  // Finishing an observed selection never removes another client's newly checked row.
  await command('shopping', { action: 'free', text: 'RC3 observed free' });
  await command('shopping', { action: 'free', text: 'RC3 other client free' });
  s = await shop();
  const a = s.items.find(
      (i: { name: string }) => i.name === 'RC3 observed free',
    ),
    b = s.items.find(
      (i: { name: string }) => i.name === 'RC3 other client free',
    );
  await command('shopping', {
    action: 'check',
    id: a.id,
    revision: a.revision,
    done: true,
  });
  s = await shop();
  const selected = s.items.find((i: { id: string }) => i.id === a.id);
  await command('shopping', {
    action: 'check',
    id: b.id,
    revision: b.revision,
    done: true,
  });
  result = await command('shopping', {
    action: 'finish',
    selection: [{ id: selected.id, revision: selected.revision }],
  });
  assert.equal(result.status, 200);
  s = await shop();
  assert.ok(!s.items.some((i: { id: string }) => i.id === a.id));
  assert.equal(s.items.find((i: { id: string }) => i.id === b.id).done, true);
  checks++;
  // Atomic-note truncation fails closed rather than becoming an unrelated native row.
  const intact = await backend<NativeRow>('objects/shopping_list/' + b.id);
  await backend('objects/shopping_list/' + b.id, 'PUT', { note: 'GFS4_' });
  assert.equal((await appRequest('shopping')).status, 400);
  await backend('objects/shopping_list/' + b.id, 'PUT', { note: intact.note });
  checks++;
  // Lost confirmed atomic row response blocks writes, including after a real restart.
  s = await shop();
  item = s.items.find((i: { id: string }) => i.id === b.id);
  dropRow = b.id;
  result = await command('shopping', {
    action: 'check',
    id: b.id,
    revision: item.revision,
    done: false,
  });
  assert.equal(result.status, 409);
  assert.equal(journal(await nativeRows(), key, list).pending.length, 1);
  const pendingOp = result.op;
  checks++;
  await stop();
  app = start();
  await login();
  result = await command('shopping', {
    action: 'free',
    text: 'must remain blocked',
  });
  assert.equal(result.status, 409);
  assert.equal(
    (await nativeRows()).filter((r) => r.note === 'must remain blocked').length,
    0,
  );
  checks++;
  await stop();
  const repairIO: IO = backend;
  await recordRepair(repairIO, key, list, pendingOp);
  assert.equal(journal(await nativeRows(), key, list).pending.length, 0);
  app = start();
  await login();
  assert.equal(
    (await shop()).items.find((i: { id: string }) => i.id === b.id).done,
    false,
  );
  checks++;
  // A contradictory post-stock conversion read must not silently skip confirmed demand allocation.
  assert.equal(
    (
      await command('shopping', {
        action: 'manual',
        parentId: parent,
        amount: 1,
      })
    ).status,
    200,
  );
  const quantityBefore = (
    await backend<{ amount: number }[]>(
      'objects/stock?query%5B%5D=product_id%3D' + p750,
    )
  ).reduce((n, r) => n + Number(r.amount), 0);
  armPostStockFault = true;
  const stockFault = await purchase(p750, code750, 750);
  assert.equal(stockFault.status, 409);
  assert.equal(stockFault.data.stockConfirmed, true);
  const quantityAfter = (
    await backend<{ amount: number }[]>(
      'objects/stock?query%5B%5D=product_id%3D' + p750,
    )
  ).reduce((n, r) => n + Number(r.amount), 0);
  assert.equal(quantityAfter, quantityBefore + 750);
  const unresolved = await shop();
  const held = unresolved.items.find(
    (i: { productId: string }) => i.productId === parent,
  );
  assert.equal(held.manual, 1);
  assert.equal(unresolved.pending.length, 1);
  await stop();
  // Controlled fixture maintenance: verify the single native receipt, then apply its absolute target once.
  await backend('objects/shopping_list/' + held.id, 'DELETE');
  await recordRepair(repairIO, key, list, stockFault.op);
  app = start();
  await login();
  assert.equal((await shop()).pending.length, 0);
  assert.equal(
    (
      await backend<{ amount: number }[]>(
        'objects/stock?query%5B%5D=product_id%3D' + p750,
      )
    ).reduce((n, r) => n + Number(r.amount), 0),
    quantityAfter,
  );
  checks++;
  // Contradictory HTTP200 readbacks and lost conversion write replies never auto-complete.
  for (const kind of ['contradictory-read', 'lost-write']) {
    const id = kind === 'contradictory-read' ? p997 : p991,
      code = kind === 'contradictory-read' ? code997 : code991,
      size = kind === 'contradictory-read' ? 997 : 991;
    if (kind === 'contradictory-read') armMismatch = true;
    else dropConversion = true;
    const fault = await purchase(id, code, size);
    assert.equal(fault.status, 409);
    assert.equal(fault.data.stockConfirmed, false);
    assert.equal(
      (await backend<unknown[]>('objects/stock?query%5B%5D=product_id%3D' + id))
        .length,
      0,
    );
    assert.equal(
      (
        await backend<{ parent_product_id: string | null }>(
          'objects/products/' + id,
        )
      ).parent_product_id,
      null,
    );
    await stop();
    app = start();
    await login();
    assert.equal(
      (await command('shopping', { action: 'free', text: 'blocked ' + kind }))
        .status,
      409,
    );
    await stop();
    // The proxy awaited native commit; requests are now quiescent. Operator inspection sees the intended pair, no stock/assignment.
    const resolved = await backend<
      {
        product_id: string;
        from_qu_id: string;
        to_qu_id: string;
        factor: number;
      }[]
    >('objects/quantity_unit_conversions_resolved');
    assert.ok(
      resolved.some(
        (c) =>
          String(c.product_id) === id &&
          String(c.from_qu_id) === gram &&
          String(c.to_qu_id) === pack &&
          Math.abs(Number(c.factor) - 1 / size) < 1e-15,
      ),
    );
    const conversionCount = (
      await backend<unknown[]>('objects/quantity_unit_conversions')
    ).length;
    await recordRepair(repairIO, key, list, fault.op);
    app = start();
    await login();
    assert.equal((await purchase(id, code, size)).status, 200);
    assert.equal(
      (await backend<unknown[]>('objects/quantity_unit_conversions')).length,
      conversionCount,
    );
    assert.equal(
      (
        await backend<{ amount: number }[]>(
          'objects/stock?query%5B%5D=product_id%3D' + id,
        )
      ).reduce((n, r) => n + Number(r.amount), 0),
      size,
    );
    checks++;
  }
  // Actual native external lookup misses are HTTP200/null, not an exception.
  const unknownCode = 'RC3_UNKNOWN_' + randomUUID();
  const miss = await appRequest('lookup?barcode=' + unknownCode);
  assert.equal(miss.status, 200);
  assert.equal(miss.data.known, false);
  assert.equal(typeof miss.data.suggestion, 'object');
  checks++;
  const createdUnknown = await command('create', {
    barcode: unknownCode,
    name: 'RC3 manual unknown ' + randomUUID(),
    unit: gram,
    packageAmount: 333,
    location: loc,
  });
  assert.equal(createdUnknown.status, 200);
  const unknownId = String(createdUnknown.data.productId);
  products.push(unknownId);
  const foundUnknown = await appRequest('lookup?barcode=' + unknownCode);
  assert.equal(foundUnknown.status, 200);
  assert.equal(foundUnknown.data.known, true);
  assert.equal(foundUnknown.data.stockAmount, 333);
  assert.equal(
    (
      await command('add', {
        barcode: unknownCode,
        productId: unknownId,
        stockUnit: gram,
        packageAmount: 333,
        parentId: '',
        expiry: '',
        location: loc,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await backend<{ amount: number }[]>(
        'objects/stock?query%5B%5D=product_id%3D' + unknownId,
      )
    ).reduce((n, r) => n + Number(r.amount), 0),
    333,
  );
  checks++;
  assert.equal(logs.includes('fixture-only-v03-key'), false);
  assert.equal(logs.includes(key), false);
  assert.equal(logs.includes(code750), false);
  checks++;
  console.log(
    JSON.stringify({
      grocy: '4.7.1',
      rc3_application_checks: checks,
      result: 'passed',
      production_access: false,
    }),
  );
} finally {
  await stop();
  for (const row of await nativeRows())
    await backend('objects/shopping_list/' + row.id, 'DELETE');
  await backend('objects/shopping_lists/' + list, 'DELETE');
  for (const b of await backend<{ id: string; product_id: string }[]>(
    'objects/product_barcodes',
  ))
    if (products.includes(String(b.product_id)))
      await backend('objects/product_barcodes/' + b.id, 'DELETE');
  await new Promise<void>((resolve, reject) =>
    proxy.close((error) => (error ? reject(error) : resolve())),
  );
}
