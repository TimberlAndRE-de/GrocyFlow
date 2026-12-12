import type { IO, NativeRow } from '../../src/lib/server/journal.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const base = process.env.GROCY_TEST_URL || 'http://127.0.0.1:4184';
const url = new URL(base);
if (
  process.env.GROCY_TEST_DISPOSABLE !== '1' ||
  !['127.0.0.1', 'localhost'].includes(url.hostname) ||
  url.protocol !== 'http:' ||
  url.port !== '4184'
)
  throw Error('Explicit disposable loopback Grocy required.');
const key = process.env.GROCY_TEST_KEY || 'fixture-only-v03-key';
async function io<T = unknown>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const r = await fetch(base + '/api/' + path, {
    method,
    headers: { 'GROCY-API-KEY': key, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok)
    throw Error(
      'Fixture API rejected ' + method + ' ' + path + ' (' + r.status + ')',
    );
  return r.status === 204 ? (undefined as T) : r.json();
}
const secret = 'disposable-journal-secret-at-least-32-characters';
const fresh = () =>
  import('../../src/lib/server/journal.ts?fresh=' + randomUUID()) as Promise<
    typeof import('../../src/lib/server/journal')
  >;
const info = await io<{ grocy_version: { Version: string } }>('system/info');
assert.equal(info.grocy_version.Version, '4.7.1');
const { created_object_id: listId } = await io<{ created_object_id: string }>(
  'objects/shopping_lists',
  'POST',
  { name: 'GrocyFlow disposable ' + randomUUID() },
);
const list = String(listId);
const rows = () =>
  io<NativeRow[]>(
    'objects/shopping_list?query%5B%5D=shopping_list_id%3D' + list,
  );
let passed = 0;
try {
  let j = await fresh();
  const op = randomUUID();
  let row: { created_object_id: string } | undefined;
  await j.coordinated(io, secret, list, op, 'free', async () => {
    row = await j.tracked<{ created_object_id: string }>(
      io,
      'objects/shopping_list',
      'POST',
      {
        shopping_list_id: list,
        amount: 1,
        note: 'synthetic free text',
        product_id: null,
      },
    );
  });
  assert.equal(j.journal(await rows(), secret, list).pending.length, 0);
  assert.equal(j.journal(await rows(), secret, list).groups.get(op)!.length, 4);
  passed++;
  const units = await io<{ id: string }[]>('objects/quantity_units'),
    locations = await io<{ id: string }[]>('objects/locations');
  const unit = String(units[0].id),
    location = String(locations[0].id);
  const product = await io<{ created_object_id: string }>(
    'objects/products',
    'POST',
    {
      name: 'GF disposable recovery ' + randomUUID(),
      location_id: location,
      qu_id_stock: unit,
      qu_id_purchase: unit,
      qu_id_consume: unit,
      qu_id_price: unit,
    },
  );
  let writes = 0;
  const lost: IO = async <T,>(
    path: string,
    method = 'GET',
    body?: unknown,
  ): Promise<T> => {
    const result = await io<T>(path, method, body);
    if (path === 'stock/products/' + product.created_object_id + '/add') {
      writes++;
      throw new DOMException('synthetic response lost', 'TimeoutError');
    }
    return result;
  };
  const stockOp = randomUUID();
  await assert.rejects(
    j.coordinated(lost, secret, list, stockOp, 'purchase', () =>
      j.tracked(
        lost,
        'stock/products/' + product.created_object_id + '/add',
        'POST',
        { amount: 1, best_before_date: '2999-12-31', location_id: location },
      ),
    ),
    j.PendingMutation,
  );
  assert.equal(writes, 1);
  assert.equal(
    Number(
      (
        await io<{ stock_amount: number }>(
          'stock/products/' + product.created_object_id,
        )
      ).stock_amount,
    ),
    1,
  );
  j = await fresh();
  assert.ok(j.journal(await rows(), secret, list).pending.includes(stockOp));
  await assert.rejects(
    j.coordinated(io, secret, list, randomUUID(), 'duplicate', async () => {
      throw Error('must never enter');
    }),
    j.PendingMutation,
  );
  assert.equal(
    Number(
      (
        await io<{ stock_amount: number }>(
          'stock/products/' + product.created_object_id,
        )
      ).stock_amount,
    ),
    1,
  );
  passed++;
  // Explicit maintenance acknowledgement after inspecting the real fixture stock.
  await j.recordRepair(io, secret, list, stockOp);
  assert.equal(j.journal(await rows(), secret, list).pending.length, 0);
  passed++;
  const fields =
    await io<{ name: string; entity: string }[]>('objects/userfields');
  for (const [name, type] of [
    [j.STATE_FIELD, 'text-multi-line'],
    ['fixture_unrelated_v03', 'number-decimal'],
  ])
    if (!fields.some((f) => f.entity === 'shopping_list' && f.name === name))
      await io('objects/userfields', 'POST', {
        entity: 'shopping_list',
        name,
        caption: name,
        type,
      });
  assert.ok(row);
  const itemId = String(row.created_object_id);
  await io('userfields/shopping_list/' + itemId, 'PUT', {
    fixture_unrelated_v03: 17.5,
    [j.STATE_FIELD]: j.seal({ manual: 500 }, secret),
  });
  const ufOp = randomUUID();
  const lostUF: IO = async <T,>(
    path: string,
    method = 'GET',
    body?: unknown,
  ): Promise<T> => {
    const result = await io<T>(path, method, body);
    if (method === 'PUT')
      throw new DOMException('synthetic response lost', 'TimeoutError');
    return result;
  };
  await assert.rejects(
    j.coordinated(lostUF, secret, list, ufOp, 'demand', () =>
      j.tracked(lostUF, 'userfields/shopping_list/' + itemId, 'PUT', {
        [j.STATE_FIELD]: j.seal({ manual: 0 }, secret),
      }),
    ),
    j.PendingMutation,
  );
  const values = await io<Record<string, string>>(
    'userfields/shopping_list/' + itemId,
  );
  assert.equal(Number(values.fixture_unrelated_v03), 17.5);
  assert.deepEqual(j.unseal(values[j.STATE_FIELD], secret), { manual: 0 });
  j = await fresh();
  assert.ok(j.journal(await rows(), secret, list).pending.includes(ufOp));
  await j.recordRepair(io, secret, list, ufOp);
  passed++;
  // An initial journal POST delayed across restart cannot overwrite a newer operation.
  const oldOp = randomUUID();
  let delayed: unknown;
  const delay: IO = async <T,>(
    path: string,
    method = 'GET',
    body?: unknown,
  ): Promise<T> => {
    if (method === 'POST' && path === 'objects/shopping_list') {
      delayed = body;
      throw new DOMException('synthetic delayed intent', 'TimeoutError');
    }
    return io<T>(path, method, body);
  };
  await assert.rejects(
    j.coordinated(delay, secret, list, oldOp, 'delayed', async () => {}),
    j.PendingMutation,
  );
  j = await fresh();
  const newOp = randomUUID();
  await j.coordinated(io, secret, list, newOp, 'new', async () => {});
  await io('objects/shopping_list', 'POST', delayed);
  const state = j.journal(await rows(), secret, list);
  assert.ok(state.pending.includes(oldOp));
  assert.equal(state.groups.get(newOp)!.at(-1)!.event.phase, 'complete');
  await j.recordRepair(io, secret, list, oldOp);
  passed++;
  const validRows = await rows();
  const modified = structuredClone(validRows);
  const target = modified.find((r) => r.note?.startsWith(j.JOURNAL_PREFIX));
  assert.ok(target?.note);
  target.note =
    target.note.slice(0, -1) + (target.note.endsWith('0') ? '1' : '0');
  assert.throws(() => j.journal(modified, secret, list));
  passed++;
  const businessBefore = (await rows()).filter(
    (r) => !r.note?.startsWith(j.JOURNAL_PREFIX),
  );
  const maintenanceEnv = {
    ...process.env,
    NODE_ENV: 'test',
    GROCY_URL: base,
    GROCY_API_KEY: key,
    GROCYFLOW_METADATA_SECRET: secret,
    GROCYFLOW_SHOPPING_LIST_ID: list,
  };
  const audit = JSON.parse(
    execFileSync(
      process.execPath,
      ['scripts/recover-operation.mjs', '--audit'],
      { env: maintenanceEnv, encoding: 'utf8' },
    ),
  );
  assert.deepEqual(audit.pending, []);
  const archived = JSON.parse(
    execFileSync(
      process.execPath,
      [
        'scripts/recover-operation.mjs',
        '--archive-completed',
        '--acknowledge-server-stopped',
        '--acknowledge-backend-quiesced',
        '--acknowledge-backup',
      ],
      { env: maintenanceEnv, encoding: 'utf8' },
    ),
  );
  assert.ok(archived.archivedEvents > 0);
  assert.deepEqual(
    (await rows()).filter((r) => !r.note?.startsWith(j.JOURNAL_PREFIX)),
    businessBefore,
  );
  assert.equal(
    (await rows()).some((r) => r.note?.startsWith(j.JOURNAL_PREFIX)),
    false,
  );
  assert.ok((await rows()).some((r) => String(r.id) === itemId));
  assert.equal(
    Number(
      (await io<Record<string, string>>('userfields/shopping_list/' + itemId))
        .fixture_unrelated_v03,
    ),
    17.5,
  );
  assert.equal(
    Number(
      (
        await io<{ stock_amount: number }>(
          'stock/products/' + product.created_object_id,
        )
      ).stock_amount,
    ),
    1,
  );
  passed++;
  console.log(
    JSON.stringify({
      grocy: info.grocy_version.Version,
      recovery_checks: passed,
      result: 'passed',
      image: 'lscr.io/linuxserver/grocy:4.7.1',
      production_access: false,
    }),
  );
} finally {
  for (const r of await rows())
    await io('objects/shopping_list/' + r.id, 'DELETE');
  await io('objects/shopping_lists/' + list, 'DELETE');
}
