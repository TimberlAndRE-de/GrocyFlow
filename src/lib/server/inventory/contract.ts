import { createHash } from 'node:crypto';
import { Quantity, type ExactJSON } from '../../standalone/quantity.ts';
export class InventoryError extends Error {
  readonly code:
    | 'invalid'
    | 'conflict'
    | 'stale_epoch'
    | 'not_found'
    | 'insufficient'
    | 'limit'
    | 'initial_balance_disabled';
  constructor(code: InventoryError['code']) {
    super(code);
    this.code = code;
  }
}
export type ConversionEvidence = {
  fromUnitId: string;
  toUnitId: string;
  factor: ExactJSON;
};
export type DraftProduct = {
  name: string;
  stockUnitId: string;
  packageUnitId: string;
  packageAmount: string;
  locationId: string;
  ownerConfirmed: true;
  conversion?: ConversionEvidence;
};
export type DateEvidence = {
  date: string | null;
  kind: 'unknown' | 'best_before' | 'use_by';
};
export type Purchase = {
  barcode: string;
  barcodeVersion?: string;
  draft?: DraftProduct;
  locationId?: string;
  due: DateEvidence;
};
export type Consume = {
  target:
    | { kind: 'product'; productId: string; amount: string; unitId: string }
    | { kind: 'barcode'; barcode: string; barcodeVersion: string };
  batch?: { id: string; version: string };
};
export type InitialBalance = Purchase & { amount: string };
export type Command = { protocol: 1; commandId: string; epoch: string } & (
  | { action: 'inventory.purchase'; payload: Purchase }
  | { action: 'inventory.consume'; payload: Consume }
  | { action: 'inventory.initial_balance'; payload: InitialBalance }
);
export type MovementResult = {
  batchId: string;
  version: string;
  delta: string;
  remaining: string;
};
export type CatalogProduct = {
  productVersion: string;
  typeId: string | null;
  productId: string;
  name: string;
  state: 'active';
  barcodeId: string;
  barcodeVersion: string;
  packageAmount: string;
  packageUnitId: string;
  stockUnitId: string;
  locationId: string;
  stockAmount: string;
};
export type StockBatch = {
  id: string;
  remaining: string;
  unit_id: string;
  location_id: string;
  due_date: string | null;
  date_kind: DateEvidence['kind'];
  version: string;
};
export type HistoryEntry = {
  id: string;
  batch_id: string;
  delta: string;
  unit_id: string;
  location_id: string;
  quantity_snapshot: Record<string, unknown>;
  kind: 'purchase' | 'consume' | 'initial_balance';
  operation_id: string;
  command_id: string;
  occurred_at: string;
};
export type Receipt = {
  shopping?: {
    typeId: string;
    entryId: string | null;
    entryVersion: string | null;
  };
  protocol: 1;
  commandId: string;
  epoch: string;
  action: Command['action'];
  operationId: string;
  productId: string;
  unitId: string;
  movements: MovementResult[];
};
export function id(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[1-9][0-9]{0,18}$/.test(value) ||
    BigInt(value) > 9223372036854775807n
  )
    throw new InventoryError('invalid');
  return value;
}
export function uuid(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    throw new InventoryError('invalid');
  return value.toLowerCase();
}
export function object(
  value: unknown,
  keys: readonly string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    throw new InventoryError('invalid');
}
function hasControl(text: string): boolean {
  return Array.from(text).some(
    (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
  );
}
export function barcode(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > 200 ||
    hasControl(value)
  )
    throw new InventoryError('invalid');
  return value;
}
export function positive(value: unknown, input = true): string {
  if (typeof value !== 'string') throw new InventoryError('invalid');
  const q = Quantity.decimal(value, input);
  if (q.numerator <= 0n) throw new InventoryError('invalid');
  return q.toDecimal();
}
/** Pure transient draft: preparing/cancelling a scan creates no database rows. */
export function prepareDraft(value: unknown): DraftProduct {
  object(value, [
    'name',
    'stockUnitId',
    'packageUnitId',
    'packageAmount',
    'locationId',
    'ownerConfirmed',
    'conversion',
  ]);
  if (
    typeof value.name !== 'string' ||
    !value.name.trim() ||
    value.name.length > 200 ||
    hasControl(value.name) ||
    value.ownerConfirmed !== true
  )
    throw new InventoryError('invalid');
  const draft: DraftProduct = {
    name: value.name,
    stockUnitId: id(value.stockUnitId),
    packageUnitId: id(value.packageUnitId),
    packageAmount: positive(value.packageAmount),
    locationId: id(value.locationId),
    ownerConfirmed: true,
  };
  if (value.conversion !== undefined) {
    object(value.conversion, ['fromUnitId', 'toUnitId', 'factor']);
    object(value.conversion.factor, ['numerator', 'denominator']);
    const c = value.conversion;
    const factor = Quantity.fromJSON(c.factor as ExactJSON);
    if (factor.numerator <= 0n) throw new InventoryError('invalid');
    draft.conversion = {
      fromUnitId: id(c.fromUnitId),
      toUnitId: id(c.toUnitId),
      factor: factor.toJSON(),
    };
    if (
      draft.conversion.fromUnitId !== draft.packageUnitId ||
      draft.conversion.toUnitId !== draft.stockUnitId ||
      draft.packageUnitId === draft.stockUnitId
    )
      throw new InventoryError('invalid');
  }
  return draft;
}
function date(value: unknown): DateEvidence {
  object(value, ['date', 'kind']);
  if (!['unknown', 'best_before', 'use_by'].includes(String(value.kind)))
    throw new InventoryError('invalid');
  if (value.date === null) {
    if (value.kind !== 'unknown') throw new InventoryError('invalid');
  } else {
    if (
      typeof value.date !== 'string' ||
      !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value.date) ||
      value.date < '0001-01-01' ||
      value.date === '2999-12-31'
    )
      throw new InventoryError('invalid');
    const parsed = new Date(`${value.date}T00:00:00Z`);
    if (
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value.date
    )
      throw new InventoryError('invalid');
  }
  return {
    date: value.date as string | null,
    kind: value.kind as DateEvidence['kind'],
  };
}
function purchase(value: unknown, initial = false): Purchase {
  object(
    value,
    initial
      ? ['barcode', 'barcodeVersion', 'draft', 'locationId', 'due', 'amount']
      : ['barcode', 'barcodeVersion', 'draft', 'locationId', 'due'],
  );
  const result: Purchase = {
    barcode: barcode(value.barcode),
    due: date(value.due),
  };
  if (value.draft !== undefined) result.draft = prepareDraft(value.draft);
  else result.barcodeVersion = id(value.barcodeVersion);
  if (result.draft && value.barcodeVersion !== undefined)
    throw new InventoryError('invalid');
  if (value.locationId !== undefined) result.locationId = id(value.locationId);
  return result;
}
export function normalizeCommand(value: unknown): Command {
  try {
    object(value, ['protocol', 'commandId', 'epoch', 'action', 'payload']);
    if (value.protocol !== 1) throw new InventoryError('invalid');
    const base = {
      protocol: 1 as const,
      commandId: uuid(value.commandId),
      epoch: uuid(value.epoch),
    };
    if (value.action === 'inventory.purchase')
      return {
        ...base,
        action: value.action,
        payload: purchase(value.payload),
      };
    if (value.action === 'inventory.initial_balance') {
      const p = purchase(value.payload, true);
      return {
        ...base,
        action: value.action,
        payload: {
          ...p,
          amount: positive(
            (value.payload as Record<string, unknown>).amount,
            false,
          ),
        },
      };
    }
    if (value.action !== 'inventory.consume')
      throw new InventoryError('invalid');
    object(value.payload, ['target', 'batch']);
    const p = value.payload;
    object(p.target, [
      'kind',
      'productId',
      'amount',
      'unitId',
      'barcode',
      'barcodeVersion',
    ]);
    const t = p.target;
    let target: Consume['target'];
    if (t.kind === 'product') {
      object(t, ['kind', 'productId', 'amount', 'unitId']);
      target = {
        kind: 'product',
        productId: id(t.productId),
        amount: positive(t.amount),
        unitId: id(t.unitId),
      };
    } else if (t.kind === 'barcode') {
      object(t, ['kind', 'barcode', 'barcodeVersion']);
      target = {
        kind: 'barcode',
        barcode: barcode(t.barcode),
        barcodeVersion: id(t.barcodeVersion),
      };
    } else throw new InventoryError('invalid');
    const payload: Consume = { target };
    if (p.batch !== undefined) {
      object(p.batch, ['id', 'version']);
      payload.batch = { id: id(p.batch.id), version: id(p.batch.version) };
    }
    return { ...base, action: value.action, payload };
  } catch (error) {
    if (error instanceof InventoryError) throw error;
    throw new InventoryError('invalid');
  }
}
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
    .join(',')}}`;
}
export function requestHash(command: {
  protocol: 1;
  commandId: string;
  epoch: string;
  action: string;
  payload: unknown;
}): string {
  return createHash('sha256').update(canonical(command)).digest('hex');
}
