import { describe, expect, it } from 'vitest';

// Source-backed fault models of Grocy 4.7.1's unconditional writes, not live API tests.
// These witnesses deliberately demonstrate unsafe interleavings. They are NOT a
// proposed shopping-list implementation, an integration stub, or a recovery system.
type Row = {
  id: number;
  list: number;
  product: number | null;
  done: boolean;
  amount: number;
  note: string;
  userfields: Record<string, number | string>;
};
const initial = (): Row => ({
  id: 7,
  list: 2,
  product: null,
  done: true,
  amount: 1,
  note: 'fixture',
  userfields: { grocyflow_manual: 500, unrelated: 'preserve' },
});
class UnconditionalRows {
  rows = new Map<number, Row>();
  constructor(rows: Row[] = [initial()]) {
    for (const row of rows) this.rows.set(row.id, structuredClone(row));
  }
  get(id: number) {
    return structuredClone(this.rows.get(id) ?? null);
  }
  put(id: number, patch: Partial<Row>) {
    const row = this.rows.get(id);
    if (!row) return 400;
    Object.assign(row, structuredClone(patch));
    return 204;
  }
  fields(id: number, patch: Row['userfields']) {
    const row = this.rows.get(id);
    if (!row) return 400;
    Object.assign(row.userfields, patch);
    return 204;
  }
  delete(id: number) {
    return this.rows.delete(id) ? 204 : 400;
  }
  clearDone(list: number) {
    for (const row of this.rows.values())
      if (row.list === list && row.done) this.rows.delete(row.id);
    return 204;
  }
}
function finishWitness(nativeUncheck: boolean, reread = false) {
  const api = new UnconditionalRows();
  const observed = [api.get(7)];
  const durableIntent = structuredClone(observed[0]);
  if (reread) observed.push(api.get(7));
  // Inject the native edit after the LAST preflight read, outside the app mutex.
  if (nativeUncheck) api.put(7, { done: false });
  const status = api.delete(7);
  return { observed, durableIntent, status, after: api.get(7) };
}
describe('v0.3 safety gate: native write interleavings', () => {
  it('cannot distinguish a valid finish from deleting a concurrently unchecked native row', () => {
    const ordinary = finishWitness(false);
    const lostNativeEdit = finishWitness(true);
    expect(lostNativeEdit).toEqual(ordinary);
    expect(lostNativeEdit).toMatchObject({ status: 204, after: null });
  });
  it('a final reread plus durable intent still leaves the read/delete race', () => {
    const ordinary = finishWitness(false, true);
    const lostNativeEdit = finishWitness(true, true);
    expect(lostNativeEdit.observed).toHaveLength(2);
    expect(lostNativeEdit).toEqual(ordinary);
  });
  it('namespacing preserves unrelated fields but does not prevent lost concurrent manual demand', () => {
    function run(nativeIncrease: boolean) {
      const api = new UnconditionalRows();
      const before = api.get(7)!;
      if (nativeIncrease) api.fields(7, { grocyflow_manual: 1000 });
      const status = api.fields(7, {
        grocyflow_manual: Number(before.userfields.grocyflow_manual) - 500,
      });
      return { before, status, after: api.get(7) };
    }
    expect(run(true)).toEqual(run(false));
    expect(run(true).after?.userfields).toEqual({
      grocyflow_manual: 0,
      unrelated: 'preserve',
    });
    // With the external increase preserved, 1000 - 500 would leave 500, not 0.
  });
  it('native done-only clear cannot select only managed free text while preserving product/unclassified rows', () => {
    const api = new UnconditionalRows([
      initial(),
      {
        ...initial(),
        id: 8,
        product: 10,
        userfields: { grocyflow_manual: 500 },
      },
      { ...initial(), id: 9, userfields: {} },
      { ...initial(), id: 10, done: false },
      { ...initial(), id: 11, list: 3 },
    ]);
    expect(api.clearDone(2)).toBe(204);
    expect(api.get(7)).toBeNull();
    expect(api.get(8)).toBeNull(); // unresolved product demand would also be deleted
    expect(api.get(9)).toBeNull(); // unclassified native checked row would also be deleted
    expect(api.get(10)).not.toBeNull();
    expect(api.get(11)).not.toBeNull();
  });
});
