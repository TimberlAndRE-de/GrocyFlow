import {
  quantityEqual,
  receiptAmount,
  virtual,
  type TypedProduct,
} from '#lib/v03.js';
import { step, upstream, operationFailed } from './logging';
import { grocy, unknownBarcode } from './grocy';
import { barcodeAmount, expiry, positive, stockAmount } from '#lib/domain.js';
import type {
  Barcode,
  Conversion,
  Details,
  Entry,
  Location,
  Stock,
  Suggestion,
  Unit,
} from '#lib/types.js';
export const segment = (id: string) => encodeURIComponent(id);
export function id(value: unknown): string {
  if (!/^\d+$/.test(String(value))) throw new Error('Ungültige ID.');
  return String(value);
}
export function barcode(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[\w .+/-]{1,128}$/.test(value) ||
    value === '.' ||
    value === '..'
  )
    throw new Error('Ungültiger Barcode.');
  return value;
}
export async function masterData() {
  return step('master.data', () => masterDataRead());
}
async function masterDataRead() {
  const [units, locations] = await Promise.all([
    grocy<Unit[]>('objects/quantity_units'),
    grocy<Location[]>('objects/locations'),
  ]);
  return { units, locations };
}
export async function inventory() {
  return step('stock.refresh', inventoryRead);
}
async function inventoryRead() {
  const [stock, master, batches] = await Promise.all([
    grocy<Stock[]>('stock'),
    masterData(),
    step('batch.load', () =>
      grocy<Entry[]>('objects/stock?query%5B%5D=amount%3E0'),
    )
      .then((entries) => {
        if (!Array.isArray(entries))
          throw new Error('Ungültige Chargenantwort.');
        return {
          batches: entries
            .filter(
              (b) => Number.isFinite(Number(b.amount)) && Number(b.amount) > 0,
            )
            .map((b) => ({
              id: String(b.id),
              product_id: String(b.product_id),
              amount: Number(b.amount),
              best_before_date: b.best_before_date,
              location_id: String(b.location_id),
              ...(b.due_type != null ? { due_type: b.due_type } : {}),
            })),
          batchError: '',
        };
      })
      .catch(() => {
        operationFailed();
        return {
          batches: [],
          batchError:
            'Chargen konnten nicht geladen werden. Datumsansicht und Datumssortierung sind nicht verfügbar. Bitte aktualisieren.',
        };
      }),
  ]);
  return {
    stock: stock
      .filter((s) => !virtual(s.product as TypedProduct))
      .sort((a, b) => a.product.name.localeCompare(b.product.name, 'de')),
    ...master,
    ...batches,
  };
}
export async function resolveBarcode(code: string) {
  return step('barcode.resolve', () => resolveBarcodeRead(code));
}
async function resolveBarcodeRead(code: string) {
  const details = await grocy<Details>(
    `stock/products/by-barcode/${segment(code)}`,
  );
  const [barcodes, conversions] = await Promise.all([
    grocy<Barcode[]>('objects/product_barcodes'),
    grocy<Conversion[]>('objects/quantity_unit_conversions'),
  ]);
  const exact = barcodes.filter(
    (b) =>
      b.barcode === code && String(b.product_id) === String(details.product.id),
  );
  if (exact.length !== 1)
    throw new Error('Barcode nicht eindeutig zugeordnet. In Grocy prüfen.');
  return {
    details,
    barcode: exact[0],
    conversions,
    stockAmount: barcodeAmount(exact[0], details, conversions),
  };
}
export async function lookup(code: string) {
  return step('barcode.lookup', () => lookupRead(code));
}
async function lookupRead(code: string) {
  try {
    return { known: true as const, ...(await resolveBarcode(code)) };
  } catch (error) {
    if (!unknownBarcode(error)) throw error;
  }
  let suggestion: Suggestion = {};
  let warning = '';
  try {
    const found = await grocy<unknown>(
      `stock/barcodes/external-lookup/${segment(code)}`,
    );
    // Grocy 4.7.1 returns HTTP200/null for an ordinary external lookup miss.
    if (found != null) {
      if (typeof found !== 'object' || Array.isArray(found))
        throw Error('Invalid optional lookup response');
      suggestion = found as Suggestion;
    }
  } catch {
    warning = 'Grocy-Produktsuche nicht verfügbar. Manuelle Anlage möglich.';
  }
  if (!suggestion.name && /^\d{8,14}$/.test(code)) {
    try {
      const data = await upstream(
        'open_food_facts',
        '/external/open-food-facts/product/:barcode',
        'GET',
        async (request) => {
          const response = await request(
            `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name_de,product_name,image_front_url`,
            {
              headers: { 'User-Agent': 'GrocyFlow/0.3.0-rc.3' },
              redirect: 'error',
              signal: AbortSignal.timeout(8000),
            },
          );
          return response.json();
        },
      );
      if (data.status === 1)
        suggestion = {
          name: data.product.product_name_de || data.product.product_name,
          __image_url: data.product.image_front_url,
        };
    } catch {
      warning = 'Produktsuche nicht verfügbar. Bitte Produkt manuell anlegen.';
    }
  }
  // Only an exact HTTPS image host is permitted, never arbitrary lookup URLs.
  suggestion.__image_url = allowedImage(suggestion.__image_url)
    ? suggestion.__image_url
    : undefined;
  return { known: false as const, suggestion, warning };
}
export function allowedImage(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return (
      u.protocol === 'https:' &&
      u.hostname === 'images.openfoodfacts.org' &&
      !u.port &&
      !u.username &&
      !u.password &&
      /\.(jpg|jpeg)$/i.test(u.pathname)
    );
  } catch {
    return false;
  }
}
export async function importImage(productId: string, url: string) {
  if (!allowedImage(url)) throw new Error('Bildquelle nicht erlaubt.');
  const bytes = await step('image.download', () =>
    upstream(
      'open_food_facts',
      '/external/open-food-facts/image',
      'GET',
      async (request) => {
        const response = await request(url, {
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        });
        if (
          !response.ok ||
          !response.headers.get('content-type')?.startsWith('image/jpeg')
        )
          throw new Error('Produktbild nicht verfügbar.');
        const reader = response.body?.getReader();
        if (!reader) throw new Error('Leeres Produktbild.');
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const result = await reader.read();
            if (result.done) break;
            size += result.value.length;
            if (size > 5 * 1024 * 1024) throw new Error('Bild zu groß.');
            chunks.push(result.value);
          }
        } finally {
          await reader.cancel();
        }
        return Buffer.concat(chunks);
      },
    ),
  );
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255)
    throw new Error('Ungültiges JPEG.');
  const filename = `grocyflow-${productId}.jpg`;
  await step('image.upload', () =>
    grocy(
      `files/productpictures/${segment(Buffer.from(filename).toString('base64'))}`,
      'PUT',
      bytes,
      true,
    ),
  );
  await step('image.assign', () =>
    grocy(`objects/products/${productId}`, 'PUT', {
      picture_file_name: filename,
    }),
  );
}
export async function consume(code: string) {
  return step('stock.consume', () => consumeRead(code));
}
async function consumeRead(code: string) {
  const resolved = await resolveBarcode(code);
  if (Number(resolved.details.stock_amount) < resolved.stockAmount)
    throw new Error('Nicht genügend Bestand für diese Barcode-Menge.');
  await grocy(
    `stock/products/${id(resolved.details.product.id)}/consume`,
    'POST',
    { amount: resolved.stockAmount, transaction_type: 'consume' },
  );
  return {
    message: `${resolved.details.product.name}: Verbrauch gebucht.`,
    amount: resolved.stockAmount,
  };
}
export async function add(input: Record<string, unknown>) {
  return step('stock.add', () => addRead(input));
}
async function addRead(input: Record<string, unknown>) {
  const productId = id(input.productId);
  const [details, conversions, master] = await Promise.all([
    grocy<Details>(`stock/products/${productId}`),
    grocy<Conversion[]>('objects/quantity_unit_conversions'),
    masterData(),
  ]);
  const location = id(input.location);
  if (!master.locations.some((l) => String(l.id) === location))
    throw new Error('Lagerort nicht vorhanden.');
  const amount = stockAmount(
    input.amount,
    id(input.unit),
    details,
    conversions,
  );
  const date = expiry(String(input.expiry ?? ''));
  const receipt = await grocy<
    {
      id: string;
      product_id: string;
      amount: number | string;
      transaction_type: string;
    }[]
  >(`stock/products/${productId}/add`, 'POST', {
    amount,
    best_before_date: date,
    location_id: location,
    ...(input.requireReceipt === true ? { stock_label_type: 0 } : {}),
  });
  const confirmed =
    input.requireReceipt === true
      ? receiptAmount(receipt, productId, amount, 'purchase')
      : amount;
  return {
    message: `${details.product.name}: Einlagerung gebucht.`,
    amount: confirmed,
  };
}
export class PartialCreationError extends Error {
  constructor(
    public productId: string | null,
    public stage: string,
  ) {
    super(
      `Produktanlage bei „${stage}“ unterbrochen.${productId ? ` Produkt-ID ${productId} wurde bereits angelegt.` : ' Ob das Produkt angelegt wurde, ist möglicherweise unklar.'} Noch keine Einlagerung erfolgt. Bitte in Grocy prüfen und vervollständigen; nicht erneut anlegen.`,
    );
  }
}
const pendingCreations = new Set<string>();
const failedCreations = new Map<string, PartialCreationError>();
export async function createProduct(input: Record<string, unknown>) {
  const code = barcode(input.barcode);
  const previous = failedCreations.get(code);
  if (previous) throw previous;
  if (pendingCreations.has(code))
    throw new Error('Produktanlage für diesen Barcode läuft bereits.');
  if (failedCreations.size >= 10000)
    throw new Error(
      'Zu viele unterbrochene Produktanlagen. Bitte Grocy prüfen.',
    );
  pendingCreations.add(code);
  try {
    return await step('product.create', () => createProductSteps(input));
  } catch (e) {
    if (e instanceof PartialCreationError) failedCreations.set(code, e);
    throw e;
  } finally {
    pendingCreations.delete(code);
  }
}
async function createProductSteps(input: Record<string, unknown>) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 200)
    throw new Error('Produktname fehlt oder ist zu lang.');
  const code = barcode(input.barcode);
  const unit = id(input.unit);
  const purchase = id(input.purchaseUnit);
  const location = id(input.location);
  const factor = purchase === unit ? 1 : positive(input.factor);
  const master = await masterData();
  if (
    ![unit, purchase].every((u) =>
      master.units.some((x) => String(x.id) === u),
    ) ||
    !master.locations.some((l) => String(l.id) === location)
  )
    throw new Error('Einheit oder Lagerort ungültig.');
  // A concurrent creation must never knowingly create a second product for the barcode.
  try {
    await grocy(`stock/products/by-barcode/${segment(code)}`);
    throw new Error('Barcode wurde inzwischen zugeordnet. Bitte neu scannen.');
  } catch (e) {
    if (!unknownBarcode(e)) throw e;
  }
  let productId: string | null = null;
  let stage = 'Produkt';
  try {
    const result = await grocy<{ created_object_id: string }>(
      'objects/products',
      'POST',
      {
        name,
        location_id: location,
        qu_id_purchase: purchase,
        qu_id_stock: unit,
        qu_id_consume: purchase,
        qu_id_price: purchase,
      },
    );
    productId = id(result.created_object_id);
    if (purchase !== unit) {
      stage = 'Mengenumrechnung';
      const conversions = await grocy<(Conversion & { id: string })[]>(
        'objects/quantity_unit_conversions',
      );
      const conversion = conversions.find(
        (c) =>
          String(c.product_id) === productId &&
          String(c.from_qu_id) === purchase &&
          String(c.to_qu_id) === unit,
      );
      if (!conversion)
        throw new Error('Automatisch erzeugte Umrechnung fehlt.');
      await grocy(
        `objects/quantity_unit_conversions/${id(conversion.id)}`,
        'PUT',
        { factor },
      );
      const details = await grocy<Details>(`stock/products/${productId}`);
      if (
        !quantityEqual(
          Number(details.qu_conversion_factor_purchase_to_stock),
          factor,
        )
      )
        throw new Error('Umrechnung nicht bestätigt.');
    }
    stage = 'Barcode';
    await step('barcode.create', () =>
      grocy('objects/product_barcodes', 'POST', {
        product_id: productId,
        barcode: code,
        qu_id: purchase,
        amount: purchase === unit ? positive(input.packageAmount || 1) : 1,
      }),
    );
  } catch {
    throw new PartialCreationError(productId, stage);
  }
  let warning = '';
  if (input.imageUrl) {
    try {
      await importImage(productId, String(input.imageUrl));
    } catch {
      warning = `Produkt ${productId} und Barcode angelegt; Bildimport fehlgeschlagen. Bild bei Bedarf in Grocy ergänzen.`;
    }
  }
  return {
    productId,
    master,
    warning,
    message: 'Produkt und Barcode angelegt. Jetzt Einlagerung bestätigen.',
  };
}
export async function entries(productId: string) {
  return step('batch.load', () =>
    grocy<Entry[]>(`stock/products/${id(productId)}/entries`),
  );
}
