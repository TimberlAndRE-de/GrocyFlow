import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { TypedProduct } from '../../src/lib/v03.ts';
import type { ShoppingItem } from '../../src/lib/server/shopping.ts';
const base = process.env.GROCY_TEST_URL || 'http://127.0.0.1:4184';
if (
  process.env.GROCY_TEST_DISPOSABLE !== '1' ||
  !['localhost', '127.0.0.1'].includes(new URL(base).hostname) ||
  new URL(base).protocol !== 'http:' ||
  new URL(base).port !== '4184'
)
  throw Error('Disposable loopback fixture required.');
async function backend<T = unknown>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const r = await fetch(base + '/api/' + path, {
    method,
    headers: {
      'GROCY-API-KEY': process.env.GROCY_TEST_KEY || 'fixture-only-v03-key',
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw Error('Fixture backend ' + r.status + ' ' + path);
  return r.status === 204 ? (undefined as T) : r.json();
}
assert.equal(
  (await backend<{ grocy_version: { Version: string } }>('system/info'))
    .grocy_version.Version,
  '4.7.1',
);
const list = String(
  (
    await backend<{ created_object_id: string }>(
      'objects/shopping_lists',
      'POST',
      { name: 'GrocyFlow live fixture ' + randomUUID() },
    )
  ).created_object_id,
);
const units = await backend<{ id: string; name: string }[]>(
  'objects/quantity_units',
);
const piece = String(units.find((u) => u.name === 'Piece')!.id);
const location = String(
  (await backend<{ id: string }[]>('objects/locations'))[0].id,
);
const legacy = String(
  (
    await backend<{ created_object_id: string }>('objects/products', 'POST', {
      name: 'GF legacy ' + randomUUID(),
      location_id: location,
      qu_id_stock: piece,
      qu_id_purchase: piece,
      qu_id_consume: piece,
      qu_id_price: piece,
    })
  ).created_object_id,
);
await backend('stock/products/' + legacy + '/add', 'POST', {
  amount: 2,
  best_before_date: '2999-12-31',
  location_id: location,
});
const unclassified = String(
  (
    await backend<{ created_object_id: string }>(
      'objects/shopping_list',
      'POST',
      {
        shopping_list_id: list,
        product_id: null,
        amount: 3,
        done: 1,
        note: 'unrelated native fixture',
      },
    )
  ).created_object_id,
);
const origin = 'http://localhost:4185';
let loseAddReply = false;
let lostAddReplies = 0;
const proxy = createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const response = await fetch(base + req.url, {
      method: req.method,
      headers: {
        'GROCY-API-KEY': process.env.GROCY_TEST_KEY || 'fixture-only-v03-key',
        'Content-Type': 'application/json',
      },
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const content = Buffer.from(await response.arrayBuffer());
    if (
      loseAddReply &&
      req.method === 'POST' &&
      /\/stock\/products\/\d+\/add$/.test(req.url || '')
    ) {
      assert.equal(response.status, 200);
      loseAddReply = false;
      lostAddReplies++;
      res.destroy();
      return;
    }
    res
      .writeHead(response.status, { 'Content-Type': 'application/json' })
      .end(content);
  } catch {
    res.writeHead(502).end();
  }
});
await new Promise<void>((resolve) => proxy.listen(4186, '127.0.0.1', resolve));
const appEnv = {
  ...process.env,
  PORT: '4185',
  HOST: '127.0.0.1',
  ORIGIN: origin,
  GROCY_URL: 'http://127.0.0.1:4186',
  GROCY_API_KEY: process.env.GROCY_TEST_KEY || 'fixture-only-v03-key',
  GROCYFLOW_PASSWORD: 'live-fixture-password',
  GROCYFLOW_SESSION_SECRET:
    'live-fixture-session-secret-more-than-32-characters',
  GROCYFLOW_SHOPPING_LIST_ID: list,
  GROCYFLOW_METADATA_SECRET:
    'live-fixture-metadata-secret-at-least-32-characters',
  GROCYFLOW_EXCLUSIVE_WRITER: 'true',
  LOG_LEVEL: 'debug',
};
let logs = '';
function startApp() {
  const child = spawn(process.execPath, ['build-rc3'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: appEnv,
  });
  child.stdout.on('data', (d) => {
    logs += d;
  });
  child.stderr.on('data', (d) => {
    logs += d;
  });
  return child;
}
let app = startApp();
let cookie = '';
let checks = 0;
interface Shop {
  types: TypedProduct[];
  items: ShoppingItem[];
  pending: string[];
  invalid: string[];
  revision: string;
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
  const result = await r.json();
  if (!r.ok) throw Error('App ' + path + ' ' + r.status + ' ' + result.message);
  return result;
}
async function command<T = unknown>(
  path: string,
  body: Record<string, unknown>,
): Promise<T> {
  const { operation } = await api<{ operation: string }>('operation');
  return api<T>(path, 'POST', { ...body, operation });
}
const shop = () => api<Shop>('shopping');
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(origin + '/login')).ok) break;
    } catch {
      /* Startup. */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const login = await fetch(origin + '/login', {
    method: 'POST',
    headers: {
      Origin: origin,
      Accept: 'text/html',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ password: 'live-fixture-password' }),
    redirect: 'manual',
  });
  assert.equal(login.status, 303);
  cookie = login.headers.get('set-cookie')!.split(';')[0];
  const created = await command<{ productId: string }>('create', {
    name: 'GF package ' + randomUUID(),
    barcode: 'GF_' + randomUUID().replaceAll('-', ''),
    unit: 'auto:g',
    packageAmount: 500,
    location,
  });
  const child = String(created.productId);
  const rawChild = await backend<TypedProduct>('objects/products/' + child);
  const gram = String(rawChild.qu_id_stock);
  const barcode = (
    await backend<{ product_id: string; barcode: string }[]>(
      'objects/product_barcodes',
    )
  ).find((b) => String(b.product_id) === child)!.barcode;
  const lookup = await api<{ stockAmount: number }>(
    'lookup?barcode=' + barcode,
  );
  assert.equal(lookup.stockAmount, 500);
  checks++;
  const parent = String(
    (
      await command<{ id: string }>('types', {
        action: 'create',
        name: 'GF type ' + randomUUID(),
        unit: gram,
        minimum: 1000,
      })
    ).id,
  );
  await command('types', {
    action: 'assign',
    id: child,
    previous: '',
    parentId: parent,
  });
  let s = await shop();
  assert.equal(s.items.find((i) => i.productId === parent)!.auto, 1000);
  assert.equal(s.invalid.length, 0);
  checks++;
  await command('shopping', {
    action: 'manual',
    parentId: parent,
    amount: 500,
  });
  await command('shopping', { action: 'manual', parentId: parent, amount: '' });
  s = await shop();
  let item = s.items.find((i) => i.productId === parent)!;
  assert.equal(item.amount, 1500);
  assert.equal(item.unknown, true);
  checks++;
  await command('shopping', {
    action: 'check',
    id: item.id,
    revision: item.revision,
    listRevision: s.revision,
    done: true,
  });
  s = await shop();
  await command('shopping', { action: 'finish', listRevision: s.revision });
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + child))
        .stock_amount,
    ),
    0,
  );
  assert.equal(
    (await shop()).items.find((i) => i.productId === parent)!.done,
    false,
  );
  assert.ok(await backend('objects/shopping_list/' + unclassified));
  checks++;
  const payload = {
    productId: child,
    stockUnit: gram,
    barcode,
    packageAmount: 500,
    parentId: parent,
    location,
    expiry: '',
  };
  for (const expected of [
    { auto: 500, manual: 500, unknown: true },
    { auto: 0, manual: 500, unknown: true },
    { auto: 0, manual: 0, unknown: true },
  ]) {
    await command('add', payload);
    const current = (await shop()).items.find((i) => i.productId === parent)!;
    assert.equal(current.auto, expected.auto);
    assert.equal(current.manual, expected.manual);
    assert.equal(current.unknown, expected.unknown);
    checks++;
  }
  const token = await api<{ operation: string }>('operation');
  await api('add', 'POST', { ...payload, ...token });
  assert.equal(
    (await shop()).items.some((i) => i.productId === parent),
    false,
  );
  const duplicate = await fetch(origin + '/api/add', {
    method: 'POST',
    headers: {
      Cookie: cookie,
      Origin: origin,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...payload, ...token }),
  });
  assert.equal(duplicate.status, 400);
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + child))
        .stock_amount,
    ),
    2000,
  );
  checks++;
  await command('shopping', {
    action: 'manual',
    parentId: parent,
    amount: 500,
  });
  const stale = await shop();
  const old = stale.items.find((i) => i.productId === parent)!;
  await command('shopping', {
    action: 'manual',
    parentId: parent,
    amount: 500,
  });
  await assert.rejects(
    command('shopping', {
      action: 'check',
      id: old.id,
      revision: old.revision,
      listRevision: stale.revision,
      done: true,
    }),
  );
  assert.equal(
    (await shop()).items.find((i) => i.productId === parent)!.manual,
    1000,
  );
  checks++;
  await command('types', {
    action: 'assign',
    id: legacy,
    previous: '',
    parentId: parent,
    factor: 500,
  });
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + legacy))
        .stock_amount,
    ),
    2,
  );
  assert.equal(
    String(
      (await backend<TypedProduct>('objects/products/' + legacy)).qu_id_stock,
    ),
    piece,
  );
  checks++;
  await command('types', {
    action: 'minimum',
    id: parent,
    previous: 1000,
    minimum: 3500,
  });
  assert.equal(
    (await shop()).items.find((i) => i.productId === parent)!.auto,
    500,
  );
  await command('types', {
    action: 'minimum',
    id: parent,
    previous: 3500,
    minimum: 0,
  });
  s = await shop();
  assert.equal(s.items.find((i) => i.productId === parent)!.auto, 0);
  assert.equal(s.items.find((i) => i.productId === parent)!.manual, 1000);
  checks++;
  const inventory = await api<{
    stock: { product_id: string }[];
    batches: { product_id: string }[];
  }>('stock');
  assert.ok(inventory.stock.every((p) => String(p.product_id) !== parent));
  assert.ok(inventory.batches.every((b) => String(b.product_id) !== parent));
  checks++;
  await command('shopping', {
    action: 'free',
    text: 'free fixture ' + randomUUID(),
  });
  s = await shop();
  const free = s.items.find((i) => i.kind === 'free')!;
  await command('shopping', {
    action: 'check',
    id: free.id,
    revision: free.revision,
    listRevision: s.revision,
    done: true,
  });
  s = await shop();
  await command('shopping', { action: 'finish', listRevision: s.revision });
  assert.equal(
    (await shop()).items.some((i) => i.id === free.id),
    false,
  );
  assert.ok(await backend('objects/shopping_list/' + unclassified));
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + child))
        .stock_amount,
    ),
    2000,
  );
  checks++;
  await Promise.all([
    command('shopping', { action: 'manual', parentId: parent, amount: '' }),
    command('shopping', { action: 'manual', parentId: parent, amount: '' }),
  ]);
  assert.equal(
    (await shop()).items.find((i) => i.productId === parent)!.packages,
    2,
  );
  checks++;
  await command('consume', { barcode });
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + child))
        .stock_amount,
    ),
    1500,
  );
  assert.equal(
    (await shop()).items.find((i) => i.productId === parent)!.manual,
    1000,
  );
  checks++;
  s = await shop();
  item = s.items.find((i) => i.productId === parent)!;
  const grandchild = String(
    (
      await backend<{ created_object_id: string }>('objects/products', 'POST', {
        name: 'GF nested fixture ' + randomUUID(),
        location_id: location,
        qu_id_stock: gram,
        qu_id_purchase: gram,
        qu_id_consume: gram,
        qu_id_price: gram,
        parent_product_id: child,
      })
    ).created_object_id,
  );
  assert.ok((await shop()).invalid.includes(parent));
  await assert.rejects(command('add', payload));
  await assert.rejects(
    command('types', {
      action: 'assign',
      id: child,
      previous: parent,
      parentId: parent,
    }),
  );
  await backend('objects/products/' + grandchild, 'PUT', {
    parent_product_id: null,
  });
  assert.ok(!(await shop()).invalid.includes(parent));
  checks++;
  const metadata = await backend<{ note: string }>(
    'objects/shopping_list/' + item.id,
  );
  for (const damaged of ['GFS4_', 'GFS4_invalid']) {
    await backend('objects/shopping_list/' + item.id, 'PUT', { note: damaged });
    await assert.rejects(shop());
    await assert.rejects(command('add', payload));
    await backend('objects/shopping_list/' + item.id, 'PUT', {
      note: metadata.note,
    });
  }
  checks++;
  await backend('objects/shopping_list/' + item.id, 'PUT', { amount: 9999 });
  await assert.rejects(shop());
  await assert.rejects(command('add', payload));
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + child))
        .stock_amount,
    ),
    1500,
  );
  checks++;
  await backend('objects/shopping_list/' + item.id, 'PUT', {
    amount: item.amount,
  });
  loseAddReply = true;
  await assert.rejects(command('add', payload));
  assert.equal(lostAddReplies, 1);
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + child))
        .stock_amount,
    ),
    2000,
  );
  app.kill();
  await new Promise((resolve) => app.once('exit', resolve));
  app = startApp();
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(origin + '/login')).ok) break;
    } catch {
      /* Await restarted application listener. */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const afterRestart = await shop();
  assert.equal(afterRestart.pending.length, 1);
  assert.equal(
    afterRestart.items.find((i) => i.productId === parent)!.manual,
    1000,
  );
  assert.equal(
    afterRestart.items.find((i) => i.productId === parent)!.packages,
    2,
  );
  await assert.rejects(command('add', payload));
  assert.equal(
    Number(
      (await backend<{ stock_amount: number }>('stock/products/' + child))
        .stock_amount,
    ),
    2000,
  );
  assert.equal(lostAddReplies, 1);
  checks++;
  for (const forbidden of [
    'fixture-only-v03-key',
    'live-fixture-password',
    'live-fixture-session-secret',
    barcode,
  ])
    assert.equal(logs.includes(forbidden), false);
  console.log(
    JSON.stringify({
      grocy: '4.7.1',
      application_checks: checks,
      result: 'passed',
      production_access: false,
    }),
  );
} finally {
  if (app.exitCode === null && app.signalCode === null) {
    app.kill();
    await new Promise((r) => app.once('exit', r));
  }
  for (const row of await backend<{ id: string }[]>(
    'objects/shopping_list?query%5B%5D=shopping_list_id%3D' + list,
  ))
    await backend('objects/shopping_list/' + row.id, 'DELETE');
  await backend('objects/shopping_lists/' + list, 'DELETE');
  await new Promise<void>((resolve, reject) =>
    proxy.close((error) => (error ? reject(error) : resolve())),
  );
}
