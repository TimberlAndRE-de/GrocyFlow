import { beforeEach, describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { IO, NativeRow } from '../src/lib/server/journal';
let j: typeof import('../src/lib/server/journal');
let rows: NativeRow[],
  stock: number,
  manual: number,
  nativeAmount: number,
  writes: number,
  stockCalls: number,
  manualCalls: number;
const key = 'journal-unit-test-secret-at-least-32';
let inject: { ordinal: number; after: boolean } | undefined;
const io: IO = async <T>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> => {
  if (method === 'GET') return structuredClone(rows) as T;
  writes++;
  const trigger = inject?.ordinal === writes;
  const after = inject?.after;
  if (trigger && !after)
    throw new DOMException('synthetic before commit', 'TimeoutError');
  let result: unknown;
  if (path === 'objects/shopping_list' && method === 'POST') {
    const row = body as NativeRow;
    rows.push({ ...structuredClone(row), id: String(rows.length + 1) });
    result = { created_object_id: String(rows.length) };
  } else if (path === 'stock/products/1/add') {
    stockCalls++;
    stock += 500;
    result = [
      { id: '1', product_id: '1', amount: 500, transaction_type: 'purchase' },
    ];
  } else if (path === 'userfields/shopping_list/7') {
    manualCalls++;
    manual = 0;
  } else if (path === 'objects/shopping_list/7') nativeAmount = 0;
  if (trigger && after)
    throw new DOMException('synthetic after commit', 'TimeoutError');
  return result as T;
};
beforeEach(async () => {
  vi.resetModules();
  j = await import('../src/lib/server/journal');
  rows = [];
  stock = 0;
  manual = 500;
  nativeAmount = 500;
  writes = 0;
  stockCalls = 0;
  manualCalls = 0;
  inject = undefined;
});
async function work() {
  await j.tracked(io, 'stock/products/1/add', 'POST', { amount: 500 });
  await j.tracked(io, 'userfields/shopping_list/7', 'PUT', {
    owned: 'absolute-target-zero',
  });
  await j.tracked(io, 'objects/shopping_list/7', 'PUT', { amount: 0 });
}
describe('durable mutation fault boundaries', () => {
  it.each(
    Array.from({ length: 11 }, (_, i) => i + 1).flatMap((ordinal) => [
      { ordinal, after: false },
      { ordinal, after: true },
    ]),
  )(
    'never replays stock/demand across $ordinal, after=$after',
    async (fault) => {
      inject = fault;
      const op = randomUUID();
      let rejected = false;
      try {
        await j.coordinated(io, key, '1', op, 'purchase', work);
      } catch (e) {
        expect(e).toBeInstanceOf(j.PendingMutation);
        rejected = true;
      }
      expect(stockCalls).toBeLessThanOrEqual(1);
      expect(manualCalls).toBeLessThanOrEqual(1);
      expect([0, 500]).toContain(stock);
      expect([0, 500]).toContain(manual);
      const state = j.journal(rows, key, '1');
      if (!rejected) {
        expect(stock).toBe(500);
        expect(manual).toBe(0);
        expect(nativeAmount).toBe(0);
        expect(state.pending).toHaveLength(0);
      } else if (state.pending.length) {
        vi.resetModules();
        const restart = await import('../src/lib/server/journal');
        const before = stockCalls;
        await expect(
          restart.coordinated(io, key, '1', randomUUID(), 'replay', work),
        ).rejects.toBeInstanceOf(restart.PendingMutation);
        expect(stockCalls).toBe(before);
      }
    },
  );
  it('serializes competing household clients', async () => {
    const trace: number[] = [];
    await Promise.all([
      j.serialize(async () => {
        trace.push(1);
        await new Promise((r) => setTimeout(r, 5));
        trace.push(2);
      }),
      j.serialize(async () => {
        trace.push(3);
        trace.push(4);
      }),
    ]);
    expect(trace).toEqual([1, 2, 3, 4]);
  });
  it('preserves unrelated rows and never accepts modified signed metadata', async () => {
    const unrelated: NativeRow = {
      id: '7',
      shopping_list_id: '1',
      product_id: null,
      amount: 3,
      done: 1,
      note: 'Existing native entry',
      userfields: { other: 17.5 },
    };
    rows.push(unrelated);
    await j.coordinated(io, key, '1', randomUUID(), 'noop', async () => {});
    expect(rows[0]).toEqual(unrelated);
    const entry = rows.find((r) => r.note?.startsWith(j.JOURNAL_PREFIX))!;
    entry.note =
      entry.note!.slice(0, -1) + (entry.note!.endsWith('0') ? '1' : '0');
    expect(() => j.journal(rows, key, '1')).toThrow();
  });
  it('does not store binary image contents in the recovery journal', async () => {
    await j.coordinated(io, key, '1', randomUUID(), 'image', () =>
      j.tracked(
        io,
        'files/productpictures/encoded',
        'PUT',
        new Uint8Array(100000),
        true,
      ),
    );
    const all = JSON.stringify(rows);
    expect(all.length).toBeLessThan(8000);
  });
  it('requires explicit maintenance repair and never writes stock while recording it', async () => {
    inject = { ordinal: 3, after: true };
    const op = randomUUID();
    await expect(
      j.coordinated(io, key, '1', op, 'purchase', work),
    ).rejects.toBeInstanceOf(j.PendingMutation);
    inject = undefined;
    vi.resetModules();
    const restart = await import('../src/lib/server/journal');
    const before = stockCalls;
    await restart.recordRepair(io, key, '1', op);
    expect(stockCalls).toBe(before);
    expect(restart.journal(rows, key, '1').pending).toHaveLength(0);
  });
});
