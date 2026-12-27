import pg from 'pg';
import { createMailKey } from '../../src/lib/server/mail-key.ts';
import { migrate } from '../../scripts/db-migrate.mts';
import {
  Identity,
  provisionAdmin,
  csrfFor,
  passwordHash,
} from '../../src/lib/server/identity.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { Database } from '../../src/lib/server/database/database.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
import { ShoppingEngine } from '../../src/lib/server/shopping/engine.ts';
if (process.env.GF_PG_DISPOSABLE !== '1' || !process.env.GF_TEST_RUNTIME_URL)
  throw Error('Isolated fixture required');
let database = new Database(process.env.GF_TEST_RUNTIME_URL, 4, {
    schemaVersion: 5,
  }),
  stock = new InventoryEngine(database);
const shopping = new ShoppingEngine(database);
const root = await mkdtemp(join(tmpdir(), 'grocyflow-m4-http-')),
  epoch = await stock.epoch();
const units = await database.read(
  'SELECT id::text,code FROM gf.quantity_units',
);
const g = units.find((u) => u.code === 'g')!.id;
const mini = (
  await database.read(
    "SELECT value#>>'{}' AS id FROM gf.application_settings WHERE key='scan_location_id'",
  )
)[0].id;
const cmd = (action: string, payload: unknown) => ({
  protocol: 1,
  commandId: randomUUID(),
  epoch,
  action,
  payload,
});
for (const code of ['0000000000024', '0000000000048']) {
  const draft = {
    name: code.endsWith('24')
      ? 'Browser known spaghetti'
      : 'Browser second product',
    stockUnitId: g,
    packageUnitId: g,
    packageAmount: '500',
    locationId: mini,
    ownerConfirmed: true,
  };
  await stock.execute(
    cmd('inventory.purchase', {
      barcode: code,
      draft,
      due: { date: null, kind: 'unknown' },
    }),
  );
  for (let i = 0; i < 30; i++)
    await stock.execute(
      cmd('inventory.purchase', {
        barcode: code,
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      }),
    );
}
const types = await shopping.types();
const type = types.find((t) => t.name === 'M4 Synthetic spaghetti')!;
// Dedicated browser-auto rule excludes no variants; the prior M4 rule already applies.
assert.ok(type);
await shopping.execute(
  cmd('shopping.text', { text: 'Browser synthetic checklist' }),
);
// Synthetic consumer metadata for the responsive OFF presentation regression.
await database.transaction(async (client) => {
  const product = (
    await client.query(
      "SELECT product_id::text FROM gf.barcodes WHERE code='0000000000048'",
    )
  ).rows[0];
  await client.query(
    'INSERT INTO gf.product_profile(product_id,metadata) VALUES($1,$2::jsonb) ON CONFLICT(product_id) DO UPDATE SET metadata=excluded.metadata',
    [
      product.product_id,
      JSON.stringify({
        source: 'https://world.openfoodfacts.org/product/synthetic',
        imageSource: null,
        brands: { state: 'value', value: 'Synthetische Testdaten' },
        ingredients: {
          state: 'value',
          value: 'Synthetisches Testprodukt. Keine Haushaltsdaten.',
        },
        allergens: { state: 'missing' },
        nutritionBasis: { state: 'value', value: '100g' },
        nutrition: {
          state: 'value',
          value: {
            'energy-kj_100g': 1480,
            'energy-kcal_100g': 350,
            fat_100g: 1.5,
            carbohydrates_100g: 70,
            sugars_100g: 2,
            proteins_100g: 12,
            salt_100g: 0,
          },
        },
        nutriscore: { state: 'value', value: 'b' },
      }),
    ],
  );
});
await database.close();
const migration = new pg.Client({
  connectionString: process.env.GF_TEST_MIGRATION_URL,
});
await migration.connect();
await migrate(process.env.GF_TEST_MIGRATION_URL!, 9);
await migration.query('SET ROLE gf_migration');
await provisionAdmin(migration, {
  username: 'synthetic-admin',
  displayName: 'Synthetic Admin',
  password: 'synthetic-m4-password',
});
await migration.query(
  "UPDATE gf.users SET must_change_password=false,temporary_expires_at=NULL WHERE username='synthetic-admin'",
);
await migration.query(
  "INSERT INTO gf.users(username,display_name,role,password_hash,must_change_password) VALUES('synthetic-user','Synthetic User','user',$1,false)",
  [await passwordHash('Synthetic user password')],
);
await migration.end();
database = new Database(process.env.GF_TEST_RUNTIME_URL!, 4, {
  schemaVersion: 9,
});
stock = new InventoryEngine(database);

await createMailKey(join(root, 'synthetic-mail-key.json'));
// Test-only local TLS sink: no external SMTP or production credentials.
const fixtureDocker = (args: string[]) => {
  const result = spawnSync(
    'docker',
    ['exec', process.env.GF_TEST_CONTAINER!, ...args],
    { encoding: 'utf8' },
  );
  if (result.status !== 0)
    throw Error('Synthetic SMTP certificate setup failed');
  return result.stdout;
};
fixtureDocker([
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
  '/tmp/ux-smtp-key.pem',
  '-out',
  '/tmp/ux-smtp-cert.pem',
]);
await writeFile(
  join(root, 'smtp-cert.pem'),
  fixtureDocker(['cat', '/tmp/ux-smtp-cert.pem']),
);
await writeFile(
  join(root, 'smtp-key.pem'),
  fixtureDocker(['cat', '/tmp/ux-smtp-key.pem']),
  { mode: 0o600 },
);
let output = '';
const app = spawn(
  process.execPath,
  ['--import', './tests/standalone/off-fixture.mjs', 'build/index.js'],
  {
    env: {
      ...process.env,
      PORT: '4273',
      HOST: '127.0.0.1',
      ORIGIN: 'http://localhost:4273',
      GF_DATABASE_URL: process.env.GF_TEST_RUNTIME_URL,
      GF_IMAGE_DIR: root,
      GF_MAIL_KEY_FILE: join(root, 'synthetic-mail-key.json'),
      GF_MAIL_CA_FILE: join(root, 'smtp-cert.pem'),
      GROCYFLOW_PASSWORD: 'synthetic-m4-password',
      GROCYFLOW_SESSION_SECRET:
        'synthetic-m4-session-secret-at-least-32-characters',
      LOG_LEVEL: 'debug',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
app.stdout.on('data', (d) => (output += String(d)));
app.stderr.on('data', (d) => (output += String(d)));
const base = 'http://localhost:4273';
let checks = 0;
async function check(name: string, work: () => Promise<void>) {
  await work();
  console.log(`ok M4 HTTP ${++checks} - ${name}`);
}
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(base + '/login')).ok) {
        ready = true;
        break;
      }
    } catch {
      /* Wait for the isolated application listener. */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) throw Error('Standalone startup failed: ' + output);
  let cookie = '',
    csrf = '',
    context = '';
  await check(
    'all data and image endpoints require authentication',
    async () => {
      for (const path of [
        '/api/standalone/stock',
        ...[
          'master',
          'preferences',
          'notifications',
          'about',
          'units',
          'diagnostics',
        ].map((action) => '/api/standalone/' + action),
        '/api/standalone/lookup?barcode=0000000000024',
        '/api/images/' + 'a'.repeat(64),
      ])
        assert.equal((await fetch(base + path)).status, 401);
    },
  );
  await check(
    'login keeps secure HttpOnly host-only cookie and origin validation',
    async () => {
      assert.equal(
        (
          await fetch(base + '/login', {
            method: 'POST',
            headers: { Origin: 'https://evil.invalid' },
            body: new URLSearchParams({ password: 'synthetic-m4-password' }),
          })
        ).status,
        403,
      );
      const page = await fetch(base + '/login');
      const loginCookie = page.headers
        .getSetCookie()
        .find((c) => c.startsWith('__Host-grocyflow-login='))!
        .split(';')[0];
      const loginCsrf = loginCookie.split('=')[1];
      const response = await fetch(base + '/login', {
        method: 'POST',
        headers: { Origin: base, Accept: 'text/html', Cookie: loginCookie },
        body: new URLSearchParams({
          username: 'synthetic-admin',
          csrf: loginCsrf,
          password: 'synthetic-m4-password',
        }),
        redirect: 'manual',
      });
      assert.equal(response.status, 303);
      const value = response.headers
        .getSetCookie()
        .find((c) => c.startsWith('__Host-grocyflow-v1='))!;
      assert.match(value, /HttpOnly/i);
      assert.match(value, /Secure/i);
      assert.match(value, /SameSite=Lax/i);
      cookie = value.split(';')[0];
      csrf = csrfFor(cookie.split('=')[1]);
      context = (await new Identity(database).session(cookie.split('=')[1]))!
        .context;
    },
  );
  async function api(path: string, body?: unknown) {
    return fetch(base + '/api/standalone/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Cookie: cookie,
        Origin: base,
        'X-CSRF-Token': csrf,
        'X-GrocyFlow-Context': context,
        'X-GrocyFlow-Protocol': '2',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  await check(
    'personal role, CSRF, context, receipt and cancellation isolation',
    async () => {
      const login = await new Identity(database).login(
        'synthetic-user',
        'Synthetic user password',
        '192.0.2.1',
        false,
      );
      assert.equal(login.status, 200);
      const actor = (await new Identity(database).session(login.token!))!;
      const headers = {
        Cookie: '__Host-grocyflow-v1=' + login.token,
        Origin: base,
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfFor(login.token!),
        'X-GrocyFlow-Context': actor.context,
        'X-GrocyFlow-Protocol': '2',
      };
      assert.equal(
        (await fetch(base + '/api/standalone/diagnostics', { headers })).status,
        403,
      );
      const c = cmd('inventory.purchase', {
        barcode: '0000000000024',
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      });
      assert.equal((await api('command', c)).status, 200);
      const ref = {
        protocol: 1,
        commandId: c.commandId,
        epoch: c.epoch,
        action: c.action,
      };
      for (const action of ['receipt', 'cancel'])
        assert.equal(
          (
            await fetch(base + '/api/standalone/' + action, {
              method: 'POST',
              headers,
              body: JSON.stringify(ref),
            })
          ).status,
          409,
        );
      assert.equal(
        (
          await fetch(base + '/api/standalone/command', {
            method: 'POST',
            headers: { ...headers, 'X-CSRF-Token': 'wrong' },
            body: JSON.stringify(c),
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(base + '/api/standalone/command', {
            method: 'POST',
            headers: { ...headers, 'X-GrocyFlow-Context': context },
            body: JSON.stringify(c),
          })
        ).status,
        409,
      );
      const pending = cmd('inventory.purchase', {
        barcode: '0000000000024',
        barcodeVersion: '1',
        due: { date: null, kind: 'unknown' },
      });
      const pendingRef = {
        protocol: 1,
        commandId: pending.commandId,
        epoch: pending.epoch,
        action: pending.action,
      };
      assert.equal((await api('cancel', pendingRef)).status, 200);
      assert.equal(
        (
          await fetch(base + '/api/standalone/cancel', {
            method: 'POST',
            headers,
            body: JSON.stringify(pendingRef),
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await fetch(base + '/api/standalone/command', {
            method: 'POST',
            headers,
            body: JSON.stringify(pending),
          })
        ).status,
        409,
      );
    },
  );
  await check(
    'CSRF, media type and streamed body limits remain enforced',
    async () => {
      assert.equal(
        (
          await fetch(base + '/api/standalone/command', {
            method: 'POST',
            headers: {
              Cookie: cookie,
              Origin: 'https://evil.invalid',
              'Content-Type': 'application/json',
            },
            body: '{}',
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(base + '/api/standalone/command', {
            method: 'POST',
            headers: {
              Cookie: cookie,
              Origin: base,
              'X-CSRF-Token': csrf,
              'X-GrocyFlow-Context': context,
              'X-GrocyFlow-Protocol': '2',
            },
            body: '{}',
          })
        ).status,
        415,
      );
      assert.equal(
        (await api('command', { junk: 'a'.repeat(40000) })).status,
        413,
      );
    },
  );
  await check(
    'known zero-stock products remain discoverable; no raw metadata or SQL in stock DTO',
    async () => {
      const r = await api('stock'),
        text = await r.text();
      assert.equal(r.status, 200);
      assert.ok(!text.includes('imageSource'));
      assert.ok(!text.includes('response_sha'));
      const known = await (await api('lookup?barcode=0000000000024')).json();
      assert.ok(known.known);
    },
  );
  await check(
    'unknown complete OFF evidence auto proposal uses an exact approved rule',
    async () => {
      const p = (await (await api('lookup?barcode=0000000000031')).json())
        .proposal;
      assert.equal(p.automatic, true);
      assert.equal(p.packageAmount, '500');
      assert.equal(p.suggestions[0].typeId, type.id);
      assert.equal(p.selectedTypeId, type.id);
    },
  );
  await check(
    'safe cancellation fences a late original HTTP mutation',
    async () => {
      const c = cmd('inventory.purchase', {
        barcode: '0000000000024',
        barcodeVersion: '1',
        locationId: mini,
        due: { date: null, kind: 'unknown' },
        scan: true,
      });
      const ref = { ...c };
      delete (ref as { payload?: unknown }).payload;
      assert.equal(
        (await (await api('cancel', ref)).json()).status,
        'cancelled',
      );
      assert.equal((await (await api('command', c)).json()).status, 'rejected');
      assert.equal(
        (await (await api('receipt', ref)).json()).status,
        'cancelled',
      );
    },
  );
  const report: Record<string, unknown> = {
    environment: `${process.platform} host / disposable PG18 Docker VM; synthetic OFF fixture. Not TIMBERHOME.`,
    operations: {},
  };
  const operations = report.operations as Record<string, unknown>;
  const unknownTimes: number[] = [],
    offTimes: number[] = [];
  await check(
    'M5 manual purchase, rollback, replay, facts, zero and concurrent binding',
    async () => {
      const due = { date: null, kind: 'unknown' };
      const create = (name: string) =>
        cmd('inventory.purchase', {
          manual: { amount: '125.25' },
          locationId: mini,
          due,
          draft: {
            name,
            stockUnitId: g,
            ownerConfirmed: true,
            type: { create: { name: name + ' type', unitId: g } },
          },
        });
      const execute = async (c: unknown) => {
        const response = await api('command', c);
        assert.equal(response.status, 200, await response.clone().text());
        return (await response.json()).receipt;
      };
      const a = create('M5 Apple'),
        b = create('M5 Berry');
      const [first, replay] = await Promise.all([execute(a), execute(a)]);
      assert.deepEqual(first, replay);
      const productId = first.productId;
      const admin = new pg.Client({
        connectionString: process.env.GF_TEST_ADMIN_URL,
      });
      await admin.connect();
      try {
        const count = async (sql: string, v: string) =>
          (await admin.query('SELECT count(*)::int AS n FROM gf.' + sql, [v]))
            .rows[0].n;
        for (const table of [
          'inventory_operations',
          'activity_groups',
          'idempotency_records',
        ])
          assert.equal(
            await count(table + ' WHERE command_id=$1', a.commandId),
            1,
          );
        assert.equal(
          await count(
            "notification_events WHERE facts->>'commandId'=$1 AND kind='stockChanged'",
            a.commandId,
          ),
          1,
        );
        assert.equal(await count('barcodes WHERE product_id=$1', productId), 0);
        const bad = create('M5 rollback');
        assert.ok(
          (
            await api('command', {
              ...bad,
              payload: {
                ...(bad.payload as object),
                locationId: '9223372036854775806',
              },
            })
          ).status >= 400,
        );
        assert.equal(await count('products WHERE name=$1', 'M5 rollback'), 0);
        assert.equal(
          await count('product_types WHERE name=$1', 'M5 rollback type'),
          0,
        );
        const read = async (id: string) =>
          (
            await admin.query(
              'SELECT p.version::text,p.type_id::text,t.version::text AS tv,(SELECT sum(remaining)::text FROM gf.stock_batches WHERE product_id=p.id) AS amount FROM gf.products p JOIN gf.product_types t ON t.id=p.type_id WHERE p.id=$1',
              [id],
            )
          ).rows[0];
        await execute(
          cmd('inventory.consume', {
            target: { kind: 'product', productId, unitId: g, amount: '125.25' },
          }),
        );
        const zero = await read(productId);
        assert.equal(Number(zero.amount), 0);
        await execute(
          cmd('inventory.purchase', {
            manual: { productId, version: zero.version, amount: '1.25' },
            locationId: mini,
            due: { date: '2035-10-10', kind: 'best_before' },
          }),
        );
        const next = await read(productId);
        assert.equal(Number(next.amount), 1.25);
        await execute(
          cmd('catalog.profile', {
            productId,
            version: next.version,
            overrides: { name: 'M5 Apple edited' },
          }),
        );
        assert.equal(
          await count('products WHERE name=$1', 'M5 Apple edited'),
          1,
        );
        const other = (await execute(b)).productId;
        function restored(label: string) {
          const target = 'm5_' + label;
          fixtureDocker([
            'pg_dump',
            '-U',
            'postgres',
            '-Fc',
            '-f',
            '/tmp/' + target + '.dump',
            'grocyflow_test',
          ]);
          fixtureDocker(['createdb', '-U', 'postgres', target]);
          fixtureDocker([
            'pg_restore',
            '-U',
            'postgres',
            '--exit-on-error',
            '-d',
            target,
            '/tmp/' + target + '.dump',
          ]);
          return fixtureDocker([
            'psql',
            '-U',
            'postgres',
            '-At',
            '-d',
            target,
            '-c',
            "SELECT p.name, (SELECT sum(remaining) FROM gf.stock_batches WHERE product_id=p.id), (SELECT count(*) FROM gf.barcodes WHERE product_id=p.id) FROM gf.products p WHERE p.name IN ('M5 Apple edited','M5 Berry') ORDER BY p.name",
          ])
            .trim()
            .split(/\r?\n/)
            .map((row) => row.split('|'));
        }
        const original = restored('before');
        assert.deepEqual(
          original.map((row) => row[2]),
          ['0', '0'],
        );

        const code = '04006381333931';
        const bind = async (id: string) =>
          cmd('catalog.profile', {
            productId: id,
            version: (await read(id)).version,
            bindBarcode: { code, unitId: g, amount: '2.5' },
          });
        const invalid = await bind(productId);
        for (const value of ['00000000', '4006381333932', '']) {
          const payload = invalid.payload as {
            bindBarcode: Record<string, unknown>;
          };
          assert.equal(
            (
              await api('command', {
                ...invalid,
                payload: {
                  ...payload,
                  bindBarcode: { ...payload.bindBarcode, code: value },
                },
              })
            ).status,
            409,
          );
        }
        const bindings = await Promise.all([bind(productId), bind(other)]);
        const responses = await Promise.all(
          bindings.map((c) => api('command', c)),
        );
        assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
        assert.equal((await read(productId)).amount, next.amount);
        const winner = responses[0].ok ? productId : other;
        const known = (await (await api('lookup?barcode=' + code)).json())
          .known;
        assert.equal(known.productId, winner);
        assert.equal(Number(known.packageAmount), 2.5);
        const restoredRows = restored('after');
        assert.deepEqual(
          restoredRows.map((row) => row.slice(0, 2)),
          original.map((row) => row.slice(0, 2)),
        );
        assert.equal(restoredRows[winner === productId ? 0 : 1][2], '1');
        const before = Number((await read(winner)).amount);
        await execute(
          cmd('inventory.purchase', {
            barcode: code,
            barcodeVersion: known.barcodeVersion,
            due,
          }),
        );
        assert.equal(Number((await read(winner)).amount), before + 2.5);
      } finally {
        await admin.end();
      }
    },
  );
  let imageProduct = '';
  for (let i = 0; i < 5; i++) {
    const code = '900000000000' + i,
      start = performance.now();
    const p = (await (await api('lookup?barcode=' + code)).json()).proposal;
    assert.equal(p.automatic, true);
    offTimes.push(p.offMs);
    const response = await api(
      'command',
      cmd('inventory.purchase', {
        barcode: code,
        draft: {
          name: p.name,
          stockUnitId: p.unitId,
          packageUnitId: p.unitId,
          packageAmount: p.packageAmount,
          locationId: mini,
          ownerConfirmed: true,
          type: {
            id: p.suggestions[0].typeId,
            version: p.suggestions[0].version,
          },
        },
        enrichmentToken: p.token,
        locationId: mini,
        due: { date: null, kind: 'unknown' },
        scan: true,
      }),
    );
    assert.equal(response.status, 200);
    imageProduct = (await response.json()).receipt.productId;
    unknownTimes.push(performance.now() - start);
  }
  unknownTimes.sort((a, b) => a - b);
  operations.unknown_purchase = {
    samples: 5,
    p50_ms: unknownTimes[2],
    p95_ms: unknownTimes[4],
    maximum_ms: unknownTimes[4],
    off_ms: offTimes,
    source:
      'Injected synthetic OFF; not real network latency. Rate limit remains active.',
  };
  const imageVersion = (await stock.lookup('9000000000004'))!.productVersion;
  const prepared = await api(
    'command',
    cmd('catalog.image', { productId: imageProduct, version: imageVersion }),
  );
  if (process.platform === 'win32') {
    assert.equal((await prepared.json()).status, 'rejected');
    operations.image = {
      unavailable:
        'Directory fsync fails closed on Windows; successful durable storage and delivery measured in Linux CI.',
    };
  } else {
    assert.equal(prepared.status, 200);
    const hash = (
        await database.read(
          'SELECT i.sha256 FROM gf.products p JOIN gf.product_images i ON i.id=p.image_id WHERE p.id=$1',
          [imageProduct],
        )
      )[0].sha256,
      times: number[] = [];
    for (let i = 0; i < 30; i++) {
      const start = performance.now(),
        response = await fetch(base + '/api/images/' + hash, {
          headers: { Cookie: cookie },
        });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'private, no-cache');
      await response.arrayBuffer();
      times.push(performance.now() - start);
    }
    assert.equal(
      (
        await fetch(base + '/api/images/' + hash, {
          headers: { Cookie: cookie, 'If-None-Match': '"' + hash + '"' },
        })
      ).status,
      304,
    );
    assert.equal(
      (
        await fetch(base + '/api/images/' + hash, {
          headers: { 'If-None-Match': '"' + hash + '"' },
        })
      ).status,
      401,
    );
    times.sort((a, b) => a - b);
    operations.image = {
      samples: 30,
      p50_ms: times[14],
      p95_ms: times[28],
      maximum_ms: times[29],
    };
  }
  for (const name of [
    'lookup',
    'purchase',
    'consume',
    'stock',
    'shopping',
    'checkbox',
  ]) {
    const times: number[] = [];
    for (let i = 0; i < 30; i++) {
      const path =
        name === 'lookup'
          ? 'lookup?barcode=0000000000024'
          : name === 'stock' || name === 'shopping'
            ? name
            : 'command';
      let body: unknown;
      if (name === 'purchase')
        body = cmd('inventory.purchase', {
          barcode: '0000000000024',
          barcodeVersion: '1',
          locationId: mini,
          due: { date: null, kind: 'unknown' },
          scan: true,
        });
      if (name === 'consume')
        body = cmd('inventory.consume', {
          target: {
            kind: 'barcode',
            barcode: '0000000000024',
            barcodeVersion: '1',
          },
          locationId: mini,
          scan: true,
        });
      if (name === 'checkbox') {
        const list = await (await api('shopping')).json();
        const row = list.items.find(
          (r: { text?: string }) => r.text === 'Browser synthetic checklist',
        );
        body = cmd('shopping.check', {
          entryId: row.id,
          version: row.version,
          done: !row.done,
        });
      }
      const start = performance.now(),
        response = await api(path, body);
      assert.equal(response.status, 200);
      await response.arrayBuffer();
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    operations[name] = {
      samples: times.length,
      p50_ms: times[14],
      p95_ms: times[28],
      maximum_ms: times[29],
    };
  }
  await mkdir('test-results', { recursive: true });
  await writeFile(
    'test-results/standalone-m4-http-performance.json',
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
  await check('M5 refresh diagnostics and unchanged product data', async () => {
    const matrix = ['not_found', 'rate_limited', 'timeout', 'error', 'found'];
    for (const [i, result] of matrix.entries()) {
      const code = '900000000000' + i;
      const productId = (await stock.lookup(code))!.productId;
      const snapshot = () =>
        database.read(
          'SELECT p.name,p.image_id,p.version,pf.metadata FROM gf.products p JOIN gf.product_profile pf ON pf.product_id=p.id WHERE p.id=$1',
          [productId],
        );
      const before = await snapshot();
      const response = await api('refresh', { productId });
      assert.equal(response.status, 200);
      const proposal = await response.json();
      assert.equal(
        !!proposal.warning,
        !['found', 'not_found'].includes(result),
      );
      assert.deepEqual(await snapshot(), before);
      const lines = output
        .split('\n')
        .filter(
          (line) =>
            line.includes('"off_result"') &&
            line.includes('"stage":"refresh"') &&
            line.includes(code),
        );
      assert.equal(lines.length, 1);
      const record = JSON.parse(lines[0]);
      assert.equal(record.off_result, result);
      assert.equal(record.status, [404, 429, undefined, 500, 200][i]);
      assert.ok(
        record.correlation_id &&
          record.duration_ms >= 0 &&
          record.product_id === productId &&
          record.upstream === 'open_food_facts',
      );
      assert.doesNotMatch(
        lines[0],
        /synthetic-private|https?:|headers|password|token/i,
      );
      console.log('M5 refresh', result, record.status ?? 'no-http-status');
    }
    assert.ok(output.includes('"barcode":"0000000000031"'));
  });
  const browser = spawn(
    process.execPath,
    [
      'node_modules/@playwright/test/cli.js',
      'test',
      '--config',
      'playwright.standalone.config.ts',
      ...(process.env.GF_BROWSER_GREP
        ? ['--grep', process.env.GF_BROWSER_GREP]
        : []),
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        GF_PG_DISPOSABLE: '1',
        GF_BROWSER_EPOCH: epoch,
        GF_BROWSER_SMTP_CERT: join(root, 'smtp-cert.pem'),
        GF_BROWSER_SMTP_KEY: join(root, 'smtp-key.pem'),
      },
    },
  );
  const [code] = await once(browser, 'exit');
  assert.equal(code, 0, 'Standalone browser regression');
  console.log(
    `${checks} M4 real HTTP security/cancellation cases and ${process.env.GF_BROWSER_GREP ? 'focused browser checks' : 'browser suite'} passed`,
  );
} catch (e) {
  console.error(output.slice(-8000));
  throw e;
} finally {
  app.kill();
  await once(app, 'exit').catch(() => {});
  await database.close();
  await rm(root, { recursive: true, force: true });
}
