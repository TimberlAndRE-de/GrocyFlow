import type { Barcode, Conversion, Details, Unit } from '../types';
import { conversionPlan } from '../conversion-plan';
import { explicitAmount } from '../v03';
import { grocy } from './grocy';
import { off } from './conversion';
import { productDiagnostic, step } from './logging';
export async function resolvePackage(code: string) {
  return step('barcode.resolve', async () => {
    const details = await grocy<Details>(
      'stock/products/by-barcode/' + encodeURIComponent(code),
    );
    const [barcodes, conversions, units] = await Promise.all([
      grocy<Barcode[]>('objects/product_barcodes'),
      grocy<Conversion[]>('objects/quantity_unit_conversions_resolved'),
      grocy<Unit[]>('objects/quantity_units'),
    ]);
    const matches = barcodes.filter(
      (b) =>
        b.barcode === code &&
        String(b.product_id) === String(details.product.id),
    );
    if (matches.length !== 1)
      throw Error('Barcode ist nicht eindeutig zugeordnet. Zuordnung prüfen.');
    const barcode = matches[0];
    if (
      !(Number(barcode.amount) > 0) ||
      !Number.isFinite(Number(barcode.amount))
    )
      throw Error('Barcode-Menge ist ungültig.');
    let amount: number;
    let pending: Conversion | null = null;
    try {
      amount = explicitAmount(
        Number(barcode.amount),
        String(barcode.qu_id),
        details.product,
        conversions,
        units,
      );
    } catch (original) {
      const from = String(barcode.qu_id),
        to = String(details.product.qu_id_stock);
      // An existing but inconsistent conversion is never replaced by an assumption.
      if (
        conversions.some(
          (c) =>
            (!c.product_id ||
              String(c.product_id) === String(details.product.id)) &&
            ((String(c.from_qu_id) === from && String(c.to_qu_id) === to) ||
              (String(c.from_qu_id) === to && String(c.to_qu_id) === from)),
        )
      )
        throw original;
      const proxy = { ...details.product, qu_id_stock: from };
      const initial = conversionPlan(proxy, to, units, conversions, [barcode]);
      const evidence =
        initial.source === 'physical-units' ? {} : await off(code);
      const decision = conversionPlan(
        proxy,
        to,
        units,
        conversions,
        [barcode],
        evidence,
      );
      if (decision.factor == null)
        throw Error(
          'Für die vorhandene Barcode-Packung fehlt eine eindeutige Umrechnung. Packungsinhalt in der kontrollierten Zuordnung klären; Bestandseinheit bleibt unverändert.',
          { cause: original },
        );
      pending = {
        product_id: details.product.id,
        from_qu_id: from,
        to_qu_id: to,
        factor: decision.factor,
      };
      amount = Number(barcode.amount) * decision.factor;
      productDiagnostic({
        barcode: code,
        ...evidence,
        package_amount: amount,
        package_unit: to,
        stock_unit: to,
        factor: decision.factor,
        source: decision.source,
        assumption: decision.assumption,
      });
    }
    if (!(amount > 0) || !Number.isFinite(amount) || amount > 1e9)
      throw Error('Barcode ergibt keine sichere Paketmenge.');
    productDiagnostic({
      barcode: code,
      package_amount: amount,
      package_unit: details.product.qu_id_stock,
      stock_unit: details.product.qu_id_stock,
      source: pending ? 'pending-package-conversion' : 'native-barcode',
    });
    return {
      details,
      barcode,
      conversions,
      stockAmount: amount,
      pendingConversion: pending,
    };
  });
}
