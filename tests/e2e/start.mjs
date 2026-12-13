import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
/** @type {import('../../src/lib/v03').TypedProduct} */
const product = {
  id: '1',
  name: 'Mehl',
  picture_file_name: 'fixture.png',
  due_type: '1',
  location_id: '1',
  qu_id_stock: '2',
  qu_id_purchase: '1',
  qu_id_consume: '1',
  parent_product_id: null,
};
const fixtureDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Berlin',
}).format(new Date());
const extra = [
  ['2', 'Joghurt', -1, '1'],
  ['3', 'Salat', 0, '2'],
  ['4', 'Haferdrink', 3, '1'],
  ['5', 'Linsen', 35, '1'],
  ['6', 'Salz', null, '1'],
].map(([id, name, days, due_type]) => ({
  product: {
    ...product,
    id: String(id),
    name: String(name),
    due_type: String(due_type),
  },
  date:
    days === null
      ? '2999-12-31'
      : new Date(
          Date.parse(fixtureDay + 'T00:00:00Z') + Number(days) * 86400000,
        )
          .toISOString()
          .slice(0, 10),
}));
/** @type {import('../../src/lib/v03').TypedProduct[]} */
const products = [
  product,
  ...extra.map((e) => e.product),
  {
    ...product,
    id: '100',
    name: 'Mehltyp',
    no_own_stock: 1,
    cumulate_min_stock_amount_of_sub_products: 1,
    min_stock_amount: 0,
    qu_id_purchase: '2',
    qu_id_consume: '2',
  },
];
products.push(
  {
    ...product,
    id: '90',
    name: 'Erdbeersauce (Test)',
    qu_id_stock: '3',
    qu_id_purchase: '3',
    qu_id_consume: '3',
  },
  {
    ...product,
    id: '91',
    name: 'Dessertsauce (Test)',
    qu_id_stock: '1',
    qu_id_purchase: '1',
    qu_id_consume: '1',
    no_own_stock: 1,
    cumulate_min_stock_amount_of_sub_products: 1,
    min_stock_amount: 0,
  },
);
const amounts = new Map([
  ['1', 999],
  ...extra.map((e) => /** @type {[string,number]} */ ([e.product.id, 2])),
]);
/** @type {import('../../src/lib/types').Unit[]} */ const units = [
  { id: '1', name: 'Packung' },
  { id: '2', name: 'Gramm', name_plural: 'Gramm' },
  { id: '3', name: 'St\u00fcck' },
];
/** @type {(import('../../src/lib/types').Barcode & {id?:string})[]} */ const barcodes =
  [{ id: '1', product_id: '1', barcode: '12345678', qu_id: '1', amount: 1 }];
barcodes.push({
  id: '90',
  product_id: '90',
  barcode: 'RC2-count',
  qu_id: '3',
  amount: 1,
});
/** @type {(import('../../src/lib/types').Conversion & {id?:string})[]} */ const conversions =
  [
    { id: '1', product_id: '1', from_qu_id: '1', to_qu_id: '2', factor: 500 },
    { id: '2', product_id: '1', from_qu_id: '2', to_qu_id: '1', factor: 0.002 },
  ];
/** @type {import('../../src/lib/server/journal').NativeRow[]} */ let shoppingRows =
  [];
/** @type {{entity:string;name:string;type:string}[]} */ const fields = [
  {
    entity: 'shopping_list',
    name: 'grocyflow_v3_state',
    type: 'text-multi-line',
  },
];
let next = 200;
/** @param {string} id */ function date(id) {
  return id === '1'
    ? '2026-12-20'
    : extra.find((e) => e.product.id === id)?.date || '2999-12-31';
}
const mock = createServer(async (req, res) => {
  if (req.headers['grocy-api-key'] !== 'integration-key') {
    res.writeHead(401).end();
    return;
  }
  let text = '';
  for await (const chunk of req) text += chunk;
  const path = decodeURIComponent(req.url || '').split('?')[0];
  if (path.startsWith('/api/files/productpictures/')) {
    res
      .writeHead(200, { 'Content-Type': 'image/png' })
      .end(readFileSync('static/icon-192.png'));
    return;
  }
  const body = text ? JSON.parse(text) : {};
  const method = req.method || 'GET';
  let result;
  const object = path.match(
    /^\/api\/objects\/(products|shopping_list|quantity_units|quantity_unit_conversions|userfields|stock)\/(\d+)$/,
  );
  const uf = path.match(/^\/api\/userfields\/shopping_list\/(\d+)$/);
  if (object) {
    const [, entity, id] = object;
    const row =
      entity === 'products'
        ? products.find((p) => p.id === id)
        : entity === 'shopping_list'
          ? shoppingRows.find((r) => r.id === id)
          : entity === 'stock' && (amounts.get(id) || 0) > 0
            ? {
                id,
                product_id: id,
                stock_id: 'fixture-' + id,
                amount: String(amounts.get(id)),
                best_before_date: date(id),
                location_id: '1',
              }
            : null;
    if (method === 'DELETE' && entity === 'shopping_list') {
      shoppingRows = shoppingRows.filter((r) => r.id !== id);
      res.writeHead(204).end();
      return;
    }
    if (method === 'PUT' && row) {
      Object.assign(row, body);
      res.writeHead(204).end();
      return;
    }
    if (row) result = row;
  } else if (uf) {
    const row = shoppingRows.find((r) => r.id === uf[1]);
    if (row && method === 'PUT') {
      row.userfields = { ...row.userfields, ...body };
      res.writeHead(204).end();
      return;
    }
    if (row) result = row.userfields || {};
  } else if (path.startsWith('/api/stock/barcodes/external-lookup/'))
    result = null;
  else if (path === '/api/user/settings')
    result = { shopping_list_auto_add_below_min_stock_amount: false };
  else if (path === '/api/objects/shopping_lists')
    result = [{ id: '1', name: 'Fixture' }];
  else if (path === '/api/objects/userfields') {
    if (method === 'POST') {
      fields.push(body);
      result = { created_object_id: String(next++) };
    } else result = fields;
  } else if (path === '/api/objects/shopping_list') {
    if (method === 'POST') {
      const id = String(next++);
      shoppingRows.push({
        id,
        shopping_list_id: '1',
        product_id: null,
        amount: 0,
        done: 0,
        note: null,
        ...body,
      });
      result = { created_object_id: id };
    } else result = shoppingRows;
  } else if (path === '/api/objects/products') {
    if (method === 'POST') {
      const id = String(next++);
      products.push({ ...product, parent_product_id: null, ...body, id });
      amounts.set(id, 0);
      result = { created_object_id: id };
    } else result = products;
  } else if (path === '/api/objects/quantity_units') {
    if (method === 'POST') {
      const id = String(next++);
      units.push({ id, ...body });
      result = { created_object_id: id };
    } else result = units;
  } else if (path === '/api/objects/locations')
    result = [{ id: '1', name: 'Küche' }];
  else if (path === '/api/objects/product_barcodes') {
    if (method === 'POST') {
      barcodes.push({ id: String(next++), ...body });
      result = { created_object_id: String(next++) };
    } else result = barcodes;
  } else if (
    path === '/api/objects/quantity_unit_conversions' ||
    path === '/api/objects/quantity_unit_conversions_resolved'
  ) {
    if (method === 'POST') {
      conversions.push(
        { id: String(next++), ...body },
        {
          id: String(next++),
          ...body,
          from_qu_id: body.to_qu_id,
          to_qu_id: body.from_qu_id,
          factor: 1 / body.factor,
        },
      );
      result = { created_object_id: String(next++) };
    } else result = conversions;
  } else if (path === '/api/stock/volatile') {
    result = {
      missing_products: products
        .filter((p) => Number(p.no_own_stock) === 1)
        .map((p) => {
          let total = 0;
          for (const child of products.filter(
            (c) => String(c.parent_product_id) === p.id,
          )) {
            const f =
              child.qu_id_stock === p.qu_id_stock
                ? 1
                : Number(
                    conversions.find(
                      (c) =>
                        String(c.product_id) === child.id &&
                        c.from_qu_id === child.qu_id_stock &&
                        c.to_qu_id === p.qu_id_stock,
                    )?.factor || 1,
                  );
            total += (amounts.get(child.id) || 0) * f;
          }
          return {
            id: p.id,
            amount_missing: Math.max(
              0,
              Number(p.min_stock_amount || 0) - total,
            ),
            is_partly_in_stock: 0,
          };
        })
        .filter((p) => p.amount_missing > 0),
    };
  } else if (path === '/api/stock')
    result = products
      .filter((p) => (amounts.get(p.id) || 0) > 0 || p.id === '100')
      .map((p) => ({
        product_id: p.id,
        amount: amounts.get(p.id) || 1,
        best_before_date: date(p.id),
        product: p,
      }));
  else if (path === '/api/objects/stock')
    result = products
      .filter((p) => (amounts.get(p.id) || 0) > 0)
      .map((p) => ({
        id: p.id,
        product_id: p.id,
        stock_id: 'fixture-' + p.id,
        amount: String(amounts.get(p.id)),
        best_before_date: date(p.id),
        location_id: '1',
      }));
  else {
    const entry = path.match(/^\/api\/stock\/products\/(\d+)\/entries$/);
    const mutation = path.match(
      /^\/api\/stock\/products\/(\d+)\/(add|consume)$/,
    );
    const detail = path.match(/^\/api\/stock\/products\/(\d+)$/);
    const lookup = path.match(/^\/api\/stock\/products\/by-barcode\/(.+)$/);
    if (entry)
      result = [
        {
          id: entry[1],
          product_id: entry[1],
          amount: amounts.get(entry[1]) || 0,
          best_before_date: date(entry[1]),
          location_id: '1',
        },
      ];
    else if (mutation) {
      const old = amounts.get(mutation[1]) || 0;
      if (
        mutation[2] === 'consume' &&
        (old < body.amount ||
          (body.stock_entry_id &&
            body.stock_entry_id !== 'fixture-' + mutation[1]))
      ) {
        res.writeHead(400, { 'Content-Type': 'application/json' }).end('{}');
        return;
      }
      amounts.set(
        mutation[1],
        old + (mutation[2] === 'add' ? body.amount : -body.amount),
      );
      result = [
        {
          id: String(next++),
          product_id: mutation[1],
          amount: body.amount,
          transaction_type: mutation[2] === 'add' ? 'purchase' : 'consume',
          transaction_id: String(next++),
          stock_id: 'fixture-' + mutation[1],
          location_id: '1',
          best_before_date: date(mutation[1]),
        },
      ];
    } else if (detail || lookup) {
      const id =
        detail?.[1] ||
        barcodes.find((b) => b.barcode === lookup?.[1])?.product_id;
      const p = products.find((p) => p.id === id);
      if (p)
        result = {
          product: p,
          stock_amount: amounts.get(p.id) || 0,
          qu_conversion_factor_purchase_to_stock: p.id === '1' ? 500 : 1,
        };
    }
  }
  if (result === undefined) {
    res
      .writeHead(400, { 'Content-Type': 'application/json' })
      .end(
        JSON.stringify({ error_message: 'No product with barcode abc found' }),
      );
    return;
  }
  res
    .writeHead(200, { 'Content-Type': 'application/json' })
    .end(JSON.stringify(result));
});
mock.listen(4174, '127.0.0.1');
const app = spawn(process.execPath, ['build-rc3'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: '4173',
    HOST: '127.0.0.1',
    ORIGIN: 'http://localhost:4173',
    GROCY_URL: 'http://127.0.0.1:4174',
    GROCY_API_KEY: 'integration-key',
    GROCYFLOW_PASSWORD: 'test-household-password',
    GROCYFLOW_SESSION_SECRET: 'integration-secret-at-least-32-characters',
    GROCYFLOW_SHOPPING_LIST_ID: '1',
    GROCYFLOW_METADATA_SECRET:
      'integration-metadata-secret-at-least-32-characters',
    GROCYFLOW_EXCLUSIVE_WRITER: 'true',
  },
});
function close() {
  app.kill();
  mock.close();
}
process.on('SIGTERM', close);
process.on('SIGINT', close);
app.on('exit', () => {
  mock.close();
  process.exit();
});
