import { describe, it, expect } from 'vitest';
import {
  packageSize,
  packageUnit,
  typeSuggestion,
  parentFactor,
  compatible,
  explicitAmount,
  allocation,
  type TypedProduct,
} from '../src/lib/v03';
const child: TypedProduct = {
  id: '1',
  name: 'Mehl',
  location_id: '1',
  qu_id_stock: '1',
  qu_id_purchase: '1',
  qu_id_consume: '1',
};
const parent: TypedProduct = {
  ...child,
  id: '2',
  qu_id_stock: '2',
  no_own_stock: 1,
  cumulate_min_stock_amount_of_sub_products: 1,
};
const units = [
  { id: '1', name: 'Stück' },
  { id: '2', name: 'Gramm' },
  { id: '3', name: 'Milliliter' },
  { id: '4', name: 'Kilogramm' },
  { id: '5', name: 'Liter' },
];
const conversion = {
  product_id: '1',
  from_qu_id: '1',
  to_qu_id: '2',
  factor: 500,
};
describe('one package and explicit compatible quantities', () => {
  it.each([
    ['500 g', 500, 'g'],
    ['0,5 kg', 500, 'g'],
    ['1 kg', 1000, 'g'],
    ['750 ml', 750, 'ml'],
    ['0.75 l', 750, 'ml'],
    ['6 pcs', 6, 'count'],
    ['400 g e', 400, 'g'],
    ['400 g ℮', 400, 'g'],
  ] as const)('normalizes %s', (text, amount, unit) =>
    expect(packageSize(text)).toEqual({ amount, unit }),
  );
  it.each([
    '6 x 500 g',
    '500 g + 100 g',
    'ca. 500 g',
    '1',
    '0 g',
    '-1 kg',
    'Infinity g',
    '1e3 g',
    '500 g (2x250)',
    '500g extra',
    '',
  ])('requires clarification for %s', (text) =>
    expect(packageSize(text)).toBeNull(),
  );
  it('does not silently choose duplicate or missing unit IDs', () => {
    expect(packageUnit({ amount: 500, unit: 'g' }, units)).toBe('2');
    expect(
      packageUnit({ amount: 500, unit: 'g' }, [
        ...units,
        { id: '20', name: 'g' },
      ]),
    ).toBeNull();
    expect(packageUnit({ amount: 500, unit: 'g' }, [])).toBeNull();
  });
  it('keeps existing stock units and resolves one barcode package explicitly', () => {
    expect(
      explicitAmount(
        1,
        '1',
        { ...child, qu_id_stock: '2' },
        [conversion],
        units,
      ),
    ).toBe(500);
    expect(child.qu_id_stock).toBe('1');
    expect(() =>
      explicitAmount(1, '1', { ...child, qu_id_stock: '2' }, [], units),
    ).toThrow();
    expect(explicitAmount(1, '1', child, [], units)).toBe(1);
  });
  it('suggests only exact conservative type names', () => {
    const types = [{ ...parent, name: 'Spaghetti' }];
    expect(typeSuggestion('Spaghetti', types)).toBe('2');
    expect(typeSuggestion('Spaghetti-Eis', types)).toBeNull();
    expect(typeSuggestion('Spaghetti glutenfrei', types)).toBeNull();
    expect(typeSuggestion('Spaghetti', [...types, ...types])).toBeNull();
  });
  it('requires explicit conversions and rejects ambiguous/inverse/invalid factors', () => {
    expect(parentFactor(child, parent, [conversion])).toBe(500);
    expect(() => parentFactor(child, parent, [])).toThrow();
    for (const factor of [0, -1, NaN, Infinity])
      expect(() =>
        parentFactor(child, parent, [{ ...conversion, factor }]),
      ).toThrow();
    expect(() =>
      parentFactor(child, parent, [conversion, { ...conversion, factor: 750 }]),
    ).toThrow();
    expect(() =>
      parentFactor(child, parent, [
        conversion,
        { ...conversion, from_qu_id: '2', to_qu_id: '1', factor: 0.003 },
      ]),
    ).toThrow();
    expect(
      parentFactor(child, parent, [
        conversion,
        { ...conversion, from_qu_id: '2', to_qu_id: '1', factor: 0.002 },
      ]),
    ).toBe(500);
  });
  it('rejects virtual children and nested parents', () => {
    expect(() =>
      parentFactor({ ...child, no_own_stock: 1 }, parent, [conversion]),
    ).toThrow();
    expect(() =>
      parentFactor(child, { ...parent, parent_product_id: '9' }, [conversion]),
    ).toThrow();
  });
  it('never aggregates incompatible dimensions or infers custom dimensions', () => {
    expect(() => compatible('2', '3', units, 1)).toThrow();
    expect(() => compatible('4', '2', units, 1)).toThrow();
    expect(() => compatible('1', '99', units, 1)).toThrow();
    expect(() => compatible('4', '2', units, 1000)).not.toThrow();
    expect(() => compatible('1', '2', units, 500)).not.toThrow();
  });
});
describe('automatic versus additional manual demand', () => {
  it.each([
    [1000, 500, 2, 500, 500, 2],
    [500, 500, 1, 500, 500, 1],
    [0, 500, 1, 500, 0, 1],
    [0, 0, 2, 500, 0, 1],
    [0, 0, 1, 500, 0, 0],
    [250, 100, 1, 500, 0, 1],
    [0, 1000, 0, 500, 500, 0],
    [0, 0, 0, 500, 0, 0],
  ])(
    'allocates %s auto / %s manual / %s packages',
    (automatic, manual, packages, amount, left, unquantified) =>
      expect(allocation(automatic, manual, packages, amount)).toEqual({
        manual: left,
        unknown: unquantified,
      }),
  );
  it.each([0, -1, NaN, Infinity])(
    'rejects an invalid confirmed package amount %s',
    (amount) => expect(() => allocation(0, 0, 1, amount)).toThrow(),
  );
  it('retains explicit quantity-less representation and never clears all package requests at once', () => {
    expect(allocation(0, 0, 3, 500).unknown).toBe(2);
    expect(() => allocation(0, 0, -1, 500)).toThrow();
  });
});
import { receiptAmount } from '../src/lib/v03';
describe('confirmed stock receipts', () => {
  const row = {
    id: '1',
    product_id: '1',
    amount: 500,
    transaction_type: 'purchase',
  };
  it('accepts matching package and split FEFO consume receipts', () => {
    expect(receiptAmount([row], '1', 500, 'purchase')).toBe(500);
    expect(
      receiptAmount(
        [
          { ...row, amount: -200, transaction_type: 'consume' },
          { ...row, id: '2', amount: -300, transaction_type: 'consume' },
        ],
        '1',
        500,
        'consume',
      ),
    ).toBe(500);
  });
  it.each([
    [],
    [row, row],
    [{ ...row, product_id: '2' }],
    [{ ...row, amount: 0 }],
    [{ ...row, amount: -500 }],
    [{ ...row, amount: 499 }],
    [{ ...row, transaction_type: 'consume' }],
    null,
  ])('rejects uncertain or mismatching receipts %j', (value) => {
    expect(() => receiptAmount(value, '1', 500, 'purchase')).toThrow();
  });
});
import { flatChild } from '../src/lib/v03';
describe('flat native product type graph', () => {
  it('rejects a child with descendants instead of silently aggregating multilevel units', () => {
    expect(() =>
      flatChild(child, [
        child,
        { ...child, id: '3', parent_product_id: child.id },
      ]),
    ).toThrow();
    expect(() => flatChild(child, [child, parent])).not.toThrow();
  });
});
