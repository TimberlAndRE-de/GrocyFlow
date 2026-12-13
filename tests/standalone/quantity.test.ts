import { describe, expect, it } from 'vitest';
import {
  Quantity as Q,
  convert,
  type Unit,
  MAX_COMPONENT,
} from '../../src/lib/standalone/quantity';
describe('standalone exact quantities', () => {
  it('aggregates compatible package contents and exact demand residuals', () => {
    const total = new Q(750n).add(new Q(333n).multiply(new Q(3n)));
    expect(total.divide(new Q(1000n)).toDecimal()).toBe('1.749');
    const residual = new Q(1n).subtract(new Q(2n, 3n));
    expect(residual.toJSON()).toEqual({ numerator: '1', denominator: '3' });
    expect(residual.multiply(new Q(3n)).toDecimal()).toBe('1');
  });
  it('preserves algebraic identities over bounded rational samples', () => {
    for (let i = 1n; i < 100n; i++) {
      const a = new Q(i, 101n),
        b = new Q(101n - i, 103n);
      expect(a.add(b).subtract(b).compare(a)).toBe(0);
      expect(a.multiply(b).divide(b).compare(a)).toBe(0);
    }
  });
  it('accepts aggregate boundary and rejects nonrepresentable converted physical values', () => {
    expect(new Q(1000000000000n).toDecimal()).toBe('1000000000000');
    expect(() => new Q(1n, 10n ** 31n).toDecimal()).toThrow();
    expect(() => Q.fromJSON({ numerator: '1.0', denominator: '1' })).toThrow();
  });
  it.each([
    '750',
    '333',
    '0.000000000000000000000000000001',
    '1000000000',
    '0',
    '-0.125',
  ])('round trips %s through JSON without floats', (text) => {
    const q = Q.decimal(text);
    expect(Q.fromJSON(JSON.parse(JSON.stringify(q))).toDecimal()).toBe(text);
  });
  it('keeps thirds and reciprocal package conversions exact', () => {
    const third = new Q(1n, 3n);
    expect(third.add(third).add(third).toDecimal()).toBe('1');
    expect(() => third.toDecimal()).toThrow();
    for (const size of [750n, 333n])
      expect(new Q(1n, size).multiply(new Q(size)).toDecimal()).toBe('1');
  });
  it('does repeated addition/subtraction without drift', () => {
    let total = Q.decimal('0');
    for (let i = 0; i < 1000; i++) total = total.add(Q.decimal('0.333'));
    expect(total.toDecimal()).toBe('333');
    for (let i = 0; i < 1000; i++) total = total.subtract(Q.decimal('0.333'));
    expect(total.toDecimal()).toBe('0');
  });
  it.each([
    'NaN',
    'Infinity',
    '1e3',
    '1.2.3',
    ' 1',
    '01',
    '1000000001',
    '0.0000000000000000000000000000001',
  ])('rejects invalid input %s', (text) =>
    expect(() => Q.decimal(text)).toThrow(),
  );
  it('rejects negative physical values, zero denominators and overflow', () => {
    expect(() => Q.decimal('-1').nonnegative()).toThrow();
    expect(() => new Q(1n, 0n)).toThrow();
    expect(() => new Q(1n, MAX_COMPONENT + 1n)).toThrow();
    expect(() => new Q(1000000000000n).add(new Q(1n))).toThrow();
    expect(() =>
      Q.fromJSON({ numerator: 1 as unknown as string, denominator: '1' }),
    ).toThrow();
  });
  it('converts physical dimensions and product-specific packages only', () => {
    const g: Unit = { id: 'g', dimension: 'mass', canonicalScale: new Q(1n) };
    const kg: Unit = {
      id: 'kg',
      dimension: 'mass',
      canonicalScale: new Q(1000n),
    };
    const pack: Unit = { id: 'pack', dimension: 'count' },
      piece: Unit = { id: 'piece', dimension: 'count' };
    expect(convert(new Q(750n), g, kg, 'a', []).toDecimal()).toBe('0.75');
    expect(() => convert(new Q(1n), pack, piece, 'a', [])).toThrow();
    expect(() =>
      convert(
        new Q(1n),
        g,
        { id: 'ml', dimension: 'volume', canonicalScale: new Q(1n) },
        'a',
        [],
      ),
    ).toThrow();
    const mappings = [
      { productId: 'a', from: 'pack', to: 'g', factor: new Q(333n) },
    ];
    expect(convert(new Q(1n), pack, g, 'a', mappings).toDecimal()).toBe('333');
    expect(convert(new Q(1n), g, pack, 'a', mappings).toJSON()).toEqual({
      numerator: '1',
      denominator: '333',
    });
    expect(() => convert(new Q(1n), pack, g, 'b', mappings)).toThrow();
    expect(() =>
      convert(new Q(1n), pack, g, 'a', [...mappings, ...mappings]),
    ).toThrow();
  });
});
