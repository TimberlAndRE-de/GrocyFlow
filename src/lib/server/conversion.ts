import { createHash } from 'node:crypto';
import { conversionPlan, type Evidence } from '../conversion-plan';
import type { Barcode } from '../types';
import { grocy } from './grocy';
import { seal, unseal } from './journal';
import { config } from './config';
import { explicitAmount } from '../v03';
import { productDiagnostic, step, upstream } from './logging';
import type { ShoppingSnapshot } from './shopping';
function signature(
  s: ShoppingSnapshot,
  id: string,
  unit: string,
  barcodes: Barcode[],
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        s.products.find((p) => String(p.id) === id),
        unit,
        s.units,
        s.conversions.filter(
          (c) => !c.product_id || String(c.product_id) === id,
        ),
        barcodes.filter((b) => String(b.product_id) === id),
      ]),
    )
    .digest('hex');
}
export async function off(code: string): Promise<Evidence> {
  if (!/^\d{8,14}$/.test(code)) return {};
  try {
    return await upstream(
      'open_food_facts',
      '/external/open-food-facts/product/:barcode',
      'GET',
      async (request) => {
        const r = await request(
          `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name_de,product_name,quantity,product_quantity,product_quantity_unit`,
          {
            headers: { 'User-Agent': 'GrocyFlow/0.3.0-rc.2' },
            redirect: 'error',
            signal: AbortSignal.timeout(8000),
          },
        );
        if (!r.ok) return {};
        const d = await r.json();
        if (d.status !== 1 || !d.product) return {};
        const p = d.product;
        return {
          name: String(p.product_name_de || p.product_name || '').slice(0, 300),
          quantity:
            typeof p.quantity === 'string'
              ? p.quantity.slice(0, 100)
              : undefined,
          product_quantity:
            typeof p.product_quantity === 'number'
              ? p.product_quantity
              : undefined,
          product_quantity_unit:
            typeof p.product_quantity_unit === 'string'
              ? p.product_quantity_unit.slice(0, 40)
              : undefined,
        };
      },
    );
  } catch {
    return {};
  }
}
export async function planFor(
  s: ShoppingSnapshot,
  id: string,
  unit: string,
  input: Record<string, unknown> = {},
  preview = false,
) {
  let reported = false;
  return step('conversion.plan', async () => {
    const child = s.products.find((p) => String(p.id) === id);
    if (!child || !s.units.some((u) => String(u.id) === unit))
      throw Error('Produkt oder Einheit wurde geändert. Bitte neu laden.');
    const barcodes = await grocy<Barcode[]>('objects/product_barcodes');
    const fingerprint = signature(s, id, unit, barcodes);
    let evidence: Evidence = {};
    if (input.proof) {
      const p = unseal(String(input.proof), config().metadataSecret) as {
        purpose: string;
        expires: number;
        fingerprint: string;
        evidence: Evidence;
      };
      if (
        p.purpose !== 'conversion-preview' ||
        p.expires < Date.now() ||
        p.fingerprint !== fingerprint
      )
        throw Error(
          'Paketdaten wurden geändert. Produkttyp erneut wählen; Ihre Eingaben bleiben erhalten.',
        );
      evidence = p.evidence;
    } else if (input.factor == null || input.factor === '') {
      const initial = conversionPlan(
        child,
        unit,
        s.units,
        s.conversions,
        barcodes,
      );
      if (
        ![
          'existing',
          'same-unit',
          'physical-units',
          'barcode-package',
        ].includes(initial.source)
      ) {
        const codes = barcodes.filter((b) => String(b.product_id) === id);
        const selected =
          codes.find((b) => b.barcode === input.barcode) || codes[0];
        if (selected) evidence = await off(selected.barcode);
      }
    }
    try {
      const decision = conversionPlan(
        child,
        unit,
        s.units,
        s.conversions,
        barcodes,
        evidence,
        input.factor,
      );
      const selectedBarcode =
        barcodes.find(
          (b) => String(b.product_id) === id && b.barcode === input.barcode,
        ) || barcodes.find((b) => String(b.product_id) === id);
      let resolvedPackage: number | undefined;
      try {
        if (selectedBarcode)
          resolvedPackage = explicitAmount(
            Number(selectedBarcode.amount),
            String(selectedBarcode.qu_id),
            child,
            s.conversions,
            s.units,
          );
      } catch {
        /* Ambiguous package: log only native amount/unit. */
      }
      productDiagnostic({
        package_amount: resolvedPackage ?? selectedBarcode?.amount,
        package_unit:
          resolvedPackage != null ? child.qu_id_stock : selectedBarcode?.qu_id,
        barcode:
          input.barcode ||
          barcodes.find((b) => String(b.product_id) === id)?.barcode,
        ...evidence,
        stock_unit: child.qu_id_stock,
        parent_unit: unit,
        ...decision,
        rejection: decision.reason,
      });
      if (!preview && decision.needsContent)
        throw Error(
          decision.reason +
            ' Bitte den angezeigten Inhalt ergänzen oder nicht zuordnen.',
        );
      return {
        ...decision,
        proof: seal(
          {
            purpose: 'conversion-preview',
            expires: Date.now() + 10 * 60000,
            fingerprint,
            evidence,
          },
          config().metadataSecret,
        ),
      };
    } catch (e) {
      reported = true;
      productDiagnostic({
        stock_unit: child.qu_id_stock,
        parent_unit: unit,
        rejection: (e as Error).message,
      });
      throw e;
    }
  }).catch((e) => {
    if (!reported)
      productDiagnostic({
        stock_unit: s.products.find((p) => String(p.id) === id)?.qu_id_stock,
        parent_unit: unit,
        rejection: (e as Error).message,
      });
    throw e;
  });
}
