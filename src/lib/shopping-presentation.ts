import { Quantity as Q, type ExactJSON } from './standalone/quantity.ts';
export const shortUnit = (name: string) =>
  ({ Gramm: 'g', Kilogramm: 'kg', Milliliter: 'ml', Liter: 'l' })[name] ?? name;
export function quantityText(value: ExactJSON): string {
  const q = Q.fromJSON(value);
  try {
    return q.toDecimal().replace('.', ',');
  } catch {
    return `${q.numerator}/${q.denominator}`;
  }
}
export function shoppingPresentation(item: {
  type: { automatic: ExactJSON | null; unit: { name: string } } | null;
  manual: ExactJSON;
  packages: string;
}) {
  const automatic = item.type?.automatic
      ? Q.fromJSON(item.type.automatic)
      : new Q(0n),
    manual = Q.fromJSON(item.manual),
    packages = BigInt(item.packages),
    unit = shortUnit(item.type?.unit.name ?? ''),
    packs =
      packages > 0n
        ? `${packages} ${packages === 1n ? 'Packung' : 'Packungen'}`
        : '',
    manualDemand = manual.numerator > 0n || packages > 0n;
  const amountLabel = (q: Q) =>
    `${quantityText(q.toJSON())} ${unit === 'Packung' && q.compare(new Q(1n)) !== 0 ? 'Packungen' : unit}`.trim();
  let physical: string;
  try {
    const total = automatic.add(manual);
    physical = total.numerator > 0n ? amountLabel(total) : '';
  } catch {
    // Both components are valid; exceeding the kernel total bound must not hide a list.
    physical = [automatic, manual]
      .filter((q) => q.numerator > 0n)
      .map(amountLabel)
      .join(' + ');
  }
  return {
    quantity: [physical, packs].filter(Boolean).join(' + ') || 'Nach Bedarf',
    origin:
      automatic.numerator > 0n
        ? manualDemand
          ? 'Automatischer und manueller Bedarf'
          : 'Automatischer Bedarf'
        : 'Manuell hinzugefügt',
    breakdown:
      automatic.numerator > 0n && manualDemand
        ? [
            `${amountLabel(automatic)} automatisch`,
            manual.numerator > 0n ? `${amountLabel(manual)} zusätzlich` : '',
            packs ? `${packs} zusätzlich, Inhalt nicht festgelegt` : '',
          ].filter(Boolean)
        : [],
    review: !!item.type && item.type.automatic === null,
  };
}
