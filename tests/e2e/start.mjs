import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
const product = {
  id: '1',
  name: 'Mehl',
  due_type: '1',
  location_id: '1',
  qu_id_stock: '2',
  qu_id_purchase: '1',
  qu_id_consume: '1',
};
let amount = 999;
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
  product: { ...product, id, name, due_type },
  date:
    days === null
      ? '2999-12-31'
      : new Date(
          Date.parse(fixtureDay + 'T00:00:00Z') + Number(days) * 86400000,
        )
          .toISOString()
          .slice(0, 10),
}));
const mock = createServer(async (req, res) => {
  if (req.headers['grocy-api-key'] !== 'integration-key') {
    res.writeHead(401).end();
    return;
  }
  let text = '';
  for await (const chunk of req) text += chunk;
  const path = decodeURIComponent(req.url || '');
  const body = text ? JSON.parse(text) : {};
  let result;
  if (path === '/api/stock')
    result =
      amount > 0
        ? [
            {
              product_id: '1',
              amount,
              best_before_date: '2026-12-20',
              product,
            },
            ...extra.map((e) => ({
              product_id: e.product.id,
              amount: 2,
              best_before_date: e.date,
              product: e.product,
            })),
          ]
        : [];
  else if (path.startsWith('/api/objects/stock?'))
    result = [
      {
        id: '1',
        product_id: '1',
        amount,
        best_before_date: '2026-12-20',
        location_id: '1',
      },
      ...extra.map((e) => ({
        id: e.product.id,
        product_id: e.product.id,
        amount: '2',
        best_before_date: e.date,
        location_id: '1',
      })),
    ];
  else if (path === '/api/objects/quantity_units')
    result = [
      { id: '1', name: 'Packung' },
      { id: '2', name: 'Gramm', name_plural: 'Gramm' },
    ];
  else if (path === '/api/objects/locations')
    result = [{ id: '1', name: 'Küche' }];
  else if (path === '/api/objects/product_barcodes')
    result = [{ product_id: '1', barcode: '12345678', qu_id: '1', amount: 1 }];
  else if (path === '/api/objects/quantity_unit_conversions') result = [];
  else if (path === '/api/stock/products/1/entries')
    result = [
      { id: '1', amount, best_before_date: '2026-12-20', location_id: '1' },
    ];
  else if (path === '/api/stock/products/1/add') {
    amount += body.amount;
    result = {};
  } else if (path === '/api/stock/products/1/consume') {
    if (amount < body.amount) {
      res.writeHead(400, { 'Content-Type': 'application/json' }).end('{}');
      return;
    }
    amount -= body.amount;
    result = {};
  } else if (
    path === '/api/stock/products/1' ||
    path === '/api/stock/products/by-barcode/12345678'
  )
    result = {
      product,
      stock_amount: amount,
      qu_conversion_factor_purchase_to_stock: 500,
    };
  else {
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
const app = spawn(process.execPath, ['build'], {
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
