import { describe, expect, it } from 'vitest';
import {
  barcodeAmount,
  earliestExpiry,
  expiry,
  NO_DATE,
  positive,
  realExpiry,
  stockAmount,
} from '../src/lib/domain';
import type { Details } from '../src/lib/types';
const details: Details = {
  product: {
    id: '1',
    name: 'Mehl',
    location_id: '1',
    qu_id_stock: '2',
    qu_id_purchase: '1',
    qu_id_consume: '1',
  },
  stock_amount: 999,
  qu_conversion_factor_purchase_to_stock: 500,
};
describe('Grocy 4.7.1 Mengenvertrag', () => {
  it('rechnet Packungen in Gramm um, bevor die API aufgerufen wird', () => {
    expect(stockAmount(2, '1', details, [])).toBe(1000);
    expect(
      barcodeAmount(
        { product_id: '1', barcode: '123', qu_id: '1', amount: 1 },
        details,
        [],
      ),
    ).toBe(500);
  });
  it('verwendet Barcode-Einheiten statt pauschal Einkaufsfaktoren', () => {
    expect(
      stockAmount(2, '3', details, [
        { product_id: '1', from_qu_id: '3', to_qu_id: '2', factor: 10 },
      ]),
    ).toBe(20);
  });
  it('priorisiert produktspezifische direkte Umrechnung', () => {
    expect(
      stockAmount(2, '3', details, [
        { from_qu_id: '3', to_qu_id: '2', factor: 3 },
        { product_id: '1', from_qu_id: '3', to_qu_id: '2', factor: 10 },
      ]),
    ).toBe(20);
  });
  it('verwendet keine fremden Produkte oder beliebigen Graphen', () => {
    expect(() =>
      stockAmount(1, '3', details, [
        { product_id: '9', from_qu_id: '3', to_qu_id: '2', factor: 10 },
      ]),
    ).toThrow();
    expect(() =>
      stockAmount(1, '3', details, [
        { from_qu_id: '3', to_qu_id: '1', factor: 10 },
      ]),
    ).toThrow();
  });
  it('lehnt widersprüchliche Faktoren ab', () => {
    expect(() =>
      stockAmount(1, '3', details, [
        { from_qu_id: '3', to_qu_id: '2', factor: 10 },
        { from_qu_id: '3', to_qu_id: '2', factor: 20 },
      ]),
    ).toThrow();
  });
  it('erhält Bestandseinheiten unverändert', () =>
    expect(stockAmount(0.5, '2', details, [])).toBe(0.5));
  it('lehnt fehlende Barcode-Mengen ab', () =>
    expect(() =>
      barcodeAmount(
        { product_id: '1', barcode: '123', qu_id: '', amount: 1 },
        details,
        [],
      ),
    ).toThrow());
  it.each([0, -1, '', null, undefined, NaN, Infinity, 'nope', true, 1e10])(
    'lehnt ungültige Mengen %s ab',
    (value) => expect(() => positive(value)).toThrow(),
  );
});
describe('MHD', () => {
  it('sendet den Sentinel explizit', () => expect(expiry('')).toBe(NO_DATE));
  it.each([
    ['311226', '2026-12-31'],
    ['290224', '2024-02-29'],
    ['2026-12-11', '2026-12-11'],
  ])('wandelt %s um', (input, result) => expect(expiry(input)).toBe(result));
  it.each(['310226', '290225', '2026-13-01', '2026-02-30', 'abc', '12345'])(
    'lehnt %s ab',
    (value) => expect(() => expiry(value)).toThrow(),
  );
  it('ignoriert Sentinel und fehlende Daten beim frühesten MHD', () => {
    expect(earliestExpiry([NO_DATE, null, '2026-12-20', '2026-12-12'])).toBe(
      '2026-12-12',
    );
    expect(realExpiry(NO_DATE)).toBeNull();
    expect(earliestExpiry([null, NO_DATE])).toBeNull();
  });
});
