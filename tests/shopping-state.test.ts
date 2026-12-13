import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
vi.mock('$app/env/private', () => ({
  LOG_LEVEL: 'error',
  GROCYFLOW_TIMEZONE: 'Europe/Berlin',
  GROCYFLOW_METADATA_SECRET: 'rc3-state-unit-test-secret-at-least-32',
  GROCYFLOW_SHOPPING_LIST_ID: '1',
  GROCYFLOW_EXCLUSIVE_WRITER: 'true',
  GROCY_URL: 'http://grocy:80',
  GROCY_API_KEY: 'synthetic',
  GROCYFLOW_PASSWORD: 'synthetic',
  GROCYFLOW_SESSION_SECRET: 's'.repeat(32),
}));
import { readState, mutate, shoppingAction } from '../src/lib/server/shopping';
import {
  seal,
  STATE_FIELD,
  journal,
  type NativeRow,
} from '../src/lib/server/journal';
const key = 'rc3-state-unit-test-secret-at-least-32';
const demand = {
  v: 3,
  kind: 'demand',
  revision: 'r1',
  manual: 1,
  unknown: 0,
  expectedAmount: 1,
  expectedDone: 0,
  scope: { row: '2', list: '1', product: '10', unit: '4' },
};
const row: NativeRow = {
  id: '2',
  shopping_list_id: '1',
  product_id: '10',
  qu_id: '4',
  amount: 1,
  done: 0,
  note: 'GFS4_' + seal(demand, key),
  userfields: { unrelated: 'preserve', [STATE_FIELD]: 'frozen-legacy-state' },
};
describe('signed atomic shopping state and legacy compatibility', () => {
  it('prefers valid atomic state and never reads frozen legacy UF', () =>
    expect(readState(row)).toMatchObject({ manual: 1, revision: 'r1' }));
  it.each([
    'GFS4_',
    'GFS4_invalid',
    'GFS4_' + seal({ ...demand, scope: { ...demand.scope, row: '9' } }, key),
  ])('rejects damaged/misbound carrier %s', (note) =>
    expect(() => readState({ ...row, note })).toThrow(),
  );
  it.each([
    { id: '9' },
    { shopping_list_id: '9' },
    { product_id: '9' },
    { qu_id: '9' },
    { amount: 1.1 },
    { done: 1 },
  ])('rejects native projection changes %j', (change) =>
    expect(() => readState({ ...row, ...change })).toThrow(),
  );
  it('reads the exact signed RC2 UF/marker format', () => {
    const legacy = {
      ...row,
      note: 'GFR3_owned',
      userfields: {
        unrelated: 'preserve',
        [STATE_FIELD]: seal(
          {
            ...demand,
            expectedNote: 'GFR3_owned',
            scope: { row: '2', list: '1', product: '10' },
          },
          key,
        ),
      },
    };
    expect(readState(legacy)).toMatchObject({ manual: 1 });
    expect(legacy.userfields.unrelated).toBe('preserve');
  });
  it('never classifies unrelated native entries as owned', () =>
    expect(
      readState({ ...row, note: 'native entry', userfields: { other: 17 } }),
    ).toBeNull());
  it('rejects missing legacy metadata', () =>
    expect(() =>
      readState({ ...row, note: 'GFR3_owned', userfields: { other: 17 } }),
    ).toThrow());
});

it('rejects invalid input without schema creation or maintenance lock on a fresh install', async () => {
  const rows: NativeRow[] = [];
  const writes: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname.replace('/api/', '');
      const method = init.method || 'GET';
      let result: unknown = [];
      if (method !== 'GET') {
        writes.push(path);
        if (path === 'objects/shopping_list') {
          const row = JSON.parse(String(init.body));
          rows.push({ ...row, id: String(rows.length + 1) });
          result = { created_object_id: String(rows.length) };
        }
      } else if (path === 'objects/shopping_lists') result = [{ id: '1' }];
      else if (path === 'user/settings')
        result = { shopping_list_auto_add_below_min_stock_amount: false };
      else if (path === 'objects/shopping_list') result = rows;
      else if (path === 'stock/volatile') result = { missing_products: [] };
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  try {
    await expect(
      mutate(
        randomUUID(),
        'shopping',
        () => shoppingAction({ action: 'free', text: '' }),
        { action: 'free', text: '' },
      ),
    ).rejects.toThrow();
    expect(writes).toEqual(['objects/shopping_list', 'objects/shopping_list']);
    expect(journal(rows, key, '1').pending).toEqual([]);
    expect(rows.every((r) => r.note?.startsWith('GFJ3_'))).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});
