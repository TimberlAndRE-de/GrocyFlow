import {
  Quantity,
  convert,
  type ExactJSON,
  type Unit,
  type ProductConversion,
} from '../../standalone/quantity.ts';
import { InventoryError } from '../inventory/contract.ts';
import type { Session } from '../inventory/commands.ts';
import { planningDay, availabilityColumns } from '../stock-availability.ts';
export type TypeState = {
  id: string;
  name: string;
  version: string;
  unit: { id: string; name: string; dimension: Unit['dimension'] };
  categoryId?: string | null;
  icon?: string;
  aliases?: string[];
  minimum: ExactJSON;
  available: ExactJSON | null;
  physical?: ExactJSON | null;
  expired?: ExactJSON | null;
  automatic: ExactJSON | null;
  status: 'ok' | 'review';
  incompatibleProducts: string[];
};
export type Entry = {
  id: string;
  type_id: string | null;
  text: string | null;
  done: boolean;
  version: string;
  numerator: string;
  denominator: string;
  packages: string;
};
const zero = () => new Quantity(0n);
export function allocation(a: Quantity, m: Quantity, p: bigint, q: Quantity) {
  a.nonnegative();
  m.nonnegative();
  q.nonnegative();
  const excess = q.compare(a) > 0 ? q.subtract(a) : zero();
  return {
    manual: m.compare(excess) > 0 ? m.subtract(excess) : zero(),
    packages: a.numerator === 0n && m.numerator === 0n && p > 0n ? p - 1n : p,
  };
}
/** Fixed query count irrespective of product/type count; one caller-owned SQL snapshot. */
export async function aggregates(
  s: Session,
  ids?: string[],
  capture?: { productId: string; amount: Quantity; quantity?: Quantity },
): Promise<TypeState[]> {
  const types = await s.query(
    `SELECT t.id::text,t.name,t.version::text,t.minimum::text,t.unit_id::text,u.name AS unit_name,u.dimension ${s.schemaVersion && s.schemaVersion >= 5 ? ',t.category_id::text,t.icon,t.aliases,t.off_tags,t.excludes,t.archived_at::text' : ''} FROM gf.product_types t JOIN gf.quantity_units u ON u.id=t.unit_id WHERE ($1::bigint[] IS NULL OR t.id=ANY($1::bigint[])) ${s.schemaVersion && s.schemaVersion >= 5 ? 'AND t.archived_at IS NULL' : ''} ORDER BY t.id`,
    [ids ?? null],
  );
  if (!types.length) return [];
  const wanted = types.map((t) => t.id);
  const products = await s.query(
    `SELECT p.id::text,p.type_id::text,p.stock_unit_id::text,${availabilityColumns('$2')} FROM gf.products p LEFT JOIN gf.stock_batches b ON b.product_id=p.id AND b.remaining>0 WHERE p.type_id=ANY($1::bigint[]) GROUP BY p.id ORDER BY p.id`,
    [wanted, planningDay(s)],
  );
  const units = await s.query(
    'SELECT id::text,name,dimension,scale_n::text,scale_d::text FROM gf.quantity_units',
  );
  const mappings = await s.query(
    'SELECT c.product_id::text,c.from_unit_id::text,c.to_unit_id::text,c.numerator::text,c.denominator::text FROM gf.quantity_conversions c JOIN gf.products p ON p.id=c.product_id WHERE p.type_id=ANY($1::bigint[]) ORDER BY c.product_id,c.from_unit_id,c.to_unit_id',
    [wanted],
  );
  const unitMap = new Map<string, Unit>(
    units.map((u) => [
      u.id,
      {
        id: u.id,
        dimension: u.dimension,
        canonicalScale: u.scale_n
          ? new Quantity(BigInt(u.scale_n), BigInt(u.scale_d))
          : undefined,
      },
    ]),
  );
  const allMappings: ProductConversion[] = mappings.map((m) => ({
    productId: m.product_id,
    from: m.from_unit_id,
    to: m.to_unit_id,
    factor: new Quantity(BigInt(m.numerator), BigInt(m.denominator)),
  }));
  return types.map((t) => {
    let total = zero(),
      physical = zero(),
      expired = zero();
    const invalid: string[] = [];
    for (const p of products.filter((p) => p.type_id === t.id)) {
      try {
        const from = unitMap.get(p.stock_unit_id),
          to = unitMap.get(t.unit_id);
        if (!from || !to) throw new Error();
        // Validate compatibility even for empty members; zero is never evidence for a mapping.
        const factor = convert(new Quantity(1n), from, to, p.id, allMappings);
        if (capture && capture.productId === p.id)
          capture.quantity = capture.amount.multiply(factor);
        const amount = Quantity.decimal(p.available, false).nonnegative();
        physical = physical.add(
          Quantity.decimal(p.amount, false).nonnegative().multiply(factor),
        );
        expired = expired.add(
          Quantity.decimal(p.expired, false).nonnegative().multiply(factor),
        );
        if (amount.numerator > 0n) total = total.add(amount.multiply(factor));
      } catch {
        invalid.push(p.id);
      }
    }
    const minimum = Quantity.decimal(t.minimum, false),
      automatic = total.compare(minimum) < 0 ? minimum.subtract(total) : zero();
    return {
      id: t.id,
      name: t.name,
      version: t.version,
      unit: { id: t.unit_id, name: t.unit_name, dimension: t.dimension },
      categoryId: t.category_id,
      icon: t.icon,
      aliases: t.aliases,
      minimum: minimum.toJSON(),
      available: invalid.length ? null : total.toJSON(),
      physical: invalid.length ? null : physical.toJSON(),
      expired: invalid.length ? null : expired.toJSON(),
      automatic: invalid.length ? null : automatic.toJSON(),
      status: invalid.length ? 'review' : 'ok',
      incompatibleProducts: invalid,
    };
  });
}
export async function entry(
  s: Session,
  typeId: string,
  lock = false,
): Promise<Entry | null> {
  const rows = await s.query<Entry>(
    `SELECT e.id::text,e.type_id::text,e.text,e.done,e.version::text,coalesce(d.numerator,0)::text AS numerator,coalesce(d.denominator,1)::text AS denominator,coalesce(d.package_requests,0)::text AS packages FROM gf.shopping_entries e JOIN gf.shopping_lists l ON l.id=e.list_id AND l.active LEFT JOIN gf.manual_shopping_demand d ON d.entry_id=e.id WHERE e.type_id=$1 ${lock ? 'FOR UPDATE OF e' : ''}`,
    [typeId],
  );
  return rows[0] ?? null;
}
export function unresolved(
  state: TypeState,
  manual: Quantity,
  packages: bigint,
) {
  return (
    state.status === 'review' ||
    Quantity.fromJSON(state.automatic!).numerator > 0n ||
    manual.numerator > 0n ||
    packages > 0n
  );
}
/** Called under type lock, after product/batch locks. Never called by reads. */
export async function sync(
  s: Session,
  typeId: string,
  reduction?: { manual: Quantity; packages: bigint },
  knownState?: TypeState,
): Promise<Entry | null> {
  const state = knownState ?? (await aggregates(s, [typeId]))[0];
  if (!state) throw new InventoryError('not_found');
  if (s.schemaVersion && s.schemaVersion >= 5)
    await s.query('SELECT gf.record_notice($1,$2,$3,$4,$5::jsonb,$6,$7)', [
      'minimum:' + typeId,
      'minimum',
      'warning',
      `${state.name}: Mindestbestand unterschritten`.slice(0, 200),
      JSON.stringify({ typeId, view: 'shopping' }),
      state.automatic !== null &&
        Quantity.fromJSON(state.automatic).numerator > 0n,
      JSON.stringify(state.minimum) + ':' + state.unit.id,
    ]);
  let current = await entry(s, typeId, true);
  const manual =
      reduction?.manual ??
      (current
        ? new Quantity(BigInt(current.numerator), BigInt(current.denominator))
        : zero()),
    packages = reduction?.packages ?? BigInt(current?.packages ?? '0');
  if (!unresolved(state, manual, packages)) {
    if (current) {
      await s.query('DELETE FROM gf.manual_shopping_demand WHERE entry_id=$1', [
        current.id,
      ]);
      await s.query('DELETE FROM gf.shopping_entries WHERE id=$1', [
        current.id,
      ]);
    }
    return null;
  }
  if (!current) {
    const rows = await s.query(
      "INSERT INTO gf.shopping_entries(list_id,kind,type_id) SELECT id,'type',$1 FROM gf.shopping_lists WHERE active RETURNING id::text",
      [typeId],
    );
    if (rows.length !== 1) throw new InventoryError('conflict');
    current = {
      id: rows[0].id,
      type_id: typeId,
      text: null,
      done: false,
      version: '1',
      numerator: '0',
      denominator: '1',
      packages: '0',
    };
  } else {
    const rows = await s.query(
      'UPDATE gf.shopping_entries SET version=version+1 WHERE id=$1 RETURNING version::text',
      [current.id],
    );
    current.version = rows[0].version;
  }
  if (reduction) {
    await s.query(
      'INSERT INTO gf.manual_shopping_demand(entry_id,numerator,denominator,package_requests) VALUES($1,$2,$3,$4) ON CONFLICT(entry_id) DO UPDATE SET numerator=excluded.numerator,denominator=excluded.denominator,package_requests=excluded.package_requests',
      [
        current.id,
        manual.numerator.toString(),
        manual.denominator.toString(),
        packages.toString(),
      ],
    );
  }
  return {
    ...current,
    numerator: manual.numerator.toString(),
    denominator: manual.denominator.toString(),
    packages: packages.toString(),
  };
}
/** Type lock is held from this exact snapshot through the stock effect and demand update. */
export async function beforePurchase(
  s: Session,
  typeId: string,
  productId: string,
  stockAmount: Quantity,
) {
  const capture: { productId: string; amount: Quantity; quantity?: Quantity } =
    { productId, amount: stockAmount };
  const state = (await aggregates(s, [typeId], capture))[0];
  if (!state || state.status !== 'ok' || !capture.quantity)
    throw new InventoryError('invalid');
  const current = await entry(s, typeId);
  return {
    state,
    automatic: Quantity.fromJSON(state.automatic!),
    manual: current
      ? new Quantity(BigInt(current.numerator), BigInt(current.denominator))
      : zero(),
    packages: BigInt(current?.packages ?? '0'),
    quantity: capture.quantity,
  };
}
/** Transaction-local derivation, never a persisted/cross-request cache. */
export function afterStock(
  state: TypeState,
  quantity: Quantity,
  consume = false,
  availableQuantity = quantity,
): TypeState {
  const available = consume
    ? Quantity.fromJSON(state.available!).subtract(availableQuantity)
    : Quantity.fromJSON(state.available!).add(availableQuantity);
  available.nonnegative();
  const minimum = Quantity.fromJSON(state.minimum),
    automatic =
      available.compare(minimum) < 0 ? minimum.subtract(available) : zero();
  return {
    ...state,
    physical: (consume
      ? Quantity.fromJSON(state.physical ?? state.available!).subtract(quantity)
      : Quantity.fromJSON(state.physical ?? state.available!).add(quantity)
    )
      .nonnegative()
      .toJSON(),
    expired: (consume
      ? Quantity.fromJSON(state.expired ?? zero().toJSON()).subtract(
          quantity.subtract(availableQuantity),
        )
      : Quantity.fromJSON(state.expired ?? zero().toJSON()).add(
          quantity.subtract(availableQuantity),
        )
    )
      .nonnegative()
      .toJSON(),
    available: available.toJSON(),
    automatic: automatic.toJSON(),
  };
}

/** Calendar reconciliation under all affected type locks. Constant query count;
 * no stock writes, no manual reductions and no version churn for unchanged rows. */
export async function reconcileCalendar(s: Session, states: TypeState[]) {
  if (!states.length) return;
  const rows = await s.query<Entry>(
    'SELECT e.id::text,e.type_id::text,coalesce(d.numerator,0)::text AS numerator,coalesce(d.denominator,1)::text AS denominator,coalesce(d.package_requests,0)::text AS packages FROM gf.shopping_entries e JOIN gf.shopping_lists l ON l.id=e.list_id AND l.active LEFT JOIN gf.manual_shopping_demand d ON d.entry_id=e.id WHERE e.type_id=ANY($1::bigint[]) ORDER BY e.id FOR UPDATE OF e',
    [states.map((t) => t.id)],
  );
  const remove = rows
    .filter(
      (r) =>
        !unresolved(
          states.find((t) => t.id === r.type_id)!,
          new Quantity(BigInt(r.numerator), BigInt(r.denominator)),
          BigInt(r.packages),
        ),
    )
    .map((r) => r.id);
  const missing = states
    .filter(
      (t) => !rows.some((r) => r.type_id === t.id) && unresolved(t, zero(), 0n),
    )
    .map((t) => t.id);
  if (remove.length) {
    await s.query(
      'DELETE FROM gf.manual_shopping_demand WHERE entry_id=ANY($1::bigint[])',
      [remove],
    );
    await s.query(
      'DELETE FROM gf.shopping_entries WHERE id=ANY($1::bigint[])',
      [remove],
    );
  }
  if (missing.length)
    await s.query(
      "INSERT INTO gf.shopping_entries(list_id,kind,type_id) SELECT l.id,'type',t.id FROM gf.shopping_lists l CROSS JOIN unnest($1::bigint[]) t(id) WHERE l.active",
      [missing],
    );
}
