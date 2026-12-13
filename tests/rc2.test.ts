import { describe, it, expect } from 'vitest';
import { conversionPlan, evidenceSize } from '../src/lib/conversion-plan';
import type { TypedProduct } from '../src/lib/v03';
const units = [
  { id: '1', name: 'Stück' },
  { id: '2', name: 'Packung' },
  { id: '3', name: 'Gramm' },
  { id: '4', name: 'Milliliter' },
  { id: '5', name: 'Kilogramm' },
];
const child: TypedProduct = {
  id: '6',
  name: 'Edeka Eis- und Dessertsauce Erdbeere',
  location_id: '1',
  qu_id_stock: '1',
  qu_id_purchase: '1',
  qu_id_consume: '1',
};
const barcode = {
  barcode: '4311501166369',
  product_id: '6',
  amount: 1,
  qu_id: '1',
};
describe('RC2 conversion policy', () => {
  it('reproduces zero-stock single piece to package without volume or confirmation', () => {
    expect(
      conversionPlan(child, '2', units, [], [barcode], { name: child.name }),
    ).toMatchObject({ factor: 1, source: 'single-package' });
  });
  it('supports the inverse ordinary package count conversion', () =>
    expect(
      conversionPlan(
        { ...child, qu_id_stock: '2' },
        '1',
        units,
        [],
        [{ ...barcode, qu_id: '2' }],
      ),
    ).toMatchObject({ factor: 1 }));
  it('explicit native conversions precede assumptions and OFF', () =>
    expect(
      conversionPlan(
        child,
        '2',
        units,
        [
          { product_id: '6', from_qu_id: '1', to_qu_id: '2', factor: 2 },
          { product_id: '6', from_qu_id: '2', to_qu_id: '1', factor: 0.5 },
        ],
        [barcode],
        { quantity: '6er Pack' },
      ),
    ).toMatchObject({ factor: 2, source: 'existing' }));
  it('never overwrites incompatible direct/inverse native conversions', () =>
    expect(() =>
      conversionPlan(
        child,
        '2',
        units,
        [
          { product_id: '6', from_qu_id: '1', to_qu_id: '2', factor: 2 },
          { product_id: '6', from_qu_id: '2', to_qu_id: '1', factor: 1 },
        ],
        [barcode],
      ),
    ).toThrow());
  it.each([
    '2 x 237 ml',
    '6er Pack',
    '6-pack',
    '6 pack',
    '6 Stück',
    '0 x 237 ml',
    '999999999999999999999 x 237 ml',
  ])('does not assume count identity with %s', (quantity) =>
    expect(
      conversionPlan(child, '2', units, [], [barcode], { quantity }),
    ).toMatchObject({ needsContent: true }),
  );
  it.each([
    '0 x 237 ml',
    '999999999999999999999 x 237 ml',
    '999999999 x 999999999 ml',
  ])('bounds hostile OFF %s', (quantity) =>
    expect(evidenceSize({ quantity })).toBeNull(),
  );
  it('asks only necessary volume for a volume parent', () => {
    expect(conversionPlan(child, '4', units, [], [barcode])).toMatchObject({
      needsContent: true,
    });
    expect(
      conversionPlan(child, '4', units, [], [barcode], {}, 237),
    ).toMatchObject({ factor: 237, source: 'manual-content' });
    expect(
      conversionPlan(child, '4', units, [], [barcode], { quantity: '237 ml' }),
    ).toMatchObject({ factor: 237, source: 'off-quantity' });
  });
  it('does not guess missing barcode count mapping from multipack volume', () =>
    expect(
      conversionPlan(child, '4', units, [], [{ ...barcode, qu_id: '2' }], {
        quantity: '2 x 237 ml',
      }),
    ).toMatchObject({ needsContent: true }));
  it('can use ordinary missing barcode count mapping for a single package', () =>
    expect(
      conversionPlan(child, '4', units, [], [{ ...barcode, qu_id: '2' }], {
        quantity: '237 ml',
      }),
    ).toMatchObject({ factor: 237 }));
  it('derives only canonical physical scaling without OFF', () =>
    expect(
      conversionPlan(
        { ...child, qu_id_stock: '3' },
        '5',
        units,
        [],
        [{ ...barcode, qu_id: '3', amount: 500 }],
      ),
    ).toMatchObject({ factor: 0.001, source: 'physical-units' }));
  it('rejects mass versus volume without creating any conversion', () =>
    expect(() =>
      conversionPlan({ ...child, qu_id_stock: '3' }, '4', units, [], [barcode]),
    ).toThrow());
  it.each([0, -1, Infinity, NaN, 1e10, 1e-10])(
    'rejects invalid manual factor %s',
    (factor) =>
      expect(() =>
        conversionPlan(child, '4', units, [], [barcode], {}, factor),
      ).toThrow(),
  );
  it('does not assume identity for multiple stock pieces in barcode', () =>
    expect(
      conversionPlan(child, '2', units, [], [{ ...barcode, amount: 6 }]),
    ).toMatchObject({ needsContent: true }));
  it('derives stock mass per package from explicit barcode data', () =>
    expect(
      conversionPlan(
        { ...child, qu_id_stock: '3' },
        '2',
        units,
        [],
        [{ ...barcode, qu_id: '3', amount: 500 }],
      ),
    ).toMatchObject({ factor: 0.002 }));
});
