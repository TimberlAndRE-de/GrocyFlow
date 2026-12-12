import { quantityEqual } from './v03';
import type { Barcode, Conversion, Details } from './types';
export const NO_DATE = '2999-12-31';
export function positive(value: unknown): number {
  if (
    (typeof value !== 'number' && typeof value !== 'string') ||
    String(value).trim() === ''
  )
    throw new Error('Ungültige Menge.');
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 1e9)
    throw new Error('Menge muss größer als null sein.');
  return n;
}
export function stockAmount(
  amount: unknown,
  unit: string,
  details: Details,
  conversions: Conversion[],
): number {
  const n = positive(amount);
  const p = details.product;
  if (String(unit) === String(p.qu_id_stock)) return n;
  const matches = conversions.filter(
    (c) =>
      String(c.from_qu_id) === String(unit) &&
      String(c.to_qu_id) === String(p.qu_id_stock) &&
      (String(c.product_id) === String(p.id) || !c.product_id),
  );
  const specific = matches.filter((c) => String(c.product_id) === String(p.id));
  const factors = (specific.length ? specific : matches).map((c) =>
    positive(c.factor),
  );
  if (factors.length && factors.every((f) => quantityEqual(f, factors[0])))
    return positive(n * factors[0]);
  if (!factors.length && String(unit) === String(p.qu_id_purchase))
    return positive(
      n * positive(details.qu_conversion_factor_purchase_to_stock),
    );
  throw new Error(
    'Keine eindeutige direkte Mengenumrechnung vorhanden. Bitte Bestandseinheit wählen.',
  );
}
export function barcodeAmount(
  barcode: Barcode,
  details: Details,
  conversions: Conversion[],
): number {
  if (!barcode.qu_id || barcode.amount == null)
    throw new Error(
      'Barcode-Mengeneinheit oder Menge fehlt. In Grocy ergänzen.',
    );
  return stockAmount(
    barcode.amount,
    String(barcode.qu_id),
    details,
    conversions,
  );
}
export function expiry(input: string): string {
  if (!input.trim()) return NO_DATE;
  let date = input.trim();
  if (/^\d{6}$/.test(date))
    date = `20${date.slice(4)}-${date.slice(2, 4)}-${date.slice(0, 2)}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  )
    throw new Error('MHD als TTMMJJ oder JJJJ-MM-TT eingeben.');
  return date;
}
export function realExpiry(date: string | null | undefined): string | null {
  return date && date !== NO_DATE ? date : null;
}
export function earliestExpiry(
  dates: (string | null | undefined)[],
): string | null {
  return (
    dates
      .map(realExpiry)
      .filter((d): d is string => !!d)
      .sort()[0] ?? null
  );
}
