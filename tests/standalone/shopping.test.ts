import { it, expect, describe } from 'vitest';
import { Quantity as Q } from '../../src/lib/standalone/quantity';
import { allocation } from '../../src/lib/server/shopping/domain';
import { normalizeShopping } from '../../src/lib/server/shopping/contract';
describe('M3 exact allocation', () => {
  it.each([
    ['1000', '100', '2', '250', '100', '2'],
    ['250', '100', '2', '250', '100', '2'],
    ['250', '100', '2', '300', '50', '2'],
    ['250', '100', '2', '750', '0', '2'],
    ['0', '100', '2', '100', '0', '2'],
    ['0', '0', '2', '750', '0', '1'],
    ['0', '0', '0', '750', '0', '0'],
    ['0', '0', '1', '333', '0', '0'],
  ])(
    'allocates A=%s M=%s P=%s q=%s exactly',
    (a, m, p, q, wanted, packages) => {
      const r = allocation(Q.decimal(a), Q.decimal(m), BigInt(p), Q.decimal(q));
      expect(r.manual.toDecimal()).toBe(wanted);
      expect(r.packages.toString()).toBe(packages);
    },
  );
  it('keeps thirds exact without display rounding', () => {
    const r = allocation(new Q(1n, 3n), new Q(2n, 3n), 1n, new Q(2n, 3n));
    expect(r.manual.toJSON()).toEqual({ numerator: '1', denominator: '3' });
    expect(r.packages).toBe(1n);
  });
  const base = {
    protocol: 1,
    commandId: '00000000-0000-4000-8000-000000000001',
    epoch: '00000000-0000-4000-8000-000000000002',
  };
  it('requires explicit assignment confirmation and preserves nonunique names', () => {
    expect(() =>
      normalizeShopping({
        ...base,
        action: 'type.assign',
        payload: {
          productId: '1',
          productVersion: '1',
          typeId: '2',
          typeVersion: '1',
        },
      }),
    ).toThrow();
    expect(
      normalizeShopping({
        ...base,
        action: 'type.create',
        payload: { name: 'Spaghetti', unitId: '1' },
      }).payload,
    ).toMatchObject({ name: 'Spaghetti', minimum: '0' });
  });
  it('rejects invalid counts, negative demand, extra fields and duplicate finish IDs', () => {
    for (const packages of ['-1', '1.5', '10001', 1])
      expect(() =>
        normalizeShopping({
          ...base,
          action: 'shopping.demand',
          payload: {
            typeId: '1',
            typeVersion: '1',
            entryVersion: null,
            amount: { numerator: '0', denominator: '1' },
            packages,
          },
        }),
      ).toThrow();
    expect(() =>
      normalizeShopping({
        ...base,
        action: 'shopping.demand',
        payload: {
          typeId: '1',
          typeVersion: '1',
          entryVersion: null,
          amount: { numerator: '-1', denominator: '3' },
          packages: '0',
        },
      }),
    ).toThrow();
    expect(() =>
      normalizeShopping({
        ...base,
        action: 'shopping.check',
        payload: { entryId: '1', version: '1', done: true, stock: 'change' },
      }),
    ).toThrow();
    expect(() =>
      normalizeShopping({
        ...base,
        action: 'shopping.finish',
        payload: {
          entries: [
            { entryId: '1', version: '1' },
            { entryId: '1', version: '1' },
          ],
        },
      }),
    ).toThrow();
  });
});
