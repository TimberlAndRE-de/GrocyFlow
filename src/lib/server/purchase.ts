import { checkpoint, STATE_FIELD } from './journal';
import { allocation, receiptAmount } from '#lib/v03.js';
import { grocy } from './grocy';
import { resolveBarcode, add, createProduct } from './workflows';
import { shopping, typeAction, fulfill } from './shopping';
import {
  parentFactor,
  compatible,
  explicitAmount,
  virtual,
  type TypedProduct,
} from '#lib/v03.js';
export async function purchase(input: Record<string, unknown>) {
  if (typeof input.barcode !== 'string')
    throw Error('Barcode fehlt. Bitte neu scannen.');
  const resolved = await resolveBarcode(input.barcode);
  const product = resolved.details.product as TypedProduct;
  if (
    virtual(product) ||
    Number(product.enable_tare_weight_handling || 0) !== 0
  )
    throw Error('Dieser Produkttyp unterstützt keine sichere Paketbuchung.');
  if (
    String(input.productId) !== String(product.id) ||
    String(input.stockUnit) !== String(product.qu_id_stock) ||
    Number(input.packageAmount) !== resolved.stockAmount
  )
    throw Error('Paketdaten wurden geändert. Bitte neu scannen.');
  let before = await shopping();
  const exact = explicitAmount(
    Number(resolved.barcode.amount),
    String(resolved.barcode.qu_id),
    product,
    resolved.conversions,
    before.units,
  );
  if (exact !== resolved.stockAmount)
    throw Error('Paketumrechnung widersprüchlich.');
  const existing = String(product.parent_product_id || '');
  const selected = String(input.parentId || '');
  if (existing && selected !== existing)
    throw Error('Produkttyp wurde geändert. Bitte neu scannen.');
  if (!existing && selected) {
    if (input.confirmType !== true)
      throw Error('Produkttyp ausdrücklich bestätigen.');
    await typeAction({
      action: 'assign',
      id: product.id,
      previous: '',
      parentId: selected,
    });
    before = await shopping();
  }
  const parentId = existing || selected;
  let factor = 1;
  if (parentId) {
    const parent = before.types.find((p) => String(p.id) === parentId);
    if (!parent || before.invalid.includes(parentId))
      throw Error('Produkttyp enthält ungültige Umrechnungen.');
    factor = parentFactor(product, parent, before.conversions);
    compatible(
      String(product.qu_id_stock),
      String(parent.qu_id_stock),
      before.units,
      factor,
    );
  }
  const demandBefore = before.items.find(
    (i) => i.kind === 'demand' && i.productId === parentId,
  );
  await checkpoint({
    purpose: 'purchase-allocation',
    productId: String(product.id),
    stockUnit: String(product.qu_id_stock),
    parentId,
    parentFactor: factor,
    requestedStockAmount: resolved.stockAmount,
    stockBefore: Number(resolved.details.stock_amount),
    automaticBefore: demandBefore?.auto || 0,
    manualBefore: demandBefore?.manual || 0,
    packagesBefore: demandBefore?.packages || 0,
    demandRowId: demandBefore?.id || null,
    ownedStateBefore:
      before.rows.find((r) => String(r.id) === demandBefore?.id)?.userfields?.[
        STATE_FIELD
      ] || null,
    plannedAdditional: allocation(
      demandBefore?.auto || 0,
      demandBefore?.manual || 0,
      demandBefore?.packages || 0,
      resolved.stockAmount * factor,
    ),
  });
  const booked = await add({
    productId: product.id,
    requireReceipt: true,
    amount: resolved.barcode.amount,
    unit: resolved.barcode.qu_id,
    location: input.location,
    expiry: input.expiry,
  });
  if (parentId) await fulfill(parentId, booked.amount * factor, before);
  return {
    message: `${product.name}: Einlagerung gebucht (eine Packung).`,
    amount: resolved.stockAmount,
  };
}
export async function confirmedConsume(code: string) {
  const checked = await resolveBarcode(code);
  const before = await shopping();
  const product = checked.details.product as TypedProduct;
  if (
    virtual(product) ||
    Number(product.enable_tare_weight_handling || 0) !== 0
  )
    throw Error('Keine sichere Paketbuchung für dieses Produkt.');
  const exact = explicitAmount(
    Number(checked.barcode.amount),
    String(checked.barcode.qu_id),
    product,
    checked.conversions,
    before.units,
  );
  if (exact !== checked.stockAmount)
    throw Error('Paketumrechnung widersprüchlich.');
  if (product.parent_product_id) {
    const parent = before.types.find(
      (p) => String(p.id) === String(product.parent_product_id),
    );
    if (!parent || before.invalid.includes(String(parent.id)))
      throw Error('Ungültige Typzuordnung.');
    compatible(
      String(product.qu_id_stock),
      String(parent.qu_id_stock),
      before.units,
      parentFactor(product, parent, before.conversions),
    );
  }
  if (Number(checked.details.stock_amount) < checked.stockAmount)
    throw Error('Nicht genügend Bestand für diese Packung.');
  await checkpoint({
    purpose: 'consume',
    productId: String(product.id),
    stockUnit: String(product.qu_id_stock),
    stockBefore: Number(checked.details.stock_amount),
    requestedStockAmount: checked.stockAmount,
  });
  const receipt = await grocy(
    'stock/products/' + product.id + '/consume',
    'POST',
    {
      amount: checked.stockAmount,
      transaction_type: 'consume',
      allow_subproduct_substitution: false,
    },
  );
  const actual = receiptAmount(
    receipt,
    String(product.id),
    checked.stockAmount,
    'consume',
  );
  const { reconcile } = await import('./shopping');
  await reconcile();
  return { message: product.name + ': Verbrauch gebucht.', amount: actual };
}

export async function packageMetadata(code: string) {
  const { lookup } = await import('./workflows');
  const result = await lookup(code);
  if (result.known) {
    const units = await grocy<import('#lib/types.js').Unit[]>(
      'objects/quantity_units',
    );
    explicitAmount(
      Number(result.barcode.amount),
      String(result.barcode.qu_id),
      result.details.product,
      result.conversions,
      units,
    );
    return result;
  }
  const { packageSize, packageUnit } = await import('#lib/v03.js');
  const suggestion = result.suggestion;
  let size = packageSize(suggestion.__package_quantity);
  if (!size && /^\d{8,14}$/.test(code)) {
    try {
      const { upstream } = await import('./logging');
      const data = await upstream(
        'open_food_facts',
        '/external/open-food-facts/product/:barcode',
        'GET',
        async (request) => {
          const response = await request(
            `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name_de,product_name,quantity,product_quantity,product_quantity_unit,image_front_url`,
            {
              headers: { 'User-Agent': 'GrocyFlow/0.3.0-rc.1' },
              redirect: 'error',
              signal: AbortSignal.timeout(8000),
            },
          );
          if (!response.ok) throw Error();
          return response.json();
        },
      );
      if (data.status === 1) {
        const p = data.product;
        if (!suggestion.name)
          suggestion.name = p.product_name_de || p.product_name;
        size = packageSize(p.quantity);
        if (
          !p.quantity &&
          p.product_quantity != null &&
          typeof p.product_quantity_unit === 'string'
        )
          size = packageSize(
            String(p.product_quantity) + ' ' + p.product_quantity_unit,
          );
        if (!suggestion.__image_url) {
          const { allowedImage } = await import('./workflows');
          if (allowedImage(p.image_front_url))
            suggestion.__image_url = p.image_front_url;
        }
      }
    } catch {
      /* Explicit manual clarification remains available. */
    }
  }
  const units = await grocy<import('#lib/types.js').Unit[]>(
    'objects/quantity_units',
  );
  const unitId = size ? packageUnit(size, units) : null;
  return {
    ...result,
    package: size ? { amount: size.amount, unitId, unit: size.unit } : null,
  };
}

export async function createPackagedProduct(input: Record<string, unknown>) {
  const { positive } = await import('#lib/domain.js');
  positive(input.packageAmount);
  let unit = String(input.unit);
  if (unit.startsWith('auto:')) {
    const { packageUnit } = await import('#lib/v03.js');
    const base = unit.slice(5);
    if (!['g', 'ml', 'count'].includes(base))
      throw Error('Unbekannte Einheit.');
    const units = await grocy<import('#lib/types.js').Unit[]>(
      'objects/quantity_units',
    );
    const found = packageUnit(
      { amount: 1, unit: base as 'g' | 'ml' | 'count' },
      units,
      true,
    );
    if (found) unit = found;
    else {
      const name =
        base === 'g' ? 'Gramm' : base === 'ml' ? 'Milliliter' : 'Stück';
      if (
        units.some(
          (u) =>
            u.name.toLocaleLowerCase('de') === name.toLocaleLowerCase('de'),
        )
      )
        throw Error('Einheit mehrdeutig. Bitte vorhandene Einheit auswählen.');
      const result = await grocy<{ created_object_id: string }>(
        'objects/quantity_units',
        'POST',
        { name, name_plural: name },
      );
      unit = String(result.created_object_id);
    }
  }
  return createProduct({ ...input, unit, purchaseUnit: unit, factor: 1 });
}
