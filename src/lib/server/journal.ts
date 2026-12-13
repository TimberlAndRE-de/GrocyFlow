import { receiptAmount } from '../v03.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
export const JOURNAL_PREFIX = 'GFJ3_';
export const STATE_FIELD = 'grocyflow_v3_state';
export type IO = <T>(
  path: string,
  method?: string,
  body?: unknown,
  raw?: boolean,
  purpose?: 'journal',
) => Promise<T>;
export interface NativeRow {
  id: string;
  shopping_list_id: string;
  product_id: string | null;
  amount: number | string;
  done?: number | string;
  note: string | null;
  qu_id?: string;
  userfields?: Record<string, unknown> | null;
}
export interface Event {
  v: 3;
  op: string;
  id: string;
  seq: number;
  prev: string;
  kind: string;
  phase:
    'start' | 'context' | 'intent' | 'confirmed' | 'complete' | 'reconciled';
  time: number;
  detail?: Record<string, unknown>;
}
export function seal(value: unknown, key: string): string {
  const data = Buffer.from(JSON.stringify(value)).toString('base64url');
  return data + '.' + createHmac('sha256', key).update(data).digest('hex');
}
export function unseal(value: string, key: string): unknown {
  if (value.length > 100000) throw Error('Metadaten zu groß.');
  const [data, mac, ...rest] = value.split('.');
  const expected = createHmac('sha256', key)
    .update(data || '')
    .digest();
  const supplied = Buffer.from(mac || '', 'hex');
  if (
    rest.length ||
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  )
    throw Error('GrocyFlow-Metadaten verändert. Wartung erforderlich.');
  return JSON.parse(Buffer.from(data, 'base64url').toString());
}
export function journal(rows: NativeRow[], key: string, list: string) {
  const groups = new Map<
    string,
    { event: Event; note: string; row: NativeRow }[]
  >();
  for (const row of rows) {
    if (
      String(row.shopping_list_id) !== list ||
      !row.note?.startsWith(JOURNAL_PREFIX)
    )
      continue;
    const event = unseal(row.note.slice(JOURNAL_PREFIX.length), key) as Event;
    if (
      event.v !== 3 ||
      !/^[-a-f0-9]{36}$/.test(event.op) ||
      !/^[-a-f0-9]{36}$/.test(event.id) ||
      !Number.isSafeInteger(event.seq) ||
      event.seq < 0 ||
      ![
        'start',
        'context',
        'intent',
        'confirmed',
        'complete',
        'reconciled',
      ].includes(event.phase) ||
      Number(row.amount) !== 0 ||
      row.product_id != null
    )
      throw Error('Ungültiges Vorgangsprotokoll. Wartung erforderlich.');
    const group = groups.get(event.op) || [];
    group.push({ event, note: row.note, row });
    groups.set(event.op, group);
  }
  const pending: string[] = [];
  for (const [op, items] of groups) {
    items.sort((a, b) => a.event.seq - b.event.seq);
    let prev = '';
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (
        item.event.seq !== i ||
        item.event.prev !== prev ||
        (i === 0 && item.event.phase !== 'start') ||
        (i < items.length - 1 &&
          ['complete', 'reconciled'].includes(item.event.phase))
      )
        throw Error(
          'Unvollständige oder widersprüchliche Vorgangskette. Wartung erforderlich.',
        );
      prev = digest(item.note);
    }
    if (!['complete', 'reconciled'].includes(items.at(-1)!.event.phase))
      pending.push(op);
  }
  return { groups, pending };
}
export class PendingMutation extends Error {
  confirmedStock: boolean;
  constructor(confirmedStock = false) {
    super(
      confirmedStock
        ? 'Bestand bestätigt gebucht; Folgeschritte sind ungeklärt. Nicht erneut buchen. Wartung erforderlich.'
        : 'Vorgang ungeklärt. Nicht erneut ausführen. Weitere Änderungen sind bis zur Wartung gesperrt.',
    );
    this.confirmedStock = confirmedStock;
  }
}
interface Context {
  io: IO;
  key: string;
  list: string;
  op: string;
  kind: string;
  seq: number;
  prev: string;
  failed: boolean;
  stock: boolean;
  businessStarted: boolean;
  compact?: boolean;
  stockIssued?: boolean;
  terminalAttempted?: boolean;
  effects?: Record<string, unknown>[];
  rows?: NativeRow[];
  businessCount?: number;
  lastWrite?: string;
}
const active = new AsyncLocalStorage<Context>();
async function append(
  c: Context,
  phase: Event['phase'],
  detail?: Record<string, unknown>,
) {
  const event: Event = {
    v: 3,
    op: c.op,
    id: randomUUID(),
    seq: c.seq,
    prev: c.prev,
    kind: c.kind,
    phase,
    time: Date.now(),
    ...(detail ? { detail } : {}),
  };
  const note = JOURNAL_PREFIX + seal(event, c.key);
  if (note.length > 64000) throw Error('Vorgang zu groß.');
  try {
    await c.io(
      'objects/shopping_list',
      'POST',
      {
        shopping_list_id: c.list,
        product_id: null,
        amount: 0,
        done: 0,
        note,
      },
      false,
      'journal',
    );
  } catch {
    // Never retry a create. A unique immutable event can be recognized by readback.
    const rows = await c.io<NativeRow[]>(
      'objects/shopping_list?query%5B%5D=shopping_list_id%3D' + c.list,
    );
    if (rows.filter((r) => r.note === note).length !== 1)
      throw new PendingMutation(c.stock);
  }
  c.prev = digest(note);
  c.seq++;
}
export async function tracked<T>(
  io: IO,
  path: string,
  method: string,
  body: unknown,
  raw = false,
): Promise<T> {
  const c = active.getStore();
  if (!c || method === 'GET') return io<T>(path, method, body, raw);
  if (c.failed) throw new PendingMutation(c.stock);
  try {
    if (!c.compact)
      await append(c, 'intent', {
        path,
        method,
        body: raw
          ? { binary: true, bytes: (body as Uint8Array).byteLength }
          : body,
      });
    c.businessStarted = true;
    c.businessCount = (c.businessCount || 0) + 1;
    c.lastWrite = path;
    if (/^stock\/products\/\d+\/(add|consume)$/.test(path))
      c.stockIssued = true;
    const result = await io<T>(path, method, body, raw);
    if (
      method === 'POST' &&
      /^stock\/products\/\d+\/(add|consume)$/.test(path)
    ) {
      try {
        receiptAmount(
          result,
          path.split('/')[2],
          Number((body as Record<string, unknown>).amount),
          path.endsWith('/add') ? 'purchase' : 'consume',
        );
        const target = (body as Record<string, unknown>).stock_entry_id;
        if (
          target &&
          (!Array.isArray(result) ||
            result.some(
              (r) =>
                r.stock_id !== target ||
                String(r.location_id) !==
                  String((body as Record<string, unknown>).location_id),
            ))
        )
          throw Error('Batch receipt mismatch');
        c.stock = true;
      } catch {
        /* HTTP acknowledgement alone does not verify a stock receipt. */
      }
    }
    const receipt =
      result && typeof result === 'object'
        ? Array.isArray(result)
          ? {
              stockReceipt: result.map((r) => ({
                id: r.id,
                product_id: r.product_id,
                amount: r.amount,
                transaction_id: r.transaction_id,
                stock_id: r.stock_id,
                location_id: r.location_id,
              })),
            }
          : {
              createdObjectId:
                'created_object_id' in result
                  ? result.created_object_id
                  : undefined,
            }
        : {};
    if (c.compact) {
      const entries =
        'stockReceipt' in receipt && receipt.stockReceipt
          ? Array.from(
              { length: Math.ceil(receipt.stockReceipt.length / 25) },
              (_, i) => ({
                path,
                method,
                stockReceipt: receipt.stockReceipt!.slice(i * 25, i * 25 + 25),
              }),
            )
          : [{ path, method, ...receipt }];
      for (const effect of entries) {
        if (JSON.stringify([...c.effects!, effect]).length > 16000) {
          await append(c, 'context', {
            purpose: 'acknowledged-effects',
            effects: c.effects,
          });
          c.effects = [];
        }
        c.effects!.push(effect);
      }
    } else await append(c, 'confirmed', { path, method, ...receipt });
    return result;
  } catch {
    c.failed = true;
    throw new PendingMutation(c.stock);
  }
}
let tail: Promise<unknown> = Promise.resolve();
let queued = 0;
let uncertain = false;
export async function serialize<T>(work: () => Promise<T>): Promise<T> {
  if (queued >= 32) throw Error('Zu viele Vorgänge. Bitte später versuchen.');
  const start = Date.now();
  queued++;
  const prior = tail;
  let unlock!: () => void;
  tail = new Promise<void>((r) => {
    unlock = r;
  });
  await prior;
  try {
    if (Date.now() - start > 30000)
      throw Error('Wartezeit überschritten. Bitte neu laden.');
    return await work();
  } finally {
    queued--;
    unlock();
  }
}
export async function coordinated<T>(
  io: IO,
  key: string,
  list: string,
  op: string,
  kind: string,
  work: () => Promise<T>,
  plan?: Record<string, unknown>,
): Promise<T> {
  if (uncertain) throw new PendingMutation();
  const rows = await io<NativeRow[]>(
    'objects/shopping_list?query%5B%5D=shopping_list_id%3D' + list,
  );
  if (journal(rows, key, list).pending.length) throw new PendingMutation();
  if (rows.filter((r) => r.note?.startsWith(JOURNAL_PREFIX)).length > 16000)
    throw Error('Vorgangsarchiv voll. Wartung erforderlich.');
  const c: Context = {
    io,
    key,
    list,
    op,
    kind,
    seq: 0,
    prev: '',
    failed: false,
    stock: false,
    businessStarted: false,
    compact: plan !== undefined,
    effects: [],
    rows,
  };
  // Start is written before any business write. Delayed events never overwrite other operations.
  try {
    await append(
      c,
      'start',
      plan === undefined ? undefined : { protocol: 'compact-1', plan },
    );
  } catch {
    uncertain = true;
    throw new PendingMutation();
  }
  return active.run(c, async () => {
    try {
      const result = await work();
      if (c.failed) throw new PendingMutation(c.stock);
      c.terminalAttempted = true;
      await append(
        c,
        'complete',
        c.compact ? { effects: c.effects } : undefined,
      );
      return result;
    } catch (e) {
      if (c.terminalAttempted) {
        uncertain = true;
        throw new PendingMutation(c.stock);
      }
      if (
        e instanceof VerifiedPreStockPartial &&
        !c.failed &&
        !c.stockIssued &&
        c.businessCount === 1 &&
        c.lastWrite === 'objects/quantity_unit_conversions'
      ) {
        try {
          await append(c, 'complete', {
            verifiedPreStockPartial: true,
            effects: c.effects,
          });
        } catch {
          uncertain = true;
          throw new PendingMutation();
        }
        throw e;
      }
      if (!c.businessStarted && !c.failed) {
        // Validation/read failure, no business write issued.
        try {
          await append(c, 'complete', { rejectedBeforeWrite: true });
        } catch {
          uncertain = true;
          throw new PendingMutation();
        }
        throw e;
      }
      uncertain = true;
      throw new PendingMutation(c.stock);
    }
  });
}
// Maintenance only: the app must be stopped and all backend requests quiesced first.
// This records the operator's completed repair; it never replays stock or demand writes.
export async function recordRepair(
  io: IO,
  key: string,
  list: string,
  op: string,
) {
  const rows = await io<NativeRow[]>(
    'objects/shopping_list?query%5B%5D=shopping_list_id%3D' + list,
  );
  const state = journal(rows, key, list);
  if (!state.pending.includes(op)) throw Error('Kein offener Vorgang.');
  const group = state.groups.get(op)!;
  const last = group.at(-1)!;
  await append(
    {
      io,
      key,
      list,
      op,
      kind: last.event.kind,
      seq: last.event.seq + 1,
      prev: digest(last.note),
      failed: false,
      stock: false,
      businessStarted: false,
    },
    'reconciled',
    { operatorVerified: true },
  );
}

function digest(note: string) {
  return createHash('sha256').update(note).digest('hex');
}

export function currentOperation() {
  return active.getStore()?.op;
}

export async function checkpoint(detail: Record<string, unknown>) {
  const c = active.getStore();
  if (!c) throw Error('Kein koordinierter Vorgang.');
  try {
    if (
      c.compact &&
      JSON.stringify({ ...detail, effects: c.effects }).length > 40000
    ) {
      await append(c, 'context', {
        purpose: 'acknowledged-effects',
        effects: c.effects,
      });
      c.effects = [];
    }
    await append(
      c,
      'context',
      c.compact ? { ...detail, effects: c.effects } : detail,
    );
    if (c.compact) c.effects = [];
  } catch {
    c.failed = true;
    throw new PendingMutation(c.stock);
  }
}

// Fresh scoped rows read under the mutation queue before the immutable start.
export function operationRows() {
  return active.getStore()?.rows;
}

export class VerifiedPreStockPartial extends Error {}
