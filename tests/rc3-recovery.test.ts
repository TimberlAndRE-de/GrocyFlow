import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { IO, NativeRow } from '../src/lib/server/journal';
let j: typeof import('../src/lib/server/journal');
const key = 'rc3-recovery-unit-secret-at-least-32';
beforeEach(async () => {
  vi.resetModules();
  j = await import('../src/lib/server/journal');
});
describe('risk-based completion and bounded compatibility', () => {
  it.each([
    'conversion-only',
    'stock-issued',
    'other-write',
    'unknown-conversion',
  ])(
    'only completes explicitly verified settled pre-stock partial: %s',
    async (scenario) => {
      const rows: NativeRow[] = [];
      let stockCalls = 0;
      const io: IO = async <T>(
        path: string,
        method = 'GET',
        body?: unknown,
      ): Promise<T> => {
        if (method === 'GET') return structuredClone(rows) as T;
        if (path === 'objects/shopping_list' && method === 'POST') {
          rows.push({ ...(body as NativeRow), id: String(rows.length + 1) });
          return { created_object_id: String(rows.length) } as T;
        }
        if (path.endsWith('/add')) {
          stockCalls++;
          return [
            {
              id: '1',
              product_id: '1',
              amount: 1,
              transaction_type: 'purchase',
            },
          ] as T;
        }
        if (
          scenario === 'unknown-conversion' &&
          path === 'objects/quantity_unit_conversions'
        )
          throw Error('response lost');
        return { created_object_id: '99' } as T;
      };
      const result = j.coordinated(
        io,
        key,
        '1',
        randomUUID(),
        'assign',
        async () => {
          if (scenario === 'stock-issued')
            await j.tracked(io, 'stock/products/1/add', 'POST', { amount: 1 });
          if (scenario === 'other-write')
            await j.tracked(io, 'objects/products/2', 'PUT', {
              name: 'changed',
            });
          try {
            await j.tracked(io, 'objects/quantity_unit_conversions', 'POST', {
              factor: 1 / 750,
            });
          } catch {
            /* Explicit verifier cannot override an unresolved transport flag. */
          }
          throw new j.VerifiedPreStockPartial(
            'independent intended-effect verification succeeded',
          );
        },
        { factor: 1 / 750 },
      );
      if (scenario === 'conversion-only') {
        await expect(result).rejects.toBeInstanceOf(j.VerifiedPreStockPartial);
        expect(j.journal(rows, key, '1').pending).toEqual([]);
        await j.coordinated(
          io,
          key,
          '1',
          randomUUID(),
          'next',
          async () => {},
          {},
        );
      } else {
        await expect(result).rejects.toBeInstanceOf(j.PendingMutation);
        expect(j.journal(rows, key, '1').pending).toHaveLength(1);
      }
      expect(stockCalls).toBe(scenario === 'stock-issued' ? 1 : 0);
    },
  );
  it('flushes acknowledged receipts before a terminal exceeds native note bounds', async () => {
    const rows: NativeRow[] = [];
    let business = 0;
    const io: IO = async <T>(
      path: string,
      method = 'GET',
      body?: unknown,
    ): Promise<T> => {
      if (method === 'GET') return structuredClone(rows) as T;
      if (path === 'objects/shopping_list' && method === 'POST') {
        const row = body as NativeRow;
        expect(row.note!.length).toBeLessThan(64000);
        rows.push({ ...row, id: String(rows.length + 1) });
        return {} as T;
      }
      business++;
      return { created_object_id: String(business) } as T;
    };
    await j.coordinated(
      io,
      key,
      '1',
      randomUUID(),
      'large-operation',
      async () => {
        for (let i = 0; i < 500; i++)
          await j.tracked(io, 'objects/products/' + String(i + 1), 'PUT', {
            name: 'target',
          });
      },
      {},
    );
    expect(business).toBe(500);
    expect(rows.length).toBeGreaterThan(2);
    expect(rows.length).toBeLessThan(8);
    expect(j.journal(rows, key, '1').pending).toEqual([]);
  });
  it('accepts completed RC1/RC2 event chains alongside compact chains', async () => {
    const rows: NativeRow[] = [];
    const io: IO = async <T>(
      path: string,
      method = 'GET',
      body?: unknown,
    ): Promise<T> => {
      if (method === 'GET') return structuredClone(rows) as T;
      if (path === 'objects/shopping_list' && method === 'POST')
        rows.push({ ...(body as NativeRow), id: String(rows.length + 1) });
      return {} as T;
    };
    await j.coordinated(io, key, '1', randomUUID(), 'legacy', () =>
      j.tracked(io, 'objects/products/1', 'PUT', { min_stock_amount: 1 }),
    );
    await j.coordinated(
      io,
      key,
      '1',
      randomUUID(),
      'compact',
      () => j.tracked(io, 'objects/products/1', 'PUT', { min_stock_amount: 2 }),
      {},
    );
    const state = j.journal(rows, key, '1');
    expect(state.groups.size).toBe(2);
    expect(state.pending).toEqual([]);
    expect(
      [...state.groups.values()].map((g) => g.map((e) => e.event.phase)),
    ).toEqual([
      ['start', 'intent', 'confirmed', 'complete'],
      ['start', 'complete'],
    ]);
  });
});
