import type { Entry, Product, Stock } from './types';
import { NO_DATE } from './domain';
export const sortModes = [
  'name-asc',
  'name-desc',
  'date-asc',
  'date-desc',
] as const;
export type SortMode = (typeof sortModes)[number];
export function sortPreference(value: unknown): SortMode {
  return sortModes.includes(value as SortMode)
    ? (value as SortMode)
    : 'name-asc';
}
export function realDate(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    value === NO_DATE ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  )
    return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
    ? value
    : null;
}
export function positiveBatch(batch: Entry) {
  return Number.isFinite(Number(batch.amount)) && Number(batch.amount) > 0;
}
export function earliestByProduct(batches: Entry[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const b of batches) {
    const date = realDate(b.best_before_date);
    const id = String(b.product_id);
    if (positiveBatch(b) && date && (!result.has(id) || date < result.get(id)!))
      result.set(id, date);
  }
  return result;
}
const collator = new Intl.Collator('de', {
  sensitivity: 'base',
  numeric: true,
});
export function sortStock(
  stock: Stock[],
  batches: Entry[],
  mode: SortMode,
  search = '',
): Stock[] {
  const dates = earliestByProduct(batches);
  return stock
    .filter((s) =>
      s.product.name
        .toLocaleLowerCase('de')
        .includes(search.toLocaleLowerCase('de')),
    )
    .toSorted((a, b) => {
      const name = collator.compare(a.product.name, b.product.name);
      if (mode.startsWith('date')) {
        const ad = dates.get(String(a.product_id)),
          bd = dates.get(String(b.product_id));
        if (!ad && bd) return 1;
        if (ad && !bd) return -1;
        if (ad && bd && ad !== bd)
          return (ad < bd ? -1 : 1) * (mode === 'date-desc' ? -1 : 1);
      } else if (name) return name * (mode === 'name-desc' ? -1 : 1);
      return (
        name || collator.compare(String(a.product_id), String(b.product_id))
      );
    });
}
export function householdDay(now: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function calendarDays(date: string, today: string): number {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
      86400000,
  );
}
export function untilNextDay(now: number, timeZone: string): number {
  const day = householdDay(now, timeZone);
  let lo = now,
    hi = now + 36 * 3600000;
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if (householdDay(mid, timeZone) === day) lo = mid;
    else hi = mid;
  }
  return Math.max(1000, hi - now + 100);
}
export const dueGroups = [
  { id: 'overdue', label: 'Überfällig' },
  { id: 'today', label: 'Heute' },
  { id: 'week', label: 'Nächste 7 Tage' },
  { id: 'month', label: 'In 8–30 Tagen' },
  { id: 'later', label: 'Später' },
] as const;
export type DueGroup = (typeof dueGroups)[number]['id'];
export function groupForDays(days: number): DueGroup {
  return days < 0
    ? 'overdue'
    : days === 0
      ? 'today'
      : days <= 7
        ? 'week'
        : days <= 30
          ? 'month'
          : 'later';
}
export function dateType(value: unknown): string {
  return String(value) === '1'
    ? 'Mindesthaltbarkeit'
    : String(value) === '2'
      ? 'Verbrauchsdatum'
      : 'Datum (Typ unbekannt)';
}
export function relativeDays(days: number): string {
  return days < 0
    ? `Seit ${Math.abs(days)} ${days === -1 ? 'Tag' : 'Tagen'} überfällig`
    : days === 0
      ? 'Heute fällig'
      : days === 1
        ? 'Morgen fällig'
        : `In ${days} Tagen`;
}
export interface DueBatch {
  batch: Entry;
  product: Product;
  date: string;
  days: number;
  group: DueGroup;
  type: string;
}
export function dueBatches(
  stock: Stock[],
  batches: Entry[],
  today: string,
  search = '',
): DueBatch[] {
  const products = new Map(stock.map((s) => [String(s.product_id), s.product]));
  const result: DueBatch[] = [];
  for (const batch of batches) {
    const date = realDate(batch.best_before_date);
    const product = products.get(String(batch.product_id));
    if (
      !date ||
      !product ||
      !positiveBatch(batch) ||
      !product.name
        .toLocaleLowerCase('de')
        .includes(search.toLocaleLowerCase('de'))
    )
      continue;
    const days = calendarDays(date, today);
    result.push({
      batch,
      product,
      date,
      days,
      group: groupForDays(days),
      type: dateType(batch.due_type ?? product.due_type),
    });
  }
  return result.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      collator.compare(a.product.name, b.product.name) ||
      collator.compare(
        String(a.batch.location_id),
        String(b.batch.location_id),
      ) ||
      collator.compare(String(a.batch.id), String(b.batch.id)),
  );
}
