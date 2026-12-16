import { householdDay } from '../household-day.ts';
import type { Session } from './inventory/commands.ts';
import { Quantity } from '../standalone/quantity.ts';
export function summarizeBatches(
  batches: Array<{
    product_id: string;
    remaining: string;
    due_date: string | null;
    date_kind: string;
  }>,
  day: string,
) {
  const totals = new Map<
    string,
    { amount: Quantity; available: Quantity; expired: Quantity }
  >();
  for (const b of batches) {
    const q = Quantity.decimal(b.remaining, false).nonnegative();
    if (q.numerator === 0n) continue;
    const t = totals.get(b.product_id) ?? {
      amount: new Quantity(0n),
      available: new Quantity(0n),
      expired: new Quantity(0n),
    };
    t.amount = t.amount.add(q);
    if (expiredBatch(b.due_date, b.date_kind, day))
      t.expired = t.expired.add(q);
    else t.available = t.available.add(q);
    totals.set(b.product_id, t);
  }
  return totals;
}
/** Freeze the configured local day lazily, after business locks, for one operation. */
export function planningDay(s: Session) {
  return (s.planningDay ??=
    s.getPlanningDay?.() ?? householdDay(Date.now(), 'Europe/Berlin'));
}
export function expiredBatch(date: string | null, kind: string, day: string) {
  return (
    !!date &&
    date !== '2999-12-31' &&
    (kind === 'best_before' || kind === 'use_by') &&
    date < day
  );
}
/** The shared SQL classification used by product DTOs and exact type aggregation. */
export function availabilityColumns(dayParameter: '$1' | '$2') {
  const expired = `b.due_date IS NOT NULL AND b.due_date<>'2999-12-31' AND b.date_kind IN ('best_before','use_by') AND b.due_date<${dayParameter}::date`;
  return `coalesce(sum(b.remaining),0)::text AS amount,coalesce(sum(b.remaining) FILTER(WHERE ${expired}),0)::text AS expired,coalesce(sum(b.remaining) FILTER(WHERE NOT (${expired})),0)::text AS available`;
}
