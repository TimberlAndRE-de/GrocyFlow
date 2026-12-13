import { createHash } from 'node:crypto';
import type { Barcode, Conversion, Entry, Unit } from '../types';
import {
  explicitAmount,
  quantityEqual,
  receiptAmount,
  virtual,
  type TypedProduct,
} from '../v03';
import { grocy } from './grocy';
import { checkpoint } from './journal';
import { id } from './workflows';
import { reconcile, shopping, publicShopping } from './shopping';
import { step } from './logging';
type Physical = Entry & { stock_id: string; product_id: string };
function revision(row: Physical, product: TypedProduct) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        row,
        product.qu_id_stock,
        product.enable_tare_weight_handling || 0,
      ]),
    )
    .digest('hex');
}
async function selected(entryId: string) {
  const row = await grocy<Physical>('objects/stock/' + id(entryId));
  if (
    !row ||
    String(row.id) !== entryId ||
    !/^[a-zA-Z0-9_-]+$/.test(row.stock_id || '') ||
    row.stock_id === 'default' ||
    !/^[1-9]\d*$/.test(String(row.location_id || '')) ||
    !Number.isFinite(Number(row.amount)) ||
    !(Number(row.amount) > 0)
  )
    throw Error(
      'Diese Charge ist nicht mehr verfügbar. Bestand aktualisieren.',
    );
  const [product, rows] = await Promise.all([
    grocy<TypedProduct>('objects/products/' + id(row.product_id)),
    grocy<Physical[]>(
      'objects/stock?query%5B%5D=product_id%3D' + id(row.product_id),
    ),
  ]);
  if (
    virtual(product) ||
    Number(product.enable_tare_weight_handling || 0) !== 0
  )
    throw Error('Diese Charge unterstützt keinen sicheren Einzelverbrauch.');
  if (
    rows.filter(
      (r) =>
        r.stock_id === row.stock_id &&
        String(r.location_id) === String(row.location_id),
    ).length !== 1
  )
    throw Error(
      'Charge ist über mehrere Einträge verteilt. Keine eindeutige Auswahl möglich; nichts wurde verbraucht.',
    );
  return { row, product, rows, revision: revision(row, product) };
}
export async function batchPreview(entryId: string) {
  const s = await selected(entryId);
  const [barcodes, conversions, units] = await Promise.all([
    grocy<Barcode[]>('objects/product_barcodes'),
    grocy<Conversion[]>('objects/quantity_unit_conversions_resolved'),
    grocy<Unit[]>('objects/quantity_units'),
  ]);
  const amounts = barcodes
    .filter((b) => String(b.product_id) === String(s.product.id))
    .map((b) => {
      try {
        return explicitAmount(
          Number(b.amount),
          String(b.qu_id),
          s.product,
          conversions,
          units,
        );
      } catch {
        return NaN;
      }
    });
  const defaultAmount =
    amounts.length &&
    amounts.every((n) => n > 0 && quantityEqual(n, amounts[0])) &&
    amounts[0] <= Number(s.row.amount)
      ? amounts[0]
      : null;
  return {
    row: s.row,
    product: s.product,
    revision: s.revision,
    defaultAmount,
  };
}
export async function batchConsume(input: Record<string, unknown>) {
  return step('batch.consume', async () => {
    const guard = await shopping();
    const s = await selected(id(input.entryId));
    if (
      s.product.parent_product_id &&
      guard.invalid.includes(String(s.product.parent_product_id))
    )
      throw Error(
        'Produkttyp hat eine unklare Umrechnung. Erst Zuordnung pruefen.',
      );
    const amount = Number(input.amount);
    if (
      s.revision !== input.revision ||
      String(s.product.qu_id_stock) !== String(input.stockUnit)
    )
      throw Error(
        'Charge wurde inzwischen geändert. Dialog neu öffnen; nichts wurde verbraucht.',
      );
    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > Number(s.row.amount)
    )
      throw Error(
        'Menge muss positiv sein und darf den verfügbaren Chargenbestand nicht überschreiten.',
      );
    await checkpoint({
      purpose: 'targeted-batch-consume',
      rowBefore: s.row,
      stockUnit: s.product.qu_id_stock,
      requestedStockAmount: amount,
    });
    const receipt = await grocy<
      { stock_id: string; location_id: string; best_before_date: string }[]
    >('stock/products/' + s.product.id + '/consume', 'POST', {
      amount,
      stock_entry_id: s.row.stock_id,
      location_id: s.row.location_id,
      transaction_type: 'consume',
      allow_subproduct_substitution: false,
    });
    receiptAmount(receipt, String(s.product.id), amount, 'consume');
    if (
      receipt.some(
        (r) =>
          r.stock_id !== s.row.stock_id ||
          String(r.location_id) !== String(s.row.location_id) ||
          r.best_before_date !== s.row.best_before_date,
      )
    )
      throw Error(
        'Chargenbestätigung widersprüchlich. Nicht erneut buchen; Wartung erforderlich.',
      );
    const rows = await grocy<Physical[]>(
      'objects/stock?query%5B%5D=product_id%3D' + s.product.id,
    );
    const after = rows.find((r) => String(r.id) === String(s.row.id));
    if (
      Math.abs(Number(after?.amount || 0) - (Number(s.row.amount) - amount)) >
        1e-8 ||
      s.rows
        .filter((r) => String(r.id) !== String(s.row.id))
        .some(
          (r) =>
            Number(rows.find((a) => String(a.id) === String(r.id))?.amount) !==
            Number(r.amount),
        )
    )
      throw Error(
        'Chargenbestand nach Verbrauch unklar. Nicht erneut buchen; Wartung erforderlich.',
      );
    const updatedShopping = await reconcile(undefined, {
      before: guard,
      productId: String(s.product.id),
    });
    return {
      message: s.product.name + ': ausgewählte Charge verbraucht.',
      amount,
      shopping: publicShopping(updatedShopping),
    };
  });
}
