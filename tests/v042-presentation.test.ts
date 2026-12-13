import { describe, it, expect } from 'vitest';
import {
  manualCategories,
  suggestedCategories,
} from '../src/lib/catalog-categories';
import { shoppingPresentation } from '../src/lib/shopping-presentation';
import { prepareDraft } from '../src/lib/server/inventory/contract';
const q = (n: string, d = '1') => ({ numerator: n, denominator: d });
const draft = {
  name: 'Ketchup',
  stockUnitId: '1',
  packageUnitId: '1',
  packageAmount: '500',
  locationId: '1',
  ownerConfirmed: true,
  type: { create: { name: 'Ketchup', unitId: '1' } },
};
describe('OFF category boundary', () => {
  it('reproduces old long OFF list rejection without relaxing the limit', () => {
    expect(() =>
      prepareDraft({
        ...draft,
        ownerCategories: Array.from(
          { length: 11 },
          (_, i) => `en:category-${i}`,
        ),
      }),
    ).toThrow('Kategorie:');
  });
  it('does not prefill untranslated technical tags; suggests explicit German labels only', () => {
    expect(
      suggestedCategories([
        'en:plant-based-foods-and-beverages',
        'en:ketchups',
      ]),
    ).toEqual([]);
    expect(
      suggestedCategories([
        'en:sauces',
        'de:tomaten-ketchup',
        'de:tomaten-ketchup',
        'de:invalid<script>',
      ]),
    ).toEqual(['tomaten ketchup']);
  });
  it('bounds even very long translated evidence without sending a taxonomy list', () => {
    const list = Array.from({ length: 100 }, (_, i) => `de:kategorie-${i}`);
    expect(manualCategories(suggestedCategories(list).join(', '))).toHaveLength(
      3,
    );
  });
  it('supports empty, single, multiple and explicit tags', () => {
    expect(manualCategories('')).toEqual([]);
    expect(manualCategories('Saucen, Tomatenketchup, local:saucen')).toEqual([
      'local:saucen',
      'local:tomatenketchup',
    ]);
    expect(manualCategories('de:saucen')).toEqual(['de:saucen']);
  });
  it.each([
    'a'.repeat(121),
    '<script>',
    '!!!',
    'en:bad/value',
    'abc\nxyz',
    Array(11).fill('Sauce').join(','),
  ])('rejects invalid manual entry %s', (value) => {
    expect(() => manualCategories(value)).toThrow('Kategorie:');
  });
  it('preserves old draft shape for existing command receipt hashes', () => {
    expect(prepareDraft(draft).type).toEqual(draft.type);
    expect(
      prepareDraft({
        ...draft,
        type: { create: { ...draft.type.create, minimum: '1000' } },
      }).type,
    ).toEqual({ create: { ...draft.type.create, minimum: '1000' } });
  });
  it.each(['-1', 'NaN', '1e100', 'bad'])(
    'rejects invalid minimum %s',
    (minimum) => {
      expect(() =>
        prepareDraft({
          ...draft,
          type: { create: { ...draft.type.create, minimum } },
        }),
      ).toThrow('Mindestbestand:');
    },
  );
});
describe('shopping quantities are presentation only', () => {
  const present = (a: string, m: string, p = '0', name = 'Gramm') =>
    shoppingPresentation({
      type: { automatic: q(a), unit: { name } },
      manual: q(m),
      packages: p,
    });
  it('shows automatic only, manual only and hides zero components', () => {
    expect(present('400', '0')).toMatchObject({
      quantity: '400 g',
      origin: 'Automatischer Bedarf',
      breakdown: [],
    });
    expect(present('0', '1', '0', 'Packung').quantity).toBe('1 Packung');
    expect(present('0', '2', '0', 'Packung').quantity).toBe('2 Packungen');
    expect(present('0', '0', '1')).toMatchObject({
      quantity: '1 Packung',
      origin: 'Manuell hinzugefügt',
    });
    expect(present('0', '0', '2').quantity).toBe('2 Packungen');
  });
  it('adds compatible demand exactly but never converts arbitrary packages', () => {
    expect(present('400', '100', '2')).toMatchObject({
      quantity: '500 g + 2 Packungen',
      origin: 'Automatischer und manueller Bedarf',
    });
    expect(present('400', '100').breakdown).toEqual([
      '400 g automatisch',
      '100 g zusätzlich',
    ]);
    expect(
      shoppingPresentation({
        type: { automatic: q('1', '3'), unit: { name: 'Liter' } },
        manual: q('1', '3'),
        packages: '0',
      }).quantity,
    ).toBe('2/3 l');
  });
  it('supports free text, no quantity and incompatible type review without a guessed total', () => {
    expect(
      shoppingPresentation({ type: null, manual: q('0'), packages: '0' })
        .quantity,
    ).toBe('Nach Bedarf');
    expect(
      shoppingPresentation({
        type: { automatic: null, unit: { name: 'Milliliter' } },
        manual: q('0'),
        packages: '1',
      }),
    ).toMatchObject({ quantity: '1 Packung', review: true });
  });
  it('keeps bounded components visible if their total exceeds the exact kernel bound', () => {
    expect(present('1', '1000000000000').quantity).toBe(
      '1 g + 1000000000000 g',
    );
  });
});
