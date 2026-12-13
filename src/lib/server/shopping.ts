import { planFor } from './conversion';
import { step } from './logging';
import { createHash, randomUUID } from 'node:crypto';
import { grocy, rawGrocy, GrocyError } from './grocy';
import { config } from './config';
import {
  checkpoint,
  coordinated,
  serialize,
  journal,
  seal,
  unseal,
  currentOperation,
  operationRows,
  VerifiedPreStockPartial,
  STATE_FIELD,
  JOURNAL_PREFIX,
  type NativeRow,
} from './journal';
import {
  flatChild,
  parentFactor,
  compatible,
  virtual,
  nonnegative,
  allocation,
  quantityEqual,
  nativeShortage,
  type Demand,
  type TypedProduct,
} from '#lib/v03.js';
import type { Conversion, Unit } from '#lib/types.js';
export interface ShoppingSnapshot {
  products: TypedProduct[];
  conversions: Conversion[];

  units: Unit[];
  rows: NativeRow[];
  missing: { id: string; amount_missing: number | string }[];
  revision: string;
  pending: string[];
  invalid: string[];
  items: ShoppingItem[];
  types: TypedProduct[];
}
export interface ShoppingItem {
  id: string;
  productId: string | null;
  name: string;
  auto: number;
  manual: number;
  unknown: boolean;
  packages: number;
  amount: number;
  done: boolean;
  managed: boolean;
  unit: string;
  revision: string;
  kind: 'demand' | 'free' | 'native';
  legacyAmount?: string;
}
function settings() {
  const c = config();
  if (c.metadataSecret.length < 32)
    throw Error('Metadaten-Schlüssel fehlt oder ist zu kurz.');
  if (!c.exclusive || !/^\d+$/.test(c.listId) || Number(c.listId) <= 0)
    throw Error(
      'Einkaufsliste und exklusiven Schreibbetrieb in der Serverkonfiguration aktivieren.',
    );
  return c;
}
export async function provision() {
  const c = settings();
  const [lists, fields, user] = await Promise.all([
    rawGrocy<{ id: string }[]>('objects/shopping_lists'),
    rawGrocy<{ entity: string; name: string; type: string }[]>(
      'objects/userfields',
    ),
    rawGrocy<Record<string, unknown>>('user/settings'),
  ]);
  if (!lists.some((l) => String(l.id) === c.listId))
    throw Error('Konfigurierte Einkaufsliste existiert nicht.');
  if (
    user.shopping_list_auto_add_below_min_stock_amount !== false &&
    user.shopping_list_auto_add_below_min_stock_amount !== 0
  )
    throw Error(
      'Native automatische Einkaufslisten-Änderungen für den API-Benutzer deaktivieren.',
    );
  const matching = fields.filter(
    (f) => f.entity === 'shopping_list' && f.name === STATE_FIELD,
  );
  if (matching.length === 1 && matching[0].type === 'text-multi-line')
    return true;
  if (matching.length)
    throw Error('GrocyFlow-Userfield-Schema widersprüchlich.');
  return false;
}
const ROW_STATE_PREFIX = 'GFS4_';
export function readState(row: NativeRow): Demand | null {
  const atomic = row.note?.startsWith(ROW_STATE_PREFIX);
  const value = atomic
    ? row.note!.slice(ROW_STATE_PREFIX.length)
    : row.userfields?.[STATE_FIELD];
  if (value == null || value === '') {
    if (atomic || row.note?.startsWith('GFR3_'))
      throw Error(
        'Verwaltete Einkaufs-Metadaten fehlen. Wartung erforderlich.',
      );
    return null;
  }
  if (typeof value !== 'string') throw Error('Ungültige Einkaufs-Metadaten.');
  const d = unseal(value, config().metadataSecret) as Demand;
  if (
    !d.scope ||
    d.scope.row !== String(row.id) ||
    d.scope.list !== String(row.shopping_list_id) ||
    d.scope.product !== String(row.product_id ?? '') ||
    (!atomic && d.expectedNote !== String(row.note || '')) ||
    (atomic && d.scope.unit !== String(row.qu_id ?? ''))
  )
    throw Error('Einkaufs-Metadaten an falscher Zeile.');
  if (
    d.v !== 3 ||
    !['free', 'demand'].includes(d.kind) ||
    (d.kind === 'free' && row.product_id != null) ||
    (d.kind === 'demand' && !/^[1-9]\d*$/.test(String(row.product_id))) ||
    !Number.isSafeInteger(d.unknown) ||
    d.unknown < 0 ||
    d.unknown > 10000 ||
    typeof d.revision !== 'string' ||
    !Number.isFinite(d.manual) ||
    d.manual < 0 ||
    d.manual > 1e9 ||
    !Number.isFinite(d.expectedAmount) ||
    d.expectedAmount < 0 ||
    ![0, 1].includes(d.expectedDone)
  )
    throw Error('Einkaufs-Metadaten widersprüchlich.');
  if (
    !quantityEqual(Number(row.amount), d.expectedAmount) ||
    Number(row.done || 0) !== d.expectedDone
  )
    throw Error(
      'Unerwartete Änderung an einer verwalteten Einkaufszeile. Wartung erforderlich.',
    );
  return d;
}
export async function shopping(): Promise<ShoppingSnapshot> {
  return step('shopping.snapshot', shoppingRead);
}
async function shoppingRead(): Promise<ShoppingSnapshot> {
  const c = settings();
  const [products, conversions, rows, volatile, units] = await Promise.all([
    grocy<TypedProduct[]>('objects/products'),
    grocy<Conversion[]>('objects/quantity_unit_conversions_resolved'),
    grocy<NativeRow[]>(
      'objects/shopping_list?query%5B%5D=shopping_list_id%3D' + c.listId,
    ),
    grocy<{
      missing_products: { id: string; amount_missing: number | string }[];
    }>('stock/volatile'),
    grocy<Unit[]>('objects/quantity_units'),
  ]);
  return projectShopping({
    products,
    conversions,
    rows,
    units,
    missing: volatile.missing_products,
  });
}
function projectShopping({
  products,
  conversions,
  rows,
  units,
  missing,
}: Pick<
  ShoppingSnapshot,
  'products' | 'conversions' | 'rows' | 'units' | 'missing'
>): ShoppingSnapshot {
  const c = settings();
  const volatile = { missing_products: missing };
  if (rows.some((r) => String(r.shopping_list_id) !== c.listId))
    throw Error('Einkaufslisten-Zuordnung unerwartet.');
  const history = journal(rows, c.metadataSecret, c.listId);
  const types = products.filter(
    (p) =>
      virtual(p) && Number(p.cumulate_min_stock_amount_of_sub_products) === 1,
  );
  const invalid: string[] = [];
  for (const parent of types) {
    try {
      if (parent.parent_product_id) throw Error();
      for (const child of products.filter(
        (p) => String(p.parent_product_id) === String(parent.id),
      )) {
        flatChild(child, products);
        compatible(
          String(child.qu_id_stock),
          String(parent.qu_id_stock),
          units,
          parentFactor(child, parent, conversions),
        );
      }
    } catch {
      invalid.push(String(parent.id));
    }
  }
  const items: ShoppingItem[] = [];
  const managedParents = new Set<string>();
  for (const row of rows) {
    if (row.note?.startsWith(JOURNAL_PREFIX)) continue;
    const d = readState(row);
    const product = products.find(
      (p) => String(p.id) === String(row.product_id),
    );
    if (
      d?.kind === 'demand' &&
      (!product ||
        !virtual(product) ||
        String(row.qu_id) !== String(product.qu_id_stock))
    )
      throw Error('Produkttyp oder Einheit einer Einkaufszeile verändert.');
    if (d?.kind === 'free' && row.product_id != null)
      throw Error('Freitext-Zuordnung verändert.');
    const automatic =
      d?.kind === 'demand' && !invalid.includes(String(row.product_id))
        ? nativeShortage(
            volatile.missing_products.find(
              (p) => String(p.id) === String(row.product_id),
            )?.amount_missing || 0,
            product?.min_stock_amount || 0,
          )
        : 0;
    if (d?.kind === 'demand') {
      if (managedParents.has(String(row.product_id)))
        throw Error('Doppelte verwaltete Produkttyp-Zeilen.');
      managedParents.add(String(row.product_id));
    }
    items.push({
      id: String(row.id),
      productId: row.product_id == null ? null : String(row.product_id),
      name:
        d?.kind === 'free'
          ? d.text!
          : product?.name || row.note || 'Vorhandener Eintrag',
      auto: automatic,
      manual: d?.manual || 0,
      unknown: (d?.unknown || 0) > 0,
      packages: d?.unknown || 0,
      amount: automatic + (d?.manual || 0),
      done: Number(row.done || 0) === 1,
      managed: !!d,
      unit:
        d?.kind === 'demand'
          ? String(product!.qu_id_stock)
          : String(row.qu_id ?? ''),
      legacyAmount: d ? undefined : String(row.amount),
      revision: d?.revision || '',
      kind: d?.kind || 'native',
    });
  }
  for (const parent of types) {
    const id = String(parent.id);
    const auto = invalid.includes(id)
      ? 0
      : nativeShortage(
          volatile.missing_products.find((p) => String(p.id) === id)
            ?.amount_missing || 0,
          parent.min_stock_amount || 0,
        );
    if (auto > 0 && !managedParents.has(id))
      items.push({
        id: 'type-' + id,
        productId: id,
        name: parent.name,
        auto,
        manual: 0,
        unknown: false,
        packages: 0,
        amount: auto,
        done: false,
        managed: true,
        unit: parent.qu_id_stock,
        revision: createHash('sha256')
          .update(
            JSON.stringify([
              parent,
              auto,
              products.filter(
                (p) => String(p.parent_product_id) === String(parent.id),
              ),
              conversions,
            ]),
          )
          .digest('hex'),
        kind: 'demand',
      });
  }
  return {
    products,
    conversions,
    units,
    rows,
    missing: volatile.missing_products,
    revision: createHash('sha256')
      .update(
        JSON.stringify([
          rows
            .filter((r) => !r.note?.startsWith(JOURNAL_PREFIX))
            .map((r) => ({
              id: String(r.id),
              list: String(r.shopping_list_id),
              product: String(r.product_id || ''),
              unit: String(r.qu_id || ''),
              amount: Number(r.amount),
              done: Number(r.done || 0),
              note: r.note || '',
              state: r.userfields?.[STATE_FIELD] || null,
            })),
          volatile.missing_products,
          products,
          conversions,
        ]),
      )
      .digest('hex'),
    pending: history.pending.filter((op) => op !== currentOperation()),
    invalid,
    items: items.filter(
      (i) =>
        i.kind === 'native' || i.kind === 'free' || i.amount > 0 || i.unknown,
    ),
    types,
  };
}
export async function mutate<T>(
  op: string,
  kind: string,
  task: () => Promise<T>,
  plan: Record<string, unknown> = {},
) {
  return serialize(async () => {
    await provision();
    const c = settings();
    return coordinated(
      rawGrocy,
      c.metadataSecret,
      c.listId,
      op,
      kind,
      task,
      plan,
    );
  });
}
async function stateWrite(row: NativeRow, d: Demand) {
  const note =
    ROW_STATE_PREFIX +
    seal(
      {
        ...d,
        expectedNote: undefined,
        scope: {
          row: String(row.id),
          list: String(row.shopping_list_id),
          product: String(row.product_id ?? ''),
          unit: String(row.qu_id ?? ''),
        },
      },
      settings().metadataSecret,
    );
  await grocy('objects/shopping_list/' + row.id, 'PUT', {
    note,
    amount: d.expectedAmount,
    done: d.expectedDone,
  });
  row.note = note;
  row.amount = d.expectedAmount;
  row.done = d.expectedDone;
}
async function createRow(
  parent: TypedProduct | null,
  text: string,
  d: Demand,
): Promise<NativeRow> {
  const c = settings();
  const marker = 'GFR3_' + randomUUID();
  const note = marker + (text ? ' ' + text : '');
  const target = { ...d, ...(d.kind === 'free' ? { text } : {}) };
  await checkpoint({
    purpose: 'create-shopping-row',
    marker,
    target,
    productId: parent?.id || null,
    unit: parent?.qu_id_stock || null,
  });
  const result = await grocy<{ created_object_id: string }>(
    'objects/shopping_list',
    'POST',
    {
      shopping_list_id: c.listId,
      product_id: parent?.id || null,
      qu_id: parent?.qu_id_stock || null,
      amount: d.expectedAmount,
      done: d.expectedDone,
      note,
    },
  );
  const id = String(result.created_object_id);
  if (!/^[1-9]\d*$/.test(id))
    throw Error('Neue Einkaufszeile nicht bestätigt.');
  const row = await grocy<NativeRow>('objects/shopping_list/' + id);
  if (
    String(row.shopping_list_id) !== c.listId ||
    String(row.product_id ?? '') !== String(parent?.id || '') ||
    !quantityEqual(Number(row.amount), d.expectedAmount) ||
    Number(row.done || 0) !== d.expectedDone ||
    !row.note?.startsWith(marker)
  )
    throw Error('Neue Einkaufszeile widersprüchlich.');
  await stateWrite(row, target);
  return row;
}

function demand(
  manual = 0,
  unknown = 0,
  amount = manual,
  done = 0,
  kind: Demand['kind'] = 'demand',
): Demand {
  return {
    v: 3,
    kind,
    manual,
    unknown,
    expectedAmount: amount,
    expectedDone: done,
    revision: randomUUID(),
  };
}
function current(s: ShoppingSnapshot, input: Record<string, unknown>) {
  const item = s.items.find((i) => i.id === String(input.id));
  if (!item || !item.managed || item.revision !== String(input.revision || ''))
    throw Error('Einkaufsliste wurde geändert. Bitte neu laden.');
  return item;
}
export async function shoppingAction(input: Record<string, unknown>) {
  // Existing-row checks cannot alter automatic/manual quantities or product assignment.
  // The coordinator already verified the full journal and read these rows in the queue.
  if (
    input.action === 'check' &&
    operationRows()
      ?.find((r) => String(r.id) === String(input.id))
      ?.note?.startsWith(ROW_STATE_PREFIX)
  ) {
    const rows = operationRows();
    const row = rows?.find((r) => String(r.id) === String(input.id));
    if (!row || String(row.shopping_list_id) !== settings().listId)
      throw Error('Einkaufszeile fehlt. Bitte neu laden.');
    const old = readState(row);
    if (!old || old.revision !== input.revision)
      throw Error('Einkaufsliste wurde geändert. Bitte neu laden.');
    const d = {
      ...old,
      revision: randomUUID(),
      expectedDone: input.done === true ? 1 : 0,
    };
    await stateWrite(row, d);
    return {
      id: String(row.id),
      revision: d.revision,
      done: Boolean(d.expectedDone),
    };
  }
  const s = await shopping();
  if (s.pending.length) throw Error('Offene Vorgänge: Wartung erforderlich.');
  const action = input.action;
  if (
    action === 'finish' &&
    input.selection === undefined &&
    input.listRevision !== s.revision
  )
    throw Error('Einkaufsliste wurde geändert. Bitte neu laden.');
  if (action === 'manual') {
    const parent = s.types.find((p) => String(p.id) === String(input.parentId));
    if (!parent || s.invalid.includes(String(parent.id)))
      throw Error('Produkttyp nicht sicher umrechenbar.');
    const amount =
      input.amount == null || input.amount === ''
        ? null
        : nonnegative(input.amount);
    if (amount === 0)
      throw Error('Menge leer lassen oder größer als null eingeben.');
    const item = s.items.find(
      (i) => i.kind === 'demand' && i.productId === String(parent.id),
    );
    const manual = nonnegative((item?.manual || 0) + (amount || 0));
    const unknown = (item?.packages || 0) + (amount === null ? 1 : 0);
    if (unknown > 10000) throw Error('Zu viele offene Packungen.');
    const auto = nativeShortage(
      s.missing.find((m) => String(m.id) === String(parent.id))
        ?.amount_missing || 0,
      parent.min_stock_amount || 0,
    );
    const d = demand(manual, unknown, manual + auto, item?.done ? 1 : 0);
    await checkpoint({
      purpose: 'manual-demand',
      parentId: String(parent.id),
      automaticBefore: auto,
      manualBefore: item?.manual || 0,
      packagesBefore: item?.packages || 0,
      target: d,
      rowId: item?.id || null,
    });
    if (item && !item.id.startsWith('type-')) {
      const row = s.rows.find((r) => String(r.id) === item.id)!;
      await stateWrite(row, d);
    } else await createRow(parent, '', d);
    return;
  }
  if (action === 'free') {
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (/[<>]/.test(text))
      throw Error('Freitext bitte ohne HTML-Zeichen eingeben.');
    if (!text || text.length > 200 || text.startsWith(JOURNAL_PREFIX))
      throw Error('Freitext fehlt oder ist ungültig.');
    await createRow(null, text, demand(0, 0, 1, 0, 'free'));
    return;
  }
  if (action === 'check') {
    const item = current(s, input);
    const done = input.done === true ? 1 : 0;
    if (item.id.startsWith('type-')) {
      const parent = s.types.find((p) => String(p.id) === item.productId)!;
      const next = demand(0, 0, item.auto, done);
      const row = await createRow(parent, '', next);
      return {
        id: String(row.id),
        previousId: item.id,
        revision: next.revision,
        done: Boolean(done),
      };
    } else {
      const row = s.rows.find((r) => String(r.id) === item.id)!;
      const old = readState(row)!;
      const next = { ...old, revision: randomUUID(), expectedDone: done };
      await stateWrite(row, next);
      return {
        id: String(row.id),
        revision: next.revision,
        done: Boolean(done),
      };
    }
    return;
  }
  if (action === 'finish') {
    let selected = s.items.filter((i) => i.managed && i.done);
    if (input.selection !== undefined) {
      if (!Array.isArray(input.selection) || input.selection.length > 200)
        throw Error('Auswahl ungültig. Bitte neu laden.');
      const entries = input.selection as { id?: unknown; revision?: unknown }[];
      if (
        new Set(entries.map((i) => String(i?.id))).size !== entries.length ||
        entries.some(
          (i) =>
            !i ||
            !selected.some(
              (row) => row.id === String(i.id) && row.revision === i.revision,
            ),
        )
      )
        throw Error('Auswahl wurde geändert. Bitte neu laden.');
      selected = selected.filter((row) =>
        entries.some((i) => String(i.id) === row.id),
      );
    }
    for (let offset = 0; offset < selected.length; offset += 20)
      await checkpoint({
        purpose: 'finish-selection',
        rows: selected.slice(offset, offset + 20).map((i) => ({
          id: i.id,
          kind: i.kind,
          state: s.rows
            .find((r) => String(r.id) === i.id)
            ?.note?.startsWith(ROW_STATE_PREFIX)
            ? s.rows.find((r) => String(r.id) === i.id)?.note
            : s.rows.find((r) => String(r.id) === i.id)?.userfields?.[
                STATE_FIELD
              ],
        })),
      });
    for (const item of selected) {
      const row = s.rows.find((r) => String(r.id) === item.id)!;
      if (item.kind === 'free') {
        await grocy('objects/shopping_list/' + row.id, 'DELETE');
      } else {
        const old = readState(row)!;
        await stateWrite(row, {
          ...old,
          revision: randomUUID(),
          expectedDone: 0,
        });
      }
    }
    return;
  }
  throw Error('Ungültige Einkaufsaktion.');
}
interface DemandUpdate {
  rowId: string;
  revision: string;
  manual: number;
  unknown: number;
}
interface StockContext {
  before: ShoppingSnapshot;
  productId: string;
}
export async function reconcile(update?: DemandUpdate, context?: StockContext) {
  return step('shopping.reconcile', () => reconcileRead(update, context));
}
async function reconcileRead(update?: DemandUpdate, context?: StockContext) {
  const s = await shopping();
  if (context) {
    const old = context.before.products.find(
      (p) => String(p.id) === context.productId,
    );
    const current = s.products.find((p) => String(p.id) === context.productId);
    if (
      !old ||
      !current ||
      String(old.qu_id_stock) !== String(current.qu_id_stock) ||
      String(old.parent_product_id || '') !==
        String(current.parent_product_id || '') ||
      Number(old.enable_tare_weight_handling || 0) !==
        Number(current.enable_tare_weight_handling || 0)
    )
      throw Error(
        'Produktdaten nach Bestandsbuchung widersprüchlich. Wartung erforderlich.',
      );
    const parentId = String(old.parent_product_id || '');
    if (parentId) {
      const previousParent = context.before.types.find(
        (p) => String(p.id) === parentId,
      );
      const freshParent = s.types.find((p) => String(p.id) === parentId);
      if (
        !previousParent ||
        !freshParent ||
        s.invalid.includes(parentId) ||
        String(previousParent.qu_id_stock) !==
          String(freshParent.qu_id_stock) ||
        !quantityEqual(
          Number(previousParent.min_stock_amount || 0),
          Number(freshParent.min_stock_amount || 0),
        ) ||
        !quantityEqual(
          parentFactor(old, previousParent, context.before.conversions),
          parentFactor(current, freshParent, s.conversions),
        )
      )
        throw Error(
          'Produkttyp nach Bestandsbuchung widersprüchlich. Wartung erforderlich.',
        );
    }
  }
  if (
    update &&
    !s.rows.some(
      (row) =>
        String(row.id) === update.rowId &&
        readState(row)?.revision === update.revision,
    )
  )
    throw Error('Bedarf wurde unerwartet ge\u00e4ndert. Wartung erforderlich.');
  for (const row of s.rows) {
    if (row.note?.startsWith(JOURNAL_PREFIX)) continue;
    const old = readState(row);
    if (old?.kind !== 'demand') continue;
    const d =
      update && String(row.id) === update.rowId
        ? { ...old, manual: update.manual, unknown: update.unknown }
        : old;
    const id = String(row.product_id);
    if (s.invalid.includes(id)) {
      if (update && String(row.id) === update.rowId)
        throw Error(
          'Bedarf nach Bestandsbuchung nicht sicher umrechenbar. Wartung erforderlich.',
        );
      continue;
    }
    const auto = nativeShortage(
      s.missing.find((m) => String(m.id) === id)?.amount_missing || 0,
      s.types.find((p) => String(p.id) === id)?.min_stock_amount || 0,
    );
    const amount = auto + d.manual;
    if (amount === 0 && !d.unknown) {
      await grocy('objects/shopping_list/' + row.id, 'DELETE');
      s.rows = s.rows.filter((r) => String(r.id) !== String(row.id));
      continue;
    }
    if (d !== old || !quantityEqual(amount, d.expectedAmount)) {
      await stateWrite(row, {
        ...d,
        revision: randomUUID(),
        expectedAmount: amount,
      });
    }
  }
  return projectShopping(s);
}
export async function fulfill(
  parentId: string,
  amount: number,
  before: ShoppingSnapshot,
  productId: string,
) {
  const item = before.items.find(
    (i) => i.kind === 'demand' && i.productId === parentId,
  );
  if (item && !item.id.startsWith('type-')) {
    const row = before.rows.find((r) => String(r.id) === item.id)!;
    const d = readState(row)!;
    const after = allocation(item.auto, d.manual, d.unknown, amount);
    return reconcile(
      { rowId: String(row.id), revision: d.revision, ...after },
      { before, productId },
    );
  }
  return reconcile(undefined, { before, productId });
}
export async function typeAction(
  input: Record<string, unknown>,
  snapshot?: ShoppingSnapshot,
  deferReconcile = false,
): Promise<{ id?: string }> {
  const s = snapshot || (await shopping());
  if (input.action === 'create' || input.action === 'createAssign') {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 200) throw Error('Typname fehlt.');
    const unit = String(input.unit);
    const units = s.units;
    if (!units.some((u) => String(u.id) === unit))
      throw Error('Ungültige Einheit.');
    const child = s.products.find(
      (p) => String(p.id) === String(input.productId),
    );
    if (input.action === 'createAssign' && !child)
      throw Error('Produkt nicht gefunden.');
    if (input.action === 'createAssign') {
      if (
        !child ||
        virtual(child) ||
        String(input.previous || '') !== String(child.parent_product_id || '')
      )
        throw Error('Produktzuordnung wurde geändert. Bitte neu öffnen.');
      flatChild(child!, s.products);
      await planFor(s, String(child!.id), unit, input);
    }
    const locations = child
      ? [{ id: child.location_id }]
      : await grocy<{ id: string }[]>('objects/locations');
    if (!locations.length) throw Error('Kein Lagerort vorhanden.');
    const result = await grocy<{ created_object_id: string }>(
      'objects/products',
      'POST',
      {
        name,
        location_id: locations[0].id,
        qu_id_stock: unit,
        qu_id_purchase: unit,
        qu_id_consume: unit,
        qu_id_price: unit,
        no_own_stock: 1,
        cumulate_min_stock_amount_of_sub_products: 1,
        min_stock_amount: nonnegative(input.minimum || 0),
      },
    );
    const created = {
      id: String(result.created_object_id),
      name,
      location_id: String(locations[0].id),
      qu_id_stock: unit,
      qu_id_purchase: unit,
      qu_id_consume: unit,
      no_own_stock: 1,
      cumulate_min_stock_amount_of_sub_products: 1,
      min_stock_amount: nonnegative(input.minimum || 0),
    };
    if (input.action === 'createAssign')
      await typeAction(
        {
          ...input,
          action: 'assign',
          id: child!.id,
          previous: child!.parent_product_id || '',
          parentId: created.id,
        },
        {
          ...s,
          products: [...s.products, created],
          types: [...s.types, created],
        },
        deferReconcile,
      );
    return { id: created.id };
  }
  if (input.action === 'minimum') {
    const parent = s.types.find((p) => String(p.id) === String(input.id));
    if (!parent || s.invalid.includes(String(parent.id)))
      throw Error('Ungültiger Produkttyp.');
    if (Number(parent.min_stock_amount || 0) !== Number(input.previous))
      throw Error('Mindestbestand wurde geändert. Neu laden.');
    await grocy('objects/products/' + parent.id, 'PUT', {
      min_stock_amount: nonnegative(input.minimum),
    });
    await reconcile();
    return {};
  }
  if (input.action === 'assign') {
    const child = s.products.find((p) => String(p.id) === String(input.id));
    if (
      !child ||
      virtual(child) ||
      String(child.parent_product_id || '') !== String(input.previous || '')
    )
      throw Error('Produktzuordnung wurde geändert. Neu laden.');
    const parentId = String(input.parentId || '');
    if (parentId) {
      flatChild(child, s.products);
      const parent = s.types.find((p) => String(p.id) === parentId);
      if (!parent) throw Error('Ungültiger Produkttyp.');
      if (parent.parent_product_id)
        throw Error('Verschachtelte Typen werden nicht zugeordnet.');
      for (const other of s.products.filter(
        (p) =>
          String(p.parent_product_id) === String(parent.id) &&
          String(p.id) !== String(child.id),
      )) {
        flatChild(other, s.products);
        compatible(
          String(other.qu_id_stock),
          String(parent.qu_id_stock),
          s.units,
          parentFactor(other, parent, s.conversions),
        );
      }
      const decision = await planFor(
        s,
        String(child.id),
        String(parent.qu_id_stock),
        input,
      );
      if (
        String(child.qu_id_stock) !== String(parent.qu_id_stock) &&
        !['existing'].includes(decision.source)
      ) {
        const stockPath = 'objects/stock?query%5B%5D=product_id%3D' + child.id;
        const stockBefore = await grocy<unknown[]>(stockPath);
        await checkpoint({
          purpose: 'conversion-before-assignment',
          productId: child.id,
          parentBefore: child.parent_product_id || null,
          stockBefore,
          intendedFactor: decision.factor,
          from: child.qu_id_stock,
          to: parent.qu_id_stock,
        });
        const created = await grocy<{ created_object_id: string }>(
          'objects/quantity_unit_conversions',
          'POST',
          {
            product_id: child.id,
            from_qu_id: child.qu_id_stock,
            to_qu_id: parent.qu_id_stock,
            factor: decision.factor,
          },
        );
        if (!created || !/^[1-9]\d*$/.test(String(created.created_object_id)))
          throw Error(
            'Neue Umrechnung hat keine bestätigte ID. Wartung erforderlich.',
          );
        let conversions: Conversion[];
        try {
          conversions = await grocy<Conversion[]>(
            'objects/quantity_unit_conversions_resolved',
          );
        } catch (original) {
          if (
            !(original instanceof GrocyError) ||
            !(
              original.failureKind === 'transport' ||
              original.timedOut ||
              (original.failureKind === 'http' && original.status >= 500)
            )
          )
            throw original;
          // Reads may be retried for verification; the conversion create is NEVER retried.
          let verified = false;
          try {
            const id = String(created.created_object_id);
            if (!/^[1-9]\d*$/.test(id))
              throw Error('Conversion ID invalid', { cause: original });
            const [stored, effective, fresh, after] = await Promise.all([
              grocy<Conversion>('objects/quantity_unit_conversions/' + id),
              grocy<Conversion[]>('objects/quantity_unit_conversions_resolved'),
              grocy<TypedProduct>('objects/products/' + child.id),
              grocy<unknown[]>(stockPath),
            ]);
            verified =
              String(stored.product_id) === String(child.id) &&
              String(stored.from_qu_id) === String(child.qu_id_stock) &&
              String(stored.to_qu_id) === String(parent.qu_id_stock) &&
              quantityEqual(Number(stored.factor), Number(decision.factor)) &&
              quantityEqual(
                parentFactor(child, parent, effective),
                Number(decision.factor),
              ) &&
              String(fresh.parent_product_id || '') ===
                String(child.parent_product_id || '') &&
              String(fresh.qu_id_stock) === String(child.qu_id_stock) &&
              String(fresh.qu_id_purchase) === String(child.qu_id_purchase) &&
              String(fresh.qu_id_consume) === String(child.qu_id_consume) &&
              JSON.stringify(stockBefore) === JSON.stringify(after);
          } catch {
            /* An unverifiable readback cannot authorize completion. */
          }
          if (verified)
            throw new VerifiedPreStockPartial(
              'Umrechnung bestätigt gespeichert; Zuordnung und Bestand unverändert. Bitte neu öffnen. Es wurde kein Bestand gebucht.',
              { cause: original },
            );
          throw original;
        }
        const actual = parentFactor(child, parent, conversions);
        if (!quantityEqual(actual, Number(decision.factor)))
          throw Error('Neue Umrechnung nicht bestätigt. Nicht erneut buchen.');
      }
    }
    await grocy('objects/products/' + child.id, 'PUT', {
      parent_product_id: parentId || null,
    });
    if (!deferReconcile) {
      const verified = await reconcile();
      if (parentId && verified.invalid.includes(parentId))
        throw Error('Zuordnung nicht bestätigt.');
      if (
        String(
          verified.products.find((p) => String(p.id) === String(child.id))
            ?.parent_product_id || '',
        ) !== parentId
      )
        throw Error('Produktzuordnung nicht bestätigt.');
    }
    return {};
  }
  throw Error('Ungültige Typaktion.');
}

export function publicShopping(s: ShoppingSnapshot) {
  return {
    types: s.types,
    items: s.items,
    pending: s.pending,
    invalid: s.invalid,
    revision: s.revision,
  };
}
