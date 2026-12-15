import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
const base = process.env.GROCY_TEST_URL || 'http://127.0.0.1:4184';
if (
  process.env.GROCY_TEST_DISPOSABLE !== '1' ||
  new URL(base).hostname !== '127.0.0.1' ||
  new URL(base).port !== '4184' ||
  new URL(base).protocol !== 'http:'
)
  throw Error('Disposable loopback fixture only');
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
assert.equal(
  (await backend<{ grocy_version: { Version: string } }>('system/info'))
    .grocy_version.Version,
  '4.7.1',
);
const units = await backend<{ id: string; name: string }[]>(
  'objects/quantity_units',
);
async function unit(name: string) {
  const u = units.find((u) => u.name === name);
  if (u) return String(u.id);
  return String(
    (
      await backend<{ created_object_id: string }>(
        'objects/quantity_units',
        'POST',
        { name, name_plural: name },
      )
    ).created_object_id,
  );
}
const piece = await unit('Stück'),
  pack = await unit('Packung'),
  ml = await unit('Milliliter');
const loc = String(
  (await backend<{ id: string }[]>('objects/locations'))[0].id,
);
const loc2 = String(
  (
    await backend<{ created_object_id: string }>('objects/locations', 'POST', {
      name: 'RC2 location ' + randomUUID(),
    })
  ).created_object_id,
);
const list = String(
  (
    await backend<{ created_object_id: string }>(
      'objects/shopping_lists',
      'POST',
      { name: 'RC2 list ' + randomUUID() },
    )
  ).created_object_id,
);
const products: string[] = [];
async function product(name: string, barcode: string, barcodeUnit = piece) {
  const id = String(
    (
      await backend<{ created_object_id: string }>('objects/products', 'POST', {
        name: name + ' ' + randomUUID(),
        location_id: loc,
        qu_id_stock: piece,
        qu_id_purchase: piece,
        qu_id_consume: piece,
        qu_id_price: piece,
      })
    ).created_object_id,
  );
  products.push(id);
  await backend('objects/product_barcodes', 'POST', {
    product_id: id,
    barcode,
    qu_id: barcodeUnit,
    amount: 1,
  });
  return id;
}
const ean = '4311501166369';
const child = await product('RC2 Edeka Eis- und Dessertsauce Erdbeere', ean);
const extra = await product('RC2 unassigned', 'RC2_' + randomUUID());
const crossCode = 'RC2_' + randomUUID();
const cross = await product('RC2 barcode package', crossCode, pack);
let duplicateTupleFor: string | null = null;
let rowFault: 'location' | 'default' | 'infinite' | null = null;
let drop = false,
  dropped = 0;
const proxy = createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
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
      rowFault &&
      req.method === 'GET' &&
      /^\/api\/objects\/stock\/\d+$/.test(req.url || '')
    ) {
      const row = JSON.parse(bytes.toString());
      if (rowFault === 'location') row.location_id = null;
      if (rowFault === 'default') row.stock_id = 'default';
      if (rowFault === 'infinite') row.amount = 'Infinity';
      bytes = Buffer.from(JSON.stringify(row));
    }
    if (
      duplicateTupleFor &&
      req.method === 'GET' &&
      req.url?.startsWith('/api/objects/stock?')
    ) {
      const rows = JSON.parse(bytes.toString());
      if (Array.isArray(rows)) {
        const row = rows.find(
          (v) => String(v.product_id) === duplicateTupleFor,
        );
        if (row)
          bytes = Buffer.from(
            JSON.stringify([...rows, { ...row, id: '999999999' }]),
          );
      }
    }
    if (
      drop &&
      req.method === 'POST' &&
      /\/consume$/.test(req.url || '') &&
      body?.toString().includes('stock_entry_id')
    ) {
      assert.equal(r.status, 200);
      drop = false;
      dropped++;
      res.destroy();
      return;
    }
    res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(bytes);
  } catch {
    res.writeHead(502).end();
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
      GROCYFLOW_PASSWORD: 'rc2-password',
      GROCYFLOW_SESSION_SECRET: 'rc2-session-secret-at-least-32-characters',
      GROCYFLOW_METADATA_SECRET: 'rc2-metadata-secret-at-least-32-characters',
      GROCYFLOW_SHOPPING_LIST_ID: list,
      GROCYFLOW_EXCLUSIVE_WRITER: 'true',
      GROCYFLOW_PRODUCT_DIAGNOSTICS: 'false',
      LOG_LEVEL: 'debug',
    },
  });
  p.stdout.on('data', (d) => (logs += d));
  p.stderr.on('data', (d) => (logs += d));
  return p;
}
let app = start();
let cookie = '';
let checks = 0;
async function ready() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(origin + '/login')).ok) return;
    } catch {
      /* Starting. */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw Error('application not ready');
}
async function api<T = unknown>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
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
  if (!r.ok)
    throw Error(
      'app ' + r.status + ' ' + d.message + '\n' + logs.slice(-12000),
    );
  return d;
}
async function command<T = unknown>(
  path: string,
  body: Record<string, unknown>,
) {
  const op = await api<{ operation: string }>('operation');
  return api<T>(path, 'POST', { ...body, ...op });
}
type Preview = {
  row: {
    id: string;
    amount: number;
    stock_id: string;
    location_id: string;
    best_before_date: string;
  };
  revision: string;
  defaultAmount: number | null;
  product: { qu_id_stock: string };
};
async function stock() {
  return backend<
    {
      id: string;
      product_id: string;
      amount: number;
      stock_id: string;
      location_id: string;
      best_before_date: string;
    }[]
  >('objects/stock?query%5B%5D=product_id%3D' + child);
}
try {
  await ready();
  const login = await fetch(origin + '/login', {
    method: 'POST',
    headers: {
      Origin: origin,
      Accept: 'text/html',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'password=rc2-password',
    redirect: 'manual',
  });
  assert.equal(login.status, 303);
  cookie = login.headers.get('set-cookie')!.split(';')[0];
  const parent = (
    await command<{ id: string }>('types', {
      action: 'create',
      name: 'RC2 Dessertsauce ' + randomUUID(),
      unit: pack,
      minimum: 2,
    })
  ).id;
  const known = await api<{
    known: boolean;
    stockAmount: number;
    details: {
      stock_amount: number;
      product: { id: string; qu_id_stock: string };
    };
  }>('lookup?barcode=' + ean);
  assert.equal(known.known, true);
  assert.equal(String(known.details.product.id), child);
  assert.equal(Number(known.details.stock_amount), 0);
  assert.equal(known.stockAmount, 1);
  checks++;
  const plan = await api<{
    factor: number;
    proof: string;
    needsContent?: boolean;
  }>('conversion?id=' + child + '&unit=' + pack + '&barcode=' + ean);
  assert.equal(plan.factor, 1);
  assert.equal(plan.needsContent, undefined);
  const payload = {
    productId: child,
    stockUnit: piece,
    barcode: ean,
    packageAmount: 1,
    parentId: parent,
    proof: plan.proof,
    location: loc,
    expiry: '2027-01-01',
  };
  await command('add', payload);
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + child))
        .stock_amount,
    ),
    1,
  );
  assert.equal(
    String(
      (await backend<{ qu_id_stock: string }>('objects/products/' + child))
        .qu_id_stock,
    ),
    piece,
  );
  const conversions = await backend<
    {
      product_id: string;
      from_qu_id: string;
      to_qu_id: string;
      factor: number;
    }[]
  >('objects/quantity_unit_conversions_resolved');
  assert.ok(
    conversions.some(
      (c) =>
        String(c.product_id) === child &&
        String(c.from_qu_id) === piece &&
        String(c.to_qu_id) === pack &&
        Number(c.factor) === 1,
    ),
  );
  checks++;
  const beforeTypes = (await backend<{ id: string }[]>('objects/products'))
    .length;
  await assert.rejects(
    command('types', {
      action: 'createAssign',
      productId: child,
      previous: '',
      name: 'must not create ' + randomUUID(),
      unit: pack,
    }),
  );
  await assert.rejects(
    command('add', {
      ...payload,
      parentId: '__new',
      name: 'must not create ' + randomUUID(),
      unit: pack,
    }),
  );
  assert.equal(
    (await backend<{ id: string }[]>('objects/products')).length,
    beforeTypes,
  );
  checks++;
  await command('add', {
    ...payload,
    proof: undefined,
    location: loc2,
    expiry: '2027-02-01',
  });
  let rows = await stock();
  assert.equal(rows.length, 2);
  const early = rows.find((r) => r.best_before_date === '2027-01-01')!,
    late = rows.find((r) => r.best_before_date === '2027-02-01')!;
  let preview = await api<Preview>('batch?id=' + late.id);
  assert.equal(preview.defaultAmount, 1);
  await command('batch-consume', {
    entryId: late.id,
    revision: preview.revision,
    stockUnit: piece,
    amount: 0.4,
  });
  rows = await stock();
  assert.equal(Number(rows.find((r) => r.id === early.id)!.amount), 1);
  assert.equal(Number(rows.find((r) => r.id === late.id)!.amount), 0.6);
  checks++;
  await assert.rejects(
    command('batch-consume', {
      entryId: late.id,
      revision: preview.revision,
      stockUnit: piece,
      amount: 0.4,
    }),
  );
  preview = await api<Preview>('batch?id=' + late.id);
  assert.equal(preview.defaultAmount, null);
  await command('batch-consume', {
    entryId: late.id,
    revision: preview.revision,
    stockUnit: piece,
    amount: 0.6,
  });
  assert.ok(!(await stock()).some((r) => r.id === late.id));
  assert.equal(
    Number((await stock()).find((r) => r.id === early.id)!.amount),
    1,
  );
  checks++;
  preview = await api<Preview>('batch?id=' + early.id);
  const concurrent = await Promise.allSettled([
    command('batch-consume', {
      entryId: early.id,
      revision: preview.revision,
      stockUnit: piece,
      amount: 0.1,
    }),
    command('batch-consume', {
      entryId: early.id,
      revision: preview.revision,
      stockUnit: piece,
      amount: 0.1,
    }),
  ]);
  assert.equal(concurrent.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(Number((await stock())[0].amount), 0.9);
  checks++;
  const amountBefore = Number((await stock())[0].amount);
  await command('stock-demand', {
    productId: child,
    previous: parent,
    parentId: parent,
    amount: '',
  });
  assert.equal(Number((await stock())[0].amount), amountBefore);
  checks++;
  const assigned = await command<{ id: string }>('types', {
    action: 'createAssign',
    productId: extra,
    previous: '',
    name: 'RC2 inline ' + randomUUID(),
    unit: pack,
    minimum: 0,
  });
  assert.equal(
    String(
      (
        await backend<{ parent_product_id: string }>(
          'objects/products/' + extra,
        )
      ).parent_product_id,
    ),
    assigned.id,
  );
  checks++;
  const volume = (
    await command<{ id: string }>('types', {
      action: 'create',
      name: 'RC2 volume ' + randomUUID(),
      unit: ml,
    })
  ).id;
  const content = await api<{ needsContent: boolean; proof: string }>(
    'conversion?id=' + child + '&unit=' + ml + '&barcode=' + ean,
  );
  assert.equal(content.needsContent, true);
  await command('types', {
    action: 'assign',
    id: child,
    previous: parent,
    parentId: volume,
    proof: content.proof,
    factor: 237,
  });
  assert.equal(
    String(
      (await backend<{ qu_id_stock: string }>('objects/products/' + child))
        .qu_id_stock,
    ),
    piece,
  );
  assert.equal(Number((await stock())[0].amount), amountBefore);
  checks++;
  const conversionCount = (
    await backend<unknown[]>('objects/quantity_unit_conversions')
  ).length;
  await assert.rejects(
    command('add', {
      productId: cross,
      stockUnit: piece,
      barcode: crossCode,
      packageAmount: 1,
      parentId: parent,
      factor: 2,
      location: loc,
      expiry: '',
    }),
  );
  assert.equal(
    (await backend<unknown[]>('objects/quantity_unit_conversions')).length,
    conversionCount,
  );
  assert.equal(
    (
      await backend<{ parent_product_id: string | null }>(
        'objects/products/' + cross,
      )
    ).parent_product_id,
    null,
  );
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + cross))
        .stock_amount,
    ),
    0,
  );
  checks++;
  const crossLookup = await api<{ known: boolean; stockAmount: number }>(
    'lookup?barcode=' + crossCode,
  );
  assert.equal(crossLookup.known, true);
  assert.equal(crossLookup.stockAmount, 1);
  await command('add', {
    productId: cross,
    stockUnit: piece,
    barcode: crossCode,
    packageAmount: 1,
    parentId: '',
    location: loc,
    expiry: '',
  });
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + cross))
        .stock_amount,
    ),
    1,
  );
  checks++;
  const transferProduct = await product(
    'RC2 transferred lot',
    'RC2_' + randomUUID(),
  );
  await backend('stock/products/' + transferProduct + '/add', 'POST', {
    amount: 2,
    best_before_date: '2027-03-01',
    location_id: loc,
  });
  const initialRows = await backend<{ id: string; stock_id: string }[]>(
    'objects/stock?query%5B%5D=product_id%3D' + transferProduct,
  );
  await backend('stock/products/' + transferProduct + '/transfer', 'POST', {
    amount: 1,
    location_id_from: loc,
    location_id_to: loc2,
    stock_entry_id: initialRows[0].stock_id,
  });
  const split = await backend<
    { id: string; stock_id: string; location_id: string; amount: number }[]
  >('objects/stock?query%5B%5D=product_id%3D' + transferProduct);
  assert.equal(split.length, 2);
  assert.equal(new Set(split.map((r) => r.stock_id)).size, 1);
  const atSecond = split.find((r) => String(r.location_id) === loc2)!;
  const transferred = await api<Preview>('batch?id=' + atSecond.id);
  await command('batch-consume', {
    entryId: atSecond.id,
    revision: transferred.revision,
    stockUnit: piece,
    amount: 0.5,
  });
  const remaining = await backend<{ location_id: string; amount: number }[]>(
    'objects/stock?query%5B%5D=product_id%3D' + transferProduct,
  );
  assert.equal(
    Number(remaining.find((r) => String(r.location_id) === loc)!.amount),
    1,
  );
  assert.equal(
    Number(remaining.find((r) => String(r.location_id) === loc2)!.amount),
    0.5,
  );
  checks++;
  // Read-response fault models an ambiguous legacy tuple; native stock stays unchanged.
  const legacyRows = await backend<{ id: string }[]>(
    'objects/stock?query%5B%5D=product_id%3D' + transferProduct,
  );
  duplicateTupleFor = transferProduct;
  await assert.rejects(
    api('batch?id=' + legacyRows[0].id),
    /eindeutige Auswahl/,
  );
  await assert.rejects(
    command('batch-consume', {
      entryId: legacyRows[0].id,
      revision: 'unavailable',
      stockUnit: piece,
      amount: 0.1,
    }),
    /eindeutige Auswahl/,
  );
  duplicateTupleFor = null;
  assert.equal(
    Number(
      (
        await backend<{ stock_amount: number }>(
          'stock/products/' + transferProduct,
        )
      ).stock_amount,
    ),
    1.5,
  );
  checks++;
  for (const fault of ['location', 'default', 'infinite'] as const) {
    rowFault = fault;
    await assert.rejects(api('batch?id=' + early.id), /Charge/);
    await assert.rejects(
      command('batch-consume', {
        entryId: early.id,
        revision: 'unavailable',
        stockUnit: piece,
        amount: 0.1,
      }),
      /Charge/,
    );
    rowFault = null;
  }
  assert.ok(Math.abs(Number((await stock())[0].amount) - 0.9) < 1e-8);
  checks++;
  const overlapCode = 'RC2_' + randomUUID();
  const overlap = await product(
    'RC2 shared conversion pair',
    overlapCode,
    pack,
  );
  await command('add', {
    productId: overlap,
    stockUnit: piece,
    barcode: overlapCode,
    packageAmount: 1,
    parentId: parent,
    location: loc,
    expiry: '',
  });
  const edges = (
    await backend<
      {
        product_id: string;
        from_qu_id: string;
        to_qu_id: string;
        factor: number;
      }[]
    >('objects/quantity_unit_conversions')
  ).filter((c) => String(c.product_id) === overlap);
  assert.equal(
    edges.length,
    new Set(edges.map((c) => c.from_qu_id + ':' + c.to_qu_id)).size,
  );
  assert.ok(edges.every((c) => Number(c.factor) === 1));
  const resolvedEdges = (
    await backend<
      {
        product_id: string;
        from_qu_id: string;
        to_qu_id: string;
        factor: number;
      }[]
    >('objects/quantity_unit_conversions_resolved')
  ).filter(
    (c) =>
      String(c.product_id) === overlap &&
      ((String(c.from_qu_id) === piece && String(c.to_qu_id) === pack) ||
        (String(c.from_qu_id) === pack && String(c.to_qu_id) === piece)),
  );
  assert.equal(resolvedEdges.length, 2);
  assert.ok(resolvedEdges.every((c) => Number(c.factor) === 1));
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + overlap))
        .stock_amount,
    ),
    1,
  );
  checks++;
  preview = await api<Preview>('batch?id=' + early.id);
  drop = true;
  await assert.rejects(
    command('batch-consume', {
      entryId: early.id,
      revision: preview.revision,
      stockUnit: piece,
      amount: 0.2,
    }),
  );
  assert.equal(dropped, 1);
  assert.ok(Math.abs(Number((await stock())[0].amount) - 0.7) < 1e-8);
  if (app.exitCode === null && app.signalCode === null) {
    app.kill();
    await new Promise((r) => app.once('exit', r));
  }
  app = start();
  await ready();
  await assert.rejects(
    command('batch-consume', {
      entryId: early.id,
      revision: preview.revision,
      stockUnit: piece,
      amount: 0.2,
    }),
  );
  assert.ok(Math.abs(Number((await stock())[0].amount) - 0.7) < 1e-8);
  checks++;
  assert.equal(logs.includes(ean), false);
  for (const secret of [
    'fixture-only-v03-key',
    'rc2-password',
    'rc2-session-secret',
    'rc2-metadata-secret',
  ])
    assert.equal(logs.includes(secret), false);
  const timings = logs.split('\n').flatMap((line) => {
    try {
      const r = JSON.parse(line);
      return r.event === 'operation.complete' &&
        ['type.change', 'stock.add', 'stock.consume'].includes(r.operation)
        ? [
            {
              operation: r.operation,
              status: r.status,
              duration_ms: r.duration_ms,
              api_calls: r.api_calls,
            },
          ]
        : [];
    } catch {
      return [];
    }
  });
  const steps: Record<
    string,
    { count: number; total_ms: number; max_ms: number }
  > = {};
  for (const line of logs.split('\n')) {
    try {
      const r = JSON.parse(line);
      if (
        r.event === 'step.complete' &&
        [
          'conversion.plan',
          'shopping.snapshot',
          'shopping.reconcile',
          'journal.append',
        ].includes(r.step)
      ) {
        const v = steps[r.step] || { count: 0, total_ms: 0, max_ms: 0 };
        v.count++;
        v.total_ms += r.duration_ms;
        v.max_ms = Math.max(v.max_ms, r.duration_ms);
        steps[r.step] = v;
      }
    } catch {
      /* Ignore startup text. */
    }
  }
  console.log(
    JSON.stringify({
      grocy: '4.7.1',
      rc2_application_checks: checks,
      result: 'passed',
      timings,
      steps,
      production_access: false,
    }),
  );
} finally {
  app.kill();
  await new Promise((r) => app.once('exit', r));
  for (const row of await backend<{ id: string }[]>(
    'objects/shopping_list?query%5B%5D=shopping_list_id%3D' + list,
  ))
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
