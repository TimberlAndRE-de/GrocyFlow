import { planFor } from './conversion';
import { step } from './logging';
import { createHash, randomUUID } from 'node:crypto';
import { grocy, rawGrocy } from './grocy';
import { config } from './config';
import {
  checkpoint,
  coordinated,
  serialize,
  journal,
  seal,
  unseal,
  currentOperation,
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
async function createSchema() {
  await grocy('objects/userfields', 'POST', {
    entity: 'shopping_list',
    name: STATE_FIELD,
    caption: 'GrocyFlow v3',
    type: 'text-multi-line',
    show_as_column_in_tables: 0,
    input_required: 0,
  });
  const fields =
    await grocy<{ entity: string; name: string; type: string }[]>(
      'objects/userfields',
    );
  const found = fields.filter(
    (f) => f.entity === 'shopping_list' && f.name === STATE_FIELD,
  );
  if (found.length !== 1 || found[0].type !== 'text-multi-line')
    throw Error('GrocyFlow-Userfield-Schema nicht bestätigt.');
}

function readState(row: NativeRow): Demand | null {
  const value = row.userfields?.[STATE_FIELD];
  if (value == null || value === '') {
    if (row.note?.startsWith('GFR3_'))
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
    d.scope.product !== String(row.product_id || '') ||
    d.expectedNote !== String(row.note || '')
  )
    throw Error('Einkaufs-Metadaten an falscher Zeile.');
  if (
    d.v !== 3 ||
    !['free', 'demand'].includes(d.kind) ||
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
    Number(row.amount) !== d.expectedAmount ||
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
        ? nonnegative(
            volatile.missing_products.find(
              (p) => String(p.id) === String(row.product_id),
            )?.amount_missing || 0,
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
          : String(row.qu_id || ''),
      legacyAmount: d ? undefined : String(row.amount),
      revision: d?.revision || '',
      kind: d?.kind || 'native',
    });
  }
  for (const parent of types) {
    const id = String(parent.id);
    const auto = invalid.includes(id)
      ? 0
      : nonnegative(
          volatile.missing_products.find((p) => String(p.id) === id)
            ?.amount_missing || 0,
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
        revision: '',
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
) {
  return serialize(async () => {
    const ready = await provision();
    const c = settings();
    return coordinated(
      rawGrocy,
      c.metadataSecret,
      c.listId,
      op,
      kind,
      async () => {
        if (!ready) await createSchema();
        return task();
      },
    );
  });
}
async function stateWrite(row: NativeRow, d: Demand) {
  await grocy('userfields/shopping_list/' + row.id, 'PUT', {
    [STATE_FIELD]: seal(
      {
        ...d,
        expectedNote: String(row.note || ''),
        scope: {
          row: String(row.id),
          list: String(row.shopping_list_id),
          product: String(row.product_id || ''),
        },
      },
      settings().metadataSecret,
    ),
  });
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
      done: 0,
      note,
    },
  );
  const id = String(result.created_object_id);
  if (!/^[1-9]\d*$/.test(id))
    throw Error('Neue Einkaufszeile nicht bestätigt.');
  const row = await grocy<NativeRow>('objects/shopping_list/' + id);
  if (
    String(row.shopping_list_id) !== c.listId ||
    String(row.product_id || '') !== String(parent?.id || '') ||
    Number(row.amount) !== d.expectedAmount ||
    Number(row.done || 0) !== 0 ||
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
  const s = await shopping();
  if (s.pending.length) throw Error('Offene Vorgänge: Wartung erforderlich.');
  const action = input.action;
  if (
    ['check', 'finish'].includes(String(action)) &&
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
    const auto = nonnegative(
      s.missing.find((m) => String(m.id) === String(parent.id))
        ?.amount_missing || 0,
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
      await grocy('objects/shopping_list/' + row.id, 'PUT', {
        amount: d.expectedAmount,
      });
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
      const row = await createRow(parent, '', demand(0, 0, item.auto, 0));
      await stateWrite(row, demand(0, 0, item.auto, done));
      await grocy('objects/shopping_list/' + row.id, 'PUT', { done });
    } else {
      const row = s.rows.find((r) => String(r.id) === item.id)!;
      const old = readState(row)!;
      await stateWrite(row, {
        ...old,
        revision: randomUUID(),
        expectedDone: done,
      });
      await grocy('objects/shopping_list/' + row.id, 'PUT', { done });
    }
    return;
  }
  if (action === 'finish') {
    const selected = s.items.filter((i) => i.managed && i.done);
    for (let offset = 0; offset < selected.length; offset += 20)
      await checkpoint({
        purpose: 'finish-selection',
        rows: selected.slice(offset, offset + 20).map((i) => ({
          id: i.id,
          kind: i.kind,
          state: s.rows.find((r) => String(r.id) === i.id)?.userfields?.[
            STATE_FIELD
          ],
        })),
      });
    for (const item of s.items.filter((i) => i.managed && i.done)) {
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
        await grocy('objects/shopping_list/' + row.id, 'PUT', { done: 0 });
      }
    }
    return;
  }
  throw Error('Ungültige Einkaufsaktion.');
}
export async function reconcile() {
  return step('shopping.reconcile', reconcileRead);
}
async function reconcileRead() {
  const s = await shopping();
  for (const row of s.rows) {
    if (row.note?.startsWith(JOURNAL_PREFIX)) continue;
    const d = readState(row);
    if (d?.kind !== 'demand') continue;
    const id = String(row.product_id);
    if (s.invalid.includes(id)) continue;
    const auto = nonnegative(
      s.missing.find((m) => String(m.id) === id)?.amount_missing || 0,
    );
    const amount = auto + d.manual;
    if (amount === 0 && !d.unknown) {
      await grocy('objects/shopping_list/' + row.id, 'DELETE');
      continue;
    }
    if (amount !== d.expectedAmount) {
      await stateWrite(row, {
        ...d,
        revision: randomUUID(),
        expectedAmount: amount,
      });
      await grocy('objects/shopping_list/' + row.id, 'PUT', { amount });
    }
  }
  return s;
}
export async function fulfill(
  parentId: string,
  amount: number,
  before: ShoppingSnapshot,
) {
  const item = before.items.find(
    (i) => i.kind === 'demand' && i.productId === parentId,
  );
  if (item && !item.id.startsWith('type-')) {
    const row = before.rows.find((r) => String(r.id) === item.id)!;
    const d = readState(row)!;
    const after = allocation(item.auto, d.manual, d.unknown, amount);
    await stateWrite(row, { ...d, ...after, revision: randomUUID() });
  }
  await reconcile();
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
        await grocy('objects/quantity_unit_conversions', 'POST', {
          product_id: child.id,
          from_qu_id: child.qu_id_stock,
          to_qu_id: parent.qu_id_stock,
          factor: decision.factor,
        });
        const conversions = await grocy<Conversion[]>(
          'objects/quantity_unit_conversions_resolved',
        );
        const actual = parentFactor(child, parent, conversions);
        if (actual !== decision.factor)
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
