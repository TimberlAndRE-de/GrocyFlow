import type { Barcode, Conversion, Unit } from './types';
import {
  compatible,
  quantityEqual,
  dimension,
  explicitAmount,
  parentFactor,
  packageSize,
  type TypedProduct,
} from './v03';
export interface Evidence {
  quantity?: string;
  product_quantity?: number;
  product_quantity_unit?: string;
  name?: string;
}
export interface Decision {
  factor?: number;
  source: string;
  needsContent?: boolean;
  reason?: string;
  assumption?: string;
}
export function ordinaryCount(a: string, b: string, units: Unit[]) {
  const name = (id: string) =>
    units
      .find((u) => String(u.id) === id)
      ?.name.trim()
      .toLowerCase();
  const piece = ['stück', 'stueck', 'piece', 'pieces'],
    pack = ['packung', 'pack', 'package'];
  return (
    (piece.includes(name(a) || '') && pack.includes(name(b) || '')) ||
    (pack.includes(name(a) || '') && piece.includes(name(b) || ''))
  );
}
export function evidenceSize(e: Evidence) {
  const multi = e.quantity?.trim().match(/^(\d+)\s*[x×]\s*(.+)$/i);
  if (multi) {
    const count = Number(multi[1]);
    if (!Number.isSafeInteger(count) || count <= 0) return null;
    const p = packageSize(multi[2]);
    if (p && (!Number.isFinite(p.amount * count) || p.amount * count > 1e9))
      return null;
    return p
      ? {
          ...p,
          amount: p.amount * Number(multi[1]),
          multipack: Number(multi[1]) > 1,
        }
      : null;
  }
  const p = packageSize(
    e.quantity ||
      (e.product_quantity != null
        ? `${e.product_quantity} ${e.product_quantity_unit || ''}`
        : ''),
  );
  return p ? { ...p, multipack: p.unit === 'count' && p.amount > 1 } : null;
}
export function conversionPlan(
  child: TypedProduct,
  targetUnit: string,
  units: Unit[],
  conversions: Conversion[],
  barcodes: Barcode[],
  evidence: Evidence = {},
  manual?: unknown,
): Decision {
  const resolved = (
    factor: number,
    source: string,
    assumption?: string,
  ): Decision => {
    if (
      !(factor > 0) ||
      !Number.isFinite(factor) ||
      factor > 1e9 ||
      !Number.isFinite(1 / factor) ||
      1 / factor > 1e9
    )
      throw Error(
        'Paketinhalt ergibt keine sichere Umrechnung. Bitte Inhalt prüfen.',
      );
    return { factor, source, ...(assumption ? { assumption } : {}) };
  };
  const from = String(child.qu_id_stock),
    to = String(targetUnit);
  const target = {
    ...child,
    qu_id_stock: to,
    no_own_stock: 1,
    cumulate_min_stock_amount_of_sub_products: 1,
    parent_product_id: null,
  };
  const existing = conversions.some(
    (c) =>
      (String(c.product_id) === String(child.id) || !c.product_id) &&
      ((String(c.from_qu_id) === from && String(c.to_qu_id) === to) ||
        (String(c.from_qu_id) === to && String(c.to_qu_id) === from)),
  );
  if (from === to || existing) {
    const f = parentFactor(child, target, conversions);
    compatible(from, to, units, f);
    if (manual != null && manual !== '' && !quantityEqual(Number(manual), f))
      throw Error(
        'Vorhandene Umrechnung bleibt erhalten. Eingabe entfernen und erneut prüfen.',
      );
    return { factor: f, source: from === to ? 'same-unit' : 'existing' };
  }
  const a = dimension(units.find((u) => String(u.id) === from)),
    b = dimension(units.find((u) => String(u.id) === to));
  if (!a || !b)
    throw Error(
      'Diese Einheiten sind nicht bekannt. Ohne geprüfte Umrechnung bleibt das Produkt nicht zugeordnet.',
    );
  if (a.kind !== b.kind && a.kind !== 'count' && b.kind !== 'count')
    throw Error(
      'Masse und Volumen lassen sich nicht sicher umrechnen. Anderen Produkttyp wählen oder nicht zuordnen.',
    );
  if (a.kind === b.kind && a.kind !== 'count')
    return resolved(a.scale / b.scale, 'physical-units');
  const size = evidenceSize(evidence);
  const multipack =
    !!size?.multipack ||
    /\d+\s*[x×]|mehrfach|multipack|\d+\s*(?:er|[- ]?pack)/i.test(
      evidence.quantity || '',
    );
  const quantities = barcodes
    .filter((c) => String(c.product_id) === String(child.id))
    .map((c) => {
      try {
        return explicitAmount(
          Number(c.amount),
          String(c.qu_id),
          child,
          conversions,
          units,
        );
      } catch {
        const from = String(c.qu_id),
          to = String(child.qu_id_stock);
        const explicit = conversions.some(
          (v) =>
            (!v.product_id || String(v.product_id) === String(child.id)) &&
            ((String(v.from_qu_id) === from && String(v.to_qu_id) === to) ||
              (String(v.from_qu_id) === to && String(v.to_qu_id) === from)),
        );
        if (
          !explicit &&
          !multipack &&
          Number(c.amount) === 1 &&
          ordinaryCount(from, to, units)
        )
          return 1;
        return NaN;
      }
    });
  const perPackage =
    quantities.length &&
    quantities.every(
      (n) => n > 0 && Number.isFinite(n) && quantityEqual(n, quantities[0]),
    )
      ? quantities[0]
      : null;

  if (manual != null && manual !== '') {
    const factor = Number(manual);
    if (!(factor > 0) || !Number.isFinite(factor) || factor > 1e9)
      throw Error('Bitte einen positiven Inhalt je Bestandseinheit eingeben.');
    compatible(from, to, units, factor);
    return resolved(factor, 'manual-content');
  }
  if (a.kind === 'count' && b.kind === 'count') {
    const names = [from, to].map((id) =>
      units
        .find((u) => String(u.id) === id)!
        .name.trim()
        .toLowerCase(),
    );
    const piece = ['stück', 'stueck', 'piece', 'pieces'];
    const pack = ['packung', 'pack', 'package'];
    const ordinary =
      (piece.includes(names[0]) && pack.includes(names[1])) ||
      (pack.includes(names[0]) && piece.includes(names[1]));
    if (
      ordinary &&
      perPackage === 1 &&
      !size?.multipack &&
      !/\d+\s*[x×]|mehrfach|multipack|\d+\s*(?:er|[- ]?pack)/i.test(
        evidence.quantity || '',
      )
    )
      return {
        factor: 1,
        source: 'single-package',
        assumption:
          'Ein gewöhnliches gescanntes Stück entspricht einer Packung.',
      };
    return {
      source: 'clarification',
      needsContent: true,
      reason:
        'Packungsinhalt ist mehrdeutig. Bitte Anzahl je Bestandseinheit bestätigen.',
    };
  }
  if (
    a.kind === 'count' &&
    b.kind !== 'count' &&
    size &&
    size.unit === (b.kind === 'mass' ? 'g' : 'ml') &&
    perPackage
  )
    return resolved(size.amount / b.scale / perPackage, 'off-quantity');
  if (a.kind !== 'count' && b.kind === 'count' && perPackage)
    return resolved(1 / perPackage, 'barcode-package');
  return {
    source: 'clarification',
    needsContent: true,
    reason: 'Für diesen Produkttyp fehlt der Inhalt je Bestandseinheit.',
  };
}
