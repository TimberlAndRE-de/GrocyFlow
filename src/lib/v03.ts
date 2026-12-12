import type { Conversion, Product, Unit } from './types';
export interface TypedProduct extends Product {
  parent_product_id?: string | null;
  no_own_stock?: number | string;
  cumulate_min_stock_amount_of_sub_products?: number | string;
  min_stock_amount?: number | string;
  enable_tare_weight_handling?: number | string;
}
export interface Demand {
  expectedNote?: string;
  text?: string;
  scope?: { row: string; list: string; product: string; unit?: string };
  v: 3;
  kind: 'demand' | 'free';
  revision: string;
  manual: number;
  unknown: number;
  expectedAmount: number;
  expectedDone: number;
}
/** Grocy 4.7.1 serializes decimal factors to approximately 14 significant digits.
 * Relative tolerance protects small factors; the absolute floor is deliberately tiny. */
export function quantityEqual(a: number, b: number): boolean {
  return (
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    Math.abs(a - b) <=
      Math.max(1e-18, 1e-12 * Math.max(Math.abs(a), Math.abs(b))) &&
    Math.abs(a - b) <= 1e-10 * Math.max(Math.abs(a), Math.abs(b))
  );
}
export function quantityRemainder(total: number, used: number): number {
  return quantityEqual(total, used) ? 0 : Math.max(0, total - used);
}
export function nonnegative(value: unknown): number {
  if (
    !['number', 'string'].includes(typeof value) ||
    String(value).trim() === ''
  )
    throw Error('Ungültige Menge.');
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1e9) throw Error('Ungültige Menge.');
  return n;
}
/** Normalize only native shortage noise relative to the native declared minimum.
 * Do not round quantities or recompute Grocy's aggregation/minimum rules. */
export function nativeShortage(value: unknown, minimum: unknown): number {
  const amount = nonnegative(value),
    min = nonnegative(minimum);
  return amount > 0 &&
    min > 0 &&
    amount <= 1e-12 * min &&
    quantityEqual(min, min - amount)
    ? 0
    : amount;
}
export function virtual(p: TypedProduct) {
  return Number(p.no_own_stock) === 1;
}
export function parentFactor(
  child: TypedProduct,
  parent: TypedProduct,
  conversions: Conversion[],
): number {
  if (
    !virtual(parent) ||
    Number(parent.cumulate_min_stock_amount_of_sub_products) !== 1 ||
    virtual(child) ||
    parent.parent_product_id
  )
    throw Error('Ungültiger Produkttyp.');
  if (String(child.qu_id_stock) === String(parent.qu_id_stock)) return 1;
  function factors(from: string, to: string) {
    const all = conversions.filter(
      (c) =>
        String(c.from_qu_id) === String(from) &&
        String(c.to_qu_id) === String(to) &&
        (String(c.product_id) === String(child.id) || !c.product_id),
    );
    const own = all.filter((c) => String(c.product_id) === String(child.id));
    return (own.length ? own : all).map((c) => nonnegative(c.factor));
  }
  const direct = factors(child.qu_id_stock, parent.qu_id_stock);
  const inverse = factors(parent.qu_id_stock, child.qu_id_stock);
  if (
    !direct.length ||
    direct.some((f) => f <= 0 || !quantityEqual(f, direct[0])) ||
    inverse.some((f) => f <= 0 || !quantityEqual(f * direct[0], 1))
  )
    throw Error('Keine eindeutige kompatible Umrechnung zum Produkttyp.');
  return direct[0];
}
export function allocation(
  auto: number,
  manual: number,
  unknown: number,
  amount: number,
) {
  nonnegative(auto);
  nonnegative(manual);
  if (!Number.isSafeInteger(unknown) || unknown < 0 || unknown > 10000)
    throw Error('Ungültiger offener Bedarf.');
  if (!(amount > 0) || !Number.isFinite(amount))
    throw Error('Ungültige Paketmenge.');
  return {
    manual: quantityRemainder(manual, quantityRemainder(amount, auto)),
    unknown: unknown - (unknown > 0 && auto === 0 && manual === 0 ? 1 : 0),
  };
}
export interface PackageSize {
  amount: number;
  unit: 'g' | 'ml' | 'count';
}
export function packageSize(value: unknown): PackageSize | null {
  if (typeof value !== 'string' || value.length > 80) return null;
  const m = value
    .trim()
    .toLowerCase()
    .match(
      /^(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l|stück|stueck|pieces?|pcs|count)(?:\s*(?:e|℮))?$/u,
    );
  if (!m) return null;
  const n =
    Number(m[1].replace(',', '.')) * (m[2] === 'kg' || m[2] === 'l' ? 1000 : 1);
  if (!Number.isFinite(n) || n <= 0 || n > 1e9) return null;
  return {
    amount: n,
    unit:
      m[2] === 'g' || m[2] === 'kg'
        ? 'g'
        : m[2] === 'ml' || m[2] === 'l'
          ? 'ml'
          : 'count',
  };
}
export function packageUnit(
  size: PackageSize,
  units: Unit[],
  strict = false,
): string | null {
  const aliases =
    size.unit === 'g'
      ? ['g', 'gramm', 'gram', 'grams']
      : size.unit === 'ml'
        ? ['ml', 'milliliter', 'millilitre']
        : ['stück', 'stueck', 'piece', 'pieces'];
  const matches = units.filter((u) =>
    aliases.includes(u.name.trim().toLowerCase()),
  );
  if (strict && matches.length > 1)
    throw Error(
      'Mengeneinheit mehrdeutig. Bitte vorhandene Einheit auswählen.',
    );
  return matches.length === 1 ? String(matches[0].id) : null;
}
export function typeSuggestion(
  name: string,
  types: TypedProduct[],
): string | null {
  const normalize = (s: string) =>
    s.toLocaleLowerCase('de').trim().replace(/\s+/g, ' ');
  const matches = types.filter((p) => normalize(p.name) === normalize(name));
  return matches.length === 1 ? String(matches[0].id) : null;
}
export function dimension(
  unit: Unit | undefined,
): { kind: 'mass' | 'volume' | 'count'; scale: number } | null {
  const name = unit?.name.trim().toLowerCase();
  if (!name) return null;
  if (['g', 'gram', 'gramm', 'grams'].includes(name))
    return { kind: 'mass', scale: 1 };
  if (['kg', 'kilogram', 'kilogramm'].includes(name))
    return { kind: 'mass', scale: 1000 };
  if (['ml', 'milliliter', 'millilitre'].includes(name))
    return { kind: 'volume', scale: 1 };
  if (['l', 'liter', 'litre'].includes(name))
    return { kind: 'volume', scale: 1000 };
  if (
    [
      'stück',
      'stueck',
      'piece',
      'pieces',
      'pack',
      'packung',
      'dose',
      'flasche',
      'bottle',
      'can',
      'portion',
      'beutel',
    ].includes(name)
  )
    return { kind: 'count', scale: 1 };
  return null;
}
export function compatible(
  from: string,
  to: string,
  units: Unit[],
  factor: number,
) {
  if (from === to) return;
  const a = dimension(units.find((u) => String(u.id) === String(from))),
    b = dimension(units.find((u) => String(u.id) === String(to)));
  if (!a || !b)
    throw Error(
      'Dimension der Mengeneinheit unbekannt. Keine automatische Umrechnung.',
    );
  if (a.kind !== b.kind && a.kind !== 'count' && b.kind !== 'count')
    throw Error('Unvereinbare Mengeneinheiten.');
  if (
    a.kind === b.kind &&
    a.kind !== 'count' &&
    Math.abs(factor - a.scale / b.scale) > 1e-9 * Math.max(1, factor)
  )
    throw Error('Physikalisch widersprüchliche Umrechnung.');
}
export function explicitAmount(
  amount: number,
  from: string,
  product: TypedProduct,
  conversions: Conversion[],
  units: Unit[],
) {
  if (String(from) === String(product.qu_id_stock)) return amount;
  const proxy = { ...product, qu_id_stock: from };
  const target = {
    ...product,
    no_own_stock: 1,
    cumulate_min_stock_amount_of_sub_products: 1,
    parent_product_id: null,
  };
  const factor = parentFactor(proxy, target, conversions);
  compatible(String(from), String(product.qu_id_stock), units, factor);
  return amount * factor;
}
export function receiptAmount(
  value: unknown,
  productId: string,
  expected: number,
  kind: 'purchase' | 'consume',
): number {
  if (!Array.isArray(value) || !value.length || value.length > 10000)
    throw Error('Bestandsantwort unklar. Nicht erneut buchen.');
  const ids = new Set<string>();
  let total = 0;
  for (const row of value) {
    if (
      !row ||
      typeof row !== 'object' ||
      !/^\d+$/.test(String(row.id)) ||
      ids.has(String(row.id)) ||
      String(row.product_id) !== productId ||
      row.transaction_type !== kind ||
      !Number.isFinite(Number(row.amount)) ||
      Number(row.amount) === 0 ||
      (kind === 'purchase' && Number(row.amount) < 0)
    )
      throw Error('Bestandsantwort widersprüchlich. Nicht erneut buchen.');
    ids.add(String(row.id));
    total += Math.abs(Number(row.amount));
  }
  if (!(expected > 0) || !quantityEqual(total, expected))
    throw Error('Bestandsmenge nicht wie erwartet. Wartung erforderlich.');
  return total;
}

export function flatChild(child: TypedProduct, products: TypedProduct[]) {
  if (
    products.some((p) => String(p.parent_product_id || '') === String(child.id))
  )
    throw Error(
      'Verschachtelte Produktgruppen werden nicht automatisch umgerechnet.',
    );
}
