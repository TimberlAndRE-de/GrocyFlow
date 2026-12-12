import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  quantityEqual,
  nativeShortage,
  allocation,
  parentFactor,
  receiptAmount,
  type TypedProduct,
} from '../src/lib/v03';
import type { IO, NativeRow } from '../src/lib/server/journal';
const key = 'rc3-tests-metadata-key-at-least-32-characters';
let j: typeof import('../src/lib/server/journal');
beforeEach(async () => {
  vi.resetModules();
  j = await import('../src/lib/server/journal');
});
describe('Grocy decimal precision', () => {
  it.each([750, 333, 1])(
    'accepts native rounded reciprocal for %s g without phantom demand',
    (size) => {
      const factor = Number((1 / size).toPrecision(14));
      const child = { id: '1', qu_id_stock: 'g' } as TypedProduct;
      const parent = {
        id: '2',
        qu_id_stock: 'pack',
        no_own_stock: 1,
        cumulate_min_stock_amount_of_sub_products: 1,
      } as TypedProduct;
      const f = parentFactor(child, parent, [
        { product_id: '1', from_qu_id: 'g', to_qu_id: 'pack', factor },
        {
          product_id: '1',
          from_qu_id: 'pack',
          to_qu_id: 'g',
          factor: 1 / factor,
        },
      ]);
      expect(quantityEqual(f, 1 / size)).toBe(true);
      expect(allocation(0, 1, 0, size * f).manual).toBe(0);
      expect(
        receiptAmount(
          [
            {
              id: '1',
              product_id: '1',
              amount: size * f,
              transaction_type: 'purchase',
            },
          ],
          '1',
          1,
          'purchase',
        ),
      ).toBeCloseTo(1);
    },
  );
  it.each([
    [NaN, 1],
    [Infinity, Infinity],
    [1, 1.00001],
    [1e-9, 1.001e-9],
    [1 / 750, 1 / 749],
    [0, 1e-10],
  ])('rejects material/nonfinite %s / %s', (a, b) =>
    expect(quantityEqual(a, b)).toBe(false),
  );
});
describe('compact durable mutation protocol', () => {
  it.each(
    Array.from({ length: 5 }, (_, i) => i + 1).flatMap((ordinal) => [
      { ordinal, after: false },
      { ordinal, after: true },
    ]),
  )('never replays across boundary $ordinal after=$after', async (fault) => {
    const rows: NativeRow[] = [];
    let writes = 0,
      stockCalls = 0,
      demandCalls = 0;
    const io: IO = async <T>(
      path: string,
      method = 'GET',
      body?: unknown,
    ): Promise<T> => {
      if (method === 'GET') return structuredClone(rows) as T;
      writes++;
      const trigger = writes === fault.ordinal;
      if (trigger && !fault.after) throw Error('before commit');
      let result: unknown;
      if (path === 'objects/shopping_list' && method === 'POST') {
        rows.push({ ...(body as NativeRow), id: String(rows.length + 1) });
        result = { created_object_id: String(rows.length) };
      } else if (path.endsWith('/add')) {
        stockCalls++;
        result = [
          { id: '1', product_id: '1', amount: 1, transaction_type: 'purchase' },
        ];
      } else demandCalls++;
      if (trigger && fault.after) throw Error('lost response');
      return result as T;
    };
    const work = async () => {
      await j.tracked(io, 'stock/products/1/add', 'POST', { amount: 1 });
      await j.tracked(io, 'objects/shopping_list/99', 'PUT', { amount: 0 });
      await j.tracked(io, 'objects/products/2', 'PUT', { min_stock_amount: 1 });
    };
    let failed = false;
    try {
      await j.coordinated(io, key, '1', randomUUID(), 'purchase', work, {
        purpose: 'regression',
      });
    } catch {
      failed = true;
    }
    expect(stockCalls).toBeLessThanOrEqual(1);
    expect(demandCalls).toBeLessThanOrEqual(2);
    const state = j.journal(rows, key, '1');
    if (!failed) {
      expect(stockCalls).toBe(1);
      expect(state.pending).toEqual([]);
    } else if (state.pending.length) {
      vi.resetModules();
      const restart = await import('../src/lib/server/journal');
      await expect(
        restart.coordinated(io, key, '1', randomUUID(), 'purchase', work, {}),
      ).rejects.toBeInstanceOf(restart.PendingMutation);
    }
  });
  it('does not append a second terminal after an ambiguous no-op terminal', async () => {
    const rows: NativeRow[] = [];
    let posts = 0;
    let delayed: NativeRow | undefined;
    const io: IO = async <T>(
      _path: string,
      method = 'GET',
      body?: unknown,
    ): Promise<T> => {
      if (method === 'GET') return structuredClone(rows) as T;
      posts++;
      if (posts === 2) {
        delayed = { ...(body as NativeRow), id: '2' };
        throw Error('delayed terminal');
      }
      rows.push({ ...(body as NativeRow), id: String(posts) });
      return { created_object_id: String(posts) } as T;
    };
    await expect(
      j.coordinated(
        io,
        key,
        '1',
        randomUUID(),
        'empty-finish',
        async () => {},
        {},
      ),
    ).rejects.toBeInstanceOf(j.PendingMutation);
    expect(posts).toBe(2);
    rows.push(delayed!);
    expect(j.journal(rows, key, '1').pending).toEqual([]);
    await expect(
      j.coordinated(io, key, '1', randomUUID(), 'next', async () => {}, {}),
    ).rejects.toBeInstanceOf(j.PendingMutation);
  });
  it('reduces a signed row mutation to start + native PUT + terminal', async () => {
    const rows: NativeRow[] = [];
    const methods: string[] = [];
    const io: IO = async <T>(
      _path: string,
      method = 'GET',
      body?: unknown,
    ): Promise<T> => {
      if (method === 'GET') return structuredClone(rows) as T;
      methods.push(method);
      if (method === 'POST')
        rows.push({ ...(body as NativeRow), id: String(rows.length + 1) });
      return {} as T;
    };
    await j.coordinated(
      io,
      key,
      '1',
      randomUUID(),
      'shopping',
      () =>
        j.tracked(io, 'objects/shopping_list/99', 'PUT', {
          done: 1,
          note: 'signed target',
        }),
      { action: 'check' },
    );
    expect(methods).toEqual(['POST', 'PUT', 'POST']);
    expect(j.journal(rows, key, '1').pending).toEqual([]);
  });
});

describe('verified native minimum-stock rounding', () => {
  it('suppresses actual Grocy 750g phantom shortage only relative to the native declared minimum', () => {
    expect(nativeShortage(2.5091040356528538e-14, 1)).toBe(0);
    expect(nativeShortage(0.25, 1)).toBe(0.25);
    expect(nativeShortage(2.5e-14, 1e-10)).toBe(2.5e-14);
    expect(nativeShortage(2.5e-14, 0)).toBe(2.5e-14);
    expect(nativeShortage(1, 1)).toBe(1);
  });
});

it('never erases an entire tiny shortage or separate tiny manual demand', () => {
  expect(nativeShortage(1e-20, 1e-20)).toBe(1e-20);
  expect(nativeShortage(2e-20, 1e-20)).toBe(2e-20);
  expect(quantityEqual(0, 1e-20)).toBe(false);
  expect(quantityEqual(1e-20, 2e-20)).toBe(false);
  expect(allocation(1, 1e-20, 0, 1).manual).toBe(1e-20);
});
