import { describe, it, expect } from 'vitest';
import {
  realDate,
  sortStock,
  sortPreference,
  dueBatches,
  calendarDays,
  householdDay,
  untilNextDay,
  groupForDays,
  dateType,
  relativeDays,
} from '../src/lib/stock-view';
import { beginGesture, moveGesture, endGesture } from '../src/lib/swipe';
import type { Stock, Entry } from '../src/lib/types';
const stock: Stock[] = ['Beta', 'Alpha', 'Ohne', 'Sentinel'].map((name, i) => ({
  product_id: String(i + 1),
  amount: 2,
  product: {
    id: String(i + 1),
    name,
    location_id: '1',
    qu_id_stock: '1',
    qu_id_purchase: '1',
    qu_id_consume: '1',
    due_type: i === 0 ? '2' : '1',
  },
}));
const batch = (
  id: string,
  date: string | null,
  amount: number | string = 1,
): Entry => ({
  id,
  product_id: id,
  amount,
  best_before_date: date,
  location_id: '1',
});
const batches = [
  batch('1', '2026-12-20'),
  batch('2', '2026-12-10'),
  batch('3', null),
  batch('4', '2999-12-31'),
  { ...batch('1', '2026-12-01', 0), id: 'zero' },
];
describe('dates and stock sorting', () => {
  it.each([
    null,
    undefined,
    '',
    '2999-12-31',
    '2026-02-29',
    '2026-12-32',
    '2026-1-01',
    '2026-12-11T00:00:00',
  ])('excludes non dates %s', (value) => expect(realDate(value)).toBeNull());
  it('accepts leap days', () =>
    expect(realDate('2028-02-29')).toBe('2028-02-29'));
  it.each([
    ['name-asc', ['Alpha', 'Beta', 'Ohne', 'Sentinel']],
    ['name-desc', ['Sentinel', 'Ohne', 'Beta', 'Alpha']],
    ['date-asc', ['Alpha', 'Beta', 'Ohne', 'Sentinel']],
    ['date-desc', ['Beta', 'Alpha', 'Ohne', 'Sentinel']],
  ] as const)('sorts %s without mutating source', (mode, names) => {
    expect(sortStock(stock, batches, mode).map((s) => s.product.name)).toEqual(
      names,
    );
    expect(stock[0].product.name).toBe('Beta');
  });
  it('uses earliest positive batch, stable alphabetical ties and search', () => {
    const more = [
      ...batches,
      { ...batch('1', '2026-12-10', '0.5'), id: 'second' },
    ];
    expect(
      sortStock(stock, more, 'date-desc').map((s) => s.product.name),
    ).toEqual(['Alpha', 'Beta', 'Ohne', 'Sentinel']);
    expect(sortStock(stock, batches, 'name-asc', 'ALP')).toHaveLength(1);
  });
  it('validates local preference', () => {
    expect(sortPreference('date-desc')).toBe('date-desc');
    expect(sortPreference('secret')).toBe('name-asc');
  });
  it.each([
    [-1, 'overdue'],
    [0, 'today'],
    [1, 'week'],
    [7, 'week'],
    [8, 'month'],
    [30, 'month'],
    [31, 'later'],
  ] as const)('groups calendar day %s', (days, group) =>
    expect(groupForDays(days)).toBe(group),
  );
  it('joins individual batches and distinguishes date types', () => {
    const rows = dueBatches(stock, batches, '2026-12-11');
    expect(rows.map((r) => r.days)).toEqual([-1, 9]);
    expect(rows.map((r) => r.type)).toEqual([
      'Mindesthaltbarkeit',
      'Verbrauchsdatum',
    ]);
    expect(dueBatches(stock, batches, '2026-12-11', 'beta')).toHaveLength(1);
    expect(dateType(0)).toContain('unbekannt');
    expect(relativeDays(-1)).toContain('1 Tag');
  });
  it('handles DST and local midnight using calendar days', () => {
    expect(calendarDays('2026-03-30', '2026-03-29')).toBe(1);
    expect(householdDay(Date.parse('2026-12-11T23:01Z'), 'Europe/Berlin')).toBe(
      '2026-12-12',
    );
    const ms = untilNextDay(Date.parse('2026-03-29T00:00Z'), 'Europe/Berlin');
    expect(ms).toBeGreaterThan(21.9 * 3600000);
    expect(ms).toBeLessThan(22.1 * 3600000);
  });
});
describe('horizontal intent', () => {
  it.each([
    [true, false],
    [false, true],
  ])('blocks dialogs/scanner/controls', (blocked, interactive) =>
    expect(beginGesture(200, 100, 390, 0, blocked, interactive)).toBeNull(),
  );
  it.each([5, 380])('ignores browser edge %s', (x) =>
    expect(beginGesture(x, 100, 390, 0, false, false)).toBeNull(),
  );
  it('recognizes both directions and rejects short, slow, vertical and cancelled gestures', () => {
    const g = beginGesture(200, 100, 390, 0, false, false)!;
    expect(endGesture(g, 90, 105, 200, false)).toBe('left');
    expect(endGesture(g, 300, 100, 200, false)).toBe('right');
    expect(endGesture(g, 180, 100, 200, false)).toBeNull();
    expect(endGesture(g, 90, 100, 900, false)).toBeNull();
    expect(endGesture(g, 90, 100, 200, true)).toBeNull();
    moveGesture(g, 190, 130);
    expect(endGesture(g, 90, 130, 200, false)).toBeNull();
    expect(endGesture(null, 90, 100, 100, false)).toBeNull();
  });
});
