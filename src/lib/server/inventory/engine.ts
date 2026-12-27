import type { PoolClient } from 'pg';
import { expiredBatch, planningDay } from '../stock-availability.ts';
import {
  beforePurchase,
  afterStock,
  allocation,
  sync,
} from '../shopping/domain.ts';
import {
  CommandExecutor,
  type Session,
  type Observer,
  type Timing,
  type FaultPoint,
} from './commands.ts';
export { OutcomeUnknown } from './commands.ts';
export type { Timing, Observer, FaultPoint } from './commands.ts';
import { Database } from '../database/database.ts';
import {
  Quantity,
  convert,
  type Unit,
  type ProductConversion,
} from '../../standalone/quantity.ts';
import {
  InventoryError,
  normalizeCommand,
  object,
  uuid,
  positive,
  id,
  barcode,
  type Command,
  type Receipt,
  type Purchase,
  type DraftProduct,
  type Consume,
  type MovementResult,
  type CatalogProduct,
  type StockBatch,
  type HistoryEntry,
} from './contract.ts';

type Product = {
  id: string;
  state: string;
  stock_unit_id: string;
  default_location_id: string;
  type_id: string | null;
};
type Package = {
  id: string;
  product_id: string;
  unit_id: string;
  package_amount: string;
  version: string;
  archived_at: unknown;
};
type Batch = {
  id: string;
  remaining: string;
  version: string;
  due_date: string | null;
  date_kind: string;
  received: string;
};
export class InventoryEngine {
  private readonly database: Database;
  private readonly options: {
    observe?: Observer;
    fault?: (
      point: FaultPoint,
      client: PoolClient | null,
    ) => void | Promise<void>;
    allowInitialBalance?: boolean;
    enrich?: (s: Session, receipt: Receipt, command: Command) => Promise<void>;
  };
  constructor(database: Database, options: InventoryEngine['options'] = {}) {
    this.database = database;
    this.options = options;
    if (database.schemaVersion < 2) throw new InventoryError('conflict');
  }
  private emit(timing: Timing) {
    try {
      this.options.observe?.(timing);
    } catch {
      /* Observability cannot change booking outcome. */
    }
  }
  private async fault(point: FaultPoint, client: PoolClient) {
    await this.options.fault?.(point, client);
  }
  private async lock(s: Session, sql: string, values: unknown[]) {
    const start = performance.now();
    try {
      const rows = await s.query(sql, values);
      this.emit({
        phase: 'lock',
        durationMs: performance.now() - start,
        outcome: 'success',
      });
      return rows;
    } catch (e) {
      this.emit({
        phase: 'lock',
        durationMs: performance.now() - start,
        outcome: 'failure',
      });
      throw e;
    }
  }
  async epoch(): Promise<string> {
    const rows = await this.database.read(
      'SELECT epoch::text FROM gf.command_epoch WHERE active',
    );
    if (rows.length !== 1) throw new InventoryError('stale_epoch');
    return rows[0].epoch;
  }
  /** Read-only barcode resolution includes active zero-stock products. */
  async lookup(code: string) {
    return (
      (
        await this.database.read<CatalogProduct>(
          `SELECT p.id::text AS "productId",p.name,p.state,p.version::text AS "productVersion",p.type_id::text AS "typeId",b.id::text AS "barcodeId",b.version::text AS "barcodeVersion",b.package_amount::text AS "packageAmount",b.unit_id::text AS "packageUnitId",p.stock_unit_id::text AS "stockUnitId",p.default_location_id::text AS "locationId",coalesce(t.amount,'0') AS "stockAmount" FROM gf.barcodes b JOIN gf.products p ON p.id=b.product_id LEFT JOIN gf.stock_totals t ON t.product_id=p.id AND t.unit_id=p.stock_unit_id WHERE b.code=$1 AND b.archived_at IS NULL AND p.state='active'`,
          [barcode(code)],
        )
      )[0] ?? null
    );
  }
  async batches(productId: string) {
    return this.database.read<StockBatch>(
      `SELECT id::text,remaining::text,unit_id::text,location_id::text,due_date::text,date_kind,version::text FROM gf.stock_batches WHERE product_id=$1 ORDER BY due_date ASC NULLS LAST,received_at,id`,
      [id(productId)],
    );
  }
  async history(productId: string) {
    return this.database.read<HistoryEntry>(
      `SELECT m.id::text,m.batch_id::text,m.delta::text,m.unit_id::text,m.location_id::text,m.quantity_snapshot,o.kind,o.id::text AS operation_id,o.command_id::text,o.occurred_at::text FROM gf.inventory_movements m JOIN gf.inventory_operations o ON o.id=m.operation_id WHERE m.product_id=$1 ORDER BY m.id`,
      [id(productId)],
    );
  }
  async bindBarcode(raw: unknown) {
    object(raw, ['protocol', 'commandId', 'epoch', 'action', 'payload']);
    if (
      this.database.schemaVersion < 9 ||
      raw.protocol !== 1 ||
      raw.action !== 'catalog.profile'
    )
      throw new InventoryError('invalid');
    const p = raw.payload;
    object(p, ['productId', 'version', 'bindBarcode']);
    const b = p.bindBarcode;
    object(b, ['code', 'unitId', 'amount']);
    const code = barcode(b.code).trim();
    if (
      !/^(?:\d{8}|\d{12,14})$/.test(code) ||
      /^0+$/.test(code) ||
      [...code]
        .reverse()
        .reduce((sum, d, i) => sum + Number(d) * (i % 2 ? 3 : 1), 0) % 10
    )
      throw new InventoryError('invalid');
    const productId = id(p.productId),
      version = id(p.version),
      unitId = id(b.unitId),
      amount = positive(b.amount);
    const base = {
      protocol: 1 as const,
      commandId: uuid(raw.commandId),
      epoch: uuid(raw.epoch),
      action: 'catalog.profile',
    };
    return new CommandExecutor(this.database, this.options).execute(
      {
        ...base,
        payload: { productId, version, bindBarcode: { code, unitId, amount } },
      },
      async (s) => {
        await this.lock(
          s,
          'SELECT pg_advisory_xact_lock(470043,hashtext($1))',
          [code],
        );
        if (await this.package(s, code)) throw new InventoryError('conflict');
        const product = await this.product(s, productId);
        await this.quantity(s, product, unitId, amount);
        if (
          !(
            await s.query(
              'UPDATE gf.products SET version=version+1 WHERE id=$1 AND version=$2 RETURNING id',
              [productId, version],
            )
          ).length
        )
          throw new InventoryError('conflict');
        await s.query(
          'INSERT INTO gf.barcodes(code,product_id,unit_id,package_amount) VALUES($1,$2,$3,$4)',
          [code, productId, unitId, amount],
        );
        return { ...base, productId, result: { productId } };
      },
    );
  }
  async execute(raw: unknown): Promise<Receipt> {
    const command = normalizeCommand(raw);
    return new CommandExecutor(this.database, this.options).execute(
      command,
      async (s) => {
        if (command.payload.scan) {
          if (this.database.schemaVersion < 4)
            throw new InventoryError('invalid');
          const mini = await s.query(
            "SELECT value#>>'{}' AS id FROM gf.application_settings WHERE key='scan_location_id'",
          );
          if (mini[0]?.id !== command.payload.locationId)
            throw new InventoryError('invalid');
        }
        if (
          command.action === 'inventory.initial_balance' &&
          !this.options.allowInitialBalance
        )
          throw new InventoryError('initial_balance_disabled');
        const receipt = await (command.action === 'inventory.consume'
          ? this.consume(s, command)
          : this.purchase(s, command));
        await this.options.enrich?.(s, receipt, command);
        return receipt;
      },
    );
  }
  async reconcile(raw: unknown): Promise<Receipt | null> {
    return new CommandExecutor(this.database, this.options).reconcile<Receipt>(
      normalizeCommand(raw),
    );
  }
  private async product(s: Session, productId: string): Promise<Product> {
    const discovery = await s.query(
      'SELECT type_id::text FROM gf.products WHERE id=$1',
      [productId],
    );
    if (!discovery.length) throw new InventoryError('not_found');
    if (discovery[0].type_id)
      await this.lock(
        s,
        'SELECT id FROM gf.product_types WHERE id=$1 FOR UPDATE',
        [discovery[0].type_id],
      );
    await this.lock(s, 'SELECT id FROM gf.products WHERE id=$1 FOR UPDATE', [
      productId,
    ]);
    const rows = await s.query(
      'SELECT id::text,state,stock_unit_id::text,default_location_id::text,type_id::text FROM gf.products WHERE id=$1',
      [productId],
    );
    if (
      !rows.length ||
      rows[0].state !== 'active' ||
      rows[0].type_id !== discovery[0].type_id
    )
      throw new InventoryError('conflict');
    return rows[0] as Product;
  }
  private async package(
    s: Session,
    code: string,
    productId?: string,
  ): Promise<Package | null> {
    const rows = await s.query(
      `SELECT id::text,product_id::text,unit_id::text,package_amount::text,version::text,archived_at FROM gf.barcodes WHERE code=$1 ${productId ? 'FOR SHARE' : ''}`,
      [code],
    );
    if (!rows.length) return null;
    if (rows[0].archived_at || (productId && rows[0].product_id !== productId))
      throw new InventoryError('conflict');
    return rows[0] as Package;
  }
  private async quantity(
    s: Session,
    product: Product,
    unitId: string,
    amount: string,
  ): Promise<Quantity> {
    const [units, mappings] = await Promise.all([
      s.query(
        'SELECT id::text,dimension,scale_n::text,scale_d::text FROM gf.quantity_units WHERE id IN ($1,$2)',
        [unitId, product.stock_unit_id],
      ),
      s.query(
        'SELECT from_unit_id::text,to_unit_id::text,numerator::text,denominator::text FROM gf.quantity_conversions WHERE product_id=$1 ORDER BY from_unit_id,to_unit_id',
        [product.id],
      ),
    ]);
    const typed = units.map((u) => ({
      id: u.id,
      dimension: u.dimension,
      canonicalScale: u.scale_n
        ? new Quantity(BigInt(u.scale_n), BigInt(u.scale_d))
        : undefined,
    })) as Unit[];
    const from = typed.find((u) => u.id === unitId),
      to = typed.find((u) => u.id === product.stock_unit_id);
    if (!from || !to) throw new InventoryError('invalid');
    const conversions: ProductConversion[] = mappings.map((m) => ({
      productId: product.id,
      from: m.from_unit_id,
      to: m.to_unit_id,
      factor: new Quantity(BigInt(m.numerator), BigInt(m.denominator)),
    }));
    try {
      const q = convert(
        Quantity.decimal(amount, false),
        from,
        to,
        product.id,
        conversions,
      );
      q.nonnegative();
      q.toDecimal();
      if (q.numerator <= 0n) throw new Error();
      return q;
    } catch {
      throw new InventoryError('invalid');
    }
  }
  private async create(s: Session, draft: DraftProduct): Promise<Product> {
    await this.fault('before_product', s.client);
    const rows = await s.query(
      'INSERT INTO gf.products(name,stock_unit_id,purchase_unit_id,consume_unit_id,default_location_id) VALUES($1,$2,$3,$3,$4) RETURNING id::text,stock_unit_id::text,default_location_id::text,type_id::text,state',
      [draft.name, draft.stockUnitId, draft.packageUnitId, draft.locationId],
    );
    const product = rows[0] as Product;
    if (draft.conversion) {
      const c = draft.conversion;
      let factor = Quantity.fromJSON(c.factor);
      const asc = BigInt(c.fromUnitId) < BigInt(c.toUnitId);
      if (!asc) factor = new Quantity(1n).divide(factor);
      await s.query(
        'INSERT INTO gf.quantity_conversions(product_id,from_unit_id,to_unit_id,numerator,denominator,evidence) VALUES($1,$2,$3,$4,$5,$6::jsonb)',
        [
          product.id,
          asc ? c.fromUnitId : c.toUnitId,
          asc ? c.toUnitId : c.fromUnitId,
          factor.numerator.toString(),
          factor.denominator.toString(),
          JSON.stringify({ source: 'owner_confirmed', protocol: 1 }),
        ],
      );
    }
    await this.fault('after_product', s.client);
    return product;
  }
  private async purchase(
    s: Session,
    command: Exclude<Command, { action: 'inventory.consume' }>,
  ): Promise<Receipt> {
    const p: Purchase = command.payload;
    if (p.manual && this.database.schemaVersion < 9)
      throw new InventoryError('invalid');
    if (p.barcode)
      await this.lock(s, 'SELECT pg_advisory_xact_lock(470043,hashtext($1))', [
        p.barcode,
      ]);
    let pack = p.barcode ? await this.package(s, p.barcode) : null,
      product: Product;
    if (p.draft) {
      if (pack) throw new InventoryError('conflict');
      let selected: { id: string; unit_id: string } | undefined;
      if (p.draft.type) {
        if (this.database.schemaVersion < 4)
          throw new InventoryError('invalid');
        const t = p.draft.type;
        if ('create' in t) {
          if (
            this.database.schemaVersion < 5 &&
            (t.create.categoryId !== undefined || t.create.icon !== undefined)
          )
            throw new InventoryError('invalid');
          if (
            t.create.categoryId &&
            !(
              await s.query(
                'SELECT id FROM gf.categories WHERE id=$1 AND app_group AND archived_at IS NULL FOR SHARE',
                [t.create.categoryId],
              )
            ).length
          )
            throw new InventoryError('conflict');

          const rows = await s.query(
            this.database.schemaVersion >= 5
              ? 'INSERT INTO gf.product_types(name,unit_id,minimum,category_id,icon) VALUES($1,$2,$3,$4,$5) RETURNING id::text,unit_id::text'
              : 'INSERT INTO gf.product_types(name,unit_id,minimum) VALUES($1,$2,$3) RETURNING id::text,unit_id::text',
            this.database.schemaVersion >= 5
              ? [
                  t.create.name,
                  t.create.unitId,
                  t.create.minimum ?? '0',
                  t.create.categoryId ?? null,
                  t.create.icon ?? 'fallback',
                ]
              : [t.create.name, t.create.unitId, t.create.minimum ?? '0'],
          );
          selected = rows[0] as { id: string; unit_id: string };
        } else {
          const rows = await this.lock(
            s,
            'SELECT id::text,unit_id::text,version::text FROM gf.product_types WHERE id=$1 AND archived_at IS NULL FOR UPDATE',
            [t.id],
          );
          if (rows.length !== 1 || rows[0].version !== t.version)
            throw new InventoryError('conflict');
          selected = rows[0] as { id: string; unit_id: string };
        }
      }
      product = await this.create(s, p.draft);
      if (selected) {
        const c = p.draft.type!.conversion;
        if (c) {
          if (
            c.fromUnitId !== product.stock_unit_id ||
            c.toUnitId !== selected.unit_id ||
            c.fromUnitId === c.toUnitId
          )
            throw new InventoryError('invalid');
          const asc = BigInt(c.fromUnitId) < BigInt(c.toUnitId),
            factor = asc
              ? Quantity.fromJSON(c.factor)
              : new Quantity(1n).divide(Quantity.fromJSON(c.factor));
          const from = asc ? c.fromUnitId : c.toUnitId,
            to = asc ? c.toUnitId : c.fromUnitId;
          const existing = await s.query(
            'SELECT numerator::text,denominator::text FROM gf.quantity_conversions WHERE product_id=$1 AND from_unit_id=$2 AND to_unit_id=$3',
            [product.id, from, to],
          );
          if (existing.length) {
            if (
              new Quantity(
                BigInt(existing[0].numerator),
                BigInt(existing[0].denominator),
              ).compare(factor) !== 0
            )
              throw new InventoryError('invalid');
          } else
            await s.query(
              'INSERT INTO gf.quantity_conversions(product_id,from_unit_id,to_unit_id,numerator,denominator,evidence) VALUES($1,$2,$3,$4,$5,$6::jsonb)',
              [
                product.id,
                from,
                to,
                factor.numerator.toString(),
                factor.denominator.toString(),
                JSON.stringify({ source: 'owner_confirmed_first_purchase' }),
              ],
            );
        }
        await s.query('UPDATE gf.products SET type_id=$1 WHERE id=$2', [
          selected.id,
          product.id,
        ]);
        product.type_id = selected.id;
      }
      if (p.barcode) {
        const rows = await s.query(
          'INSERT INTO gf.barcodes(code,product_id,unit_id,package_amount) VALUES($1,$2,$3,$4) RETURNING id::text,product_id::text,unit_id::text,package_amount::text,version::text,archived_at',
          [p.barcode, product.id, p.draft.packageUnitId, p.draft.packageAmount],
        );
        pack = rows[0] as Package;
      }
    } else if (p.manual?.productId) {
      product = await this.product(s, p.manual.productId);
      if (
        !(
          await s.query(
            'SELECT 1 FROM gf.products WHERE id=$1 AND version=$2',
            [product.id, p.manual.version],
          )
        ).length
      )
        throw new InventoryError('conflict');
    } else {
      if (!pack || !p.barcode) throw new InventoryError('not_found');
      product = await this.product(s, pack.product_id);
      pack = await this.package(s, p.barcode, product.id);
      if (!pack || pack.version !== p.barcodeVersion)
        throw new InventoryError('conflict');
    }
    // Validate package semantics even for an explicit stock-unit opening balance.
    const packageQuantity = !pack
      ? Quantity.decimal(p.manual!.amount, false)
      : await this.quantity(s, product, pack.unit_id, pack.package_amount);
    const quantity =
      command.action === 'inventory.initial_balance'
        ? Quantity.decimal(command.payload.amount, false)
        : packageQuantity;
    const demandBefore =
      this.database.schemaVersion >= 3 && product.type_id
        ? await beforePurchase(s, product.type_id, product.id, quantity)
        : null;
    const location = p.locationId ?? product.default_location_id;
    const locations = await s.query(
      'SELECT id FROM gf.locations WHERE id=$1 AND archived_at IS NULL FOR SHARE',
      [location],
    );
    if (!locations.length) throw new InventoryError('invalid');
    if (command.action === 'inventory.initial_balance') {
      const history = await s.query(
        'SELECT id FROM gf.inventory_movements WHERE product_id=$1 LIMIT 1',
        [product.id],
      );
      if (history.length) throw new InventoryError('conflict');
    }
    const total = await s.query(
      'SELECT coalesce(sum(remaining),0)::text AS amount FROM gf.stock_batches WHERE product_id=$1',
      [product.id],
    );
    Quantity.decimal(total[0].amount, false).add(quantity).toDecimal();
    const operation = await s.query(
      'INSERT INTO gf.inventory_operations(kind,command_id) VALUES($1,$2) RETURNING id::text',
      [
        command.action === 'inventory.initial_balance'
          ? 'initial_balance'
          : 'purchase',
        command.commandId,
      ],
    );
    await this.fault('before_batch', s.client);
    const batches = await s.query(
      'INSERT INTO gf.stock_batches(product_id,unit_id,location_id,remaining,due_date,date_kind) VALUES($1,$2,$3,$4,$5,$6) RETURNING id::text,version::text,remaining::text',
      [
        product.id,
        product.stock_unit_id,
        location,
        quantity.toDecimal(),
        p.due.date,
        p.due.kind,
      ],
    );
    await this.fault('after_batch', s.client);
    await this.fault('before_movement', s.client);
    await s.query(
      'INSERT INTO gf.inventory_movements(operation_id,batch_id,product_id,unit_id,location_id,delta,quantity_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)',
      [
        operation[0].id,
        batches[0].id,
        product.id,
        product.stock_unit_id,
        location,
        quantity.toDecimal(),
        JSON.stringify({
          protocol: 1,
          ...(pack
            ? {
                barcodeId: pack.id,
                barcodeVersion: pack.version,
                packageAmount: pack.package_amount,
                packageUnitId: pack.unit_id,

                conversionFactor: packageQuantity
                  .divide(Quantity.decimal(pack.package_amount, false))
                  .toJSON(),
              }
            : { source: 'manual' }),
          stockAmount: quantity.toDecimal(),
          stockUnitId: product.stock_unit_id,
        }),
      ],
    );
    await this.fault('after_movement', s.client);
    await s.query(
      "UPDATE gf.products SET state='active',version=version+1 WHERE id=$1",
      [product.id],
    );
    if (product.type_id)
      await s.query(
        'UPDATE gf.product_types SET version=version+1 WHERE id=$1',
        [product.type_id],
      );
    let shopping: Receipt['shopping'];
    if (this.database.schemaVersion >= 3 && product.type_id) {
      await this.fault('before_demand', s.client);
      const expired = expiredBatch(p.due.date, p.due.kind, planningDay(s));
      const reduction =
        demandBefore && command.action === 'inventory.purchase' && !expired
          ? allocation(
              demandBefore.automatic,
              demandBefore.manual,
              demandBefore.packages,
              demandBefore.quantity,
            )
          : undefined;
      const row = await sync(
        s,
        product.type_id,
        reduction,
        afterStock(
          demandBefore!.state,
          demandBefore!.quantity,
          false,
          expired ? new Quantity(0n) : demandBefore!.quantity,
        ),
      );
      shopping = {
        typeId: product.type_id,
        entryId: row?.id ?? null,
        entryVersion: row?.version ?? null,
      };
      await this.fault('after_demand', s.client);
    }
    return {
      protocol: 1,
      commandId: command.commandId,
      epoch: command.epoch,
      action: command.action,
      operationId: operation[0].id,
      productId: product.id,
      unitId: product.stock_unit_id,
      ...(shopping ? { shopping } : {}),
      movements: [
        {
          batchId: batches[0].id,
          version: batches[0].version,
          delta: quantity.toDecimal(),
          remaining: batches[0].remaining,
        },
      ],
    };
  }
  private async consume(
    s: Session,
    command: Extract<Command, { action: 'inventory.consume' }>,
  ): Promise<Receipt> {
    const p: Consume = command.payload,
      t = p.target;
    let product: Product, unitId: string, amount: string;
    let exactBatch: Batch[] | undefined;
    if (t.kind === 'barcode') {
      const found = await this.package(s, t.barcode);
      if (!found) throw new InventoryError('not_found');
      product = await this.product(s, found.product_id);
      const pack = await this.package(s, t.barcode, product.id);
      if (!pack || pack.version !== t.barcodeVersion)
        throw new InventoryError('conflict');
      unitId = pack.unit_id;
      amount = pack.package_amount;
    } else if (t.kind === 'batch') {
      product = await this.product(s, t.productId);
      exactBatch = await s.query<Batch>(
        'SELECT id::text,remaining::text,version::text,due_date::text,date_kind,received_at::text AS received FROM gf.stock_batches WHERE id=$1 AND product_id=$2 FOR UPDATE',
        [t.batchId, product.id],
      );
      if (
        exactBatch.length !== 1 ||
        exactBatch[0].version !== t.version ||
        Quantity.decimal(exactBatch[0].remaining, false).numerator <= 0n
      )
        throw new InventoryError('conflict');
      unitId = product.stock_unit_id;
      amount = exactBatch[0].remaining;
    } else {
      product = await this.product(s, t.productId);
      unitId = t.unitId;
      amount = t.amount;
    }
    let remaining = await this.quantity(s, product, unitId, amount);
    const requested = remaining;
    let availableTaken = new Quantity(0n);
    const demandBefore =
      this.database.schemaVersion >= 3 && product.type_id
        ? await beforePurchase(s, product.type_id, product.id, remaining)
        : null;
    const conversionFactor = remaining
      .divide(Quantity.decimal(amount, false))
      .toJSON();
    const rows =
      exactBatch ??
      (p.batch
        ? await s.query<Batch>(
            'SELECT id::text,remaining::text,version::text,due_date::text,date_kind,received_at::text AS received FROM gf.stock_batches WHERE id=$1 AND product_id=$2 FOR UPDATE',
            [p.batch.id, product.id],
          )
        : await s.query<Batch>(
            `WITH candidates AS MATERIALIZED(SELECT id FROM gf.stock_batches WHERE product_id=$1 AND remaining>0 AND ($2::bigint IS NULL OR location_id=$2) ORDER BY due_date ASC NULLS LAST,received_at,id LIMIT 257) SELECT b.id::text,b.remaining::text,b.version::text,b.due_date::text,b.date_kind,to_char(b.received_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US') AS received FROM gf.stock_batches b JOIN candidates c ON c.id=b.id ORDER BY b.id FOR UPDATE OF b`,
            [product.id, p.locationId ?? null],
          ));
    if (p.batch && (!rows.length || rows[0].version !== p.batch.version))
      throw new InventoryError('conflict');
    rows.sort((a, b) =>
      a.due_date === b.due_date
        ? a.received === b.received
          ? BigInt(a.id) < BigInt(b.id)
            ? -1
            : 1
          : a.received.localeCompare(b.received)
        : a.due_date === null
          ? 1
          : b.due_date === null
            ? -1
            : a.due_date.localeCompare(b.due_date),
    );
    const changes: { id: string; amount: string; version: string }[] = [];
    for (const row of rows) {
      if (remaining.numerator === 0n) break;
      if (changes.length >= 256) throw new InventoryError('limit');
      const available = Quantity.decimal(row.remaining, false);
      if (available.numerator === 0n) continue;
      const taken = available.compare(remaining) < 0 ? available : remaining;
      if (!expiredBatch(row.due_date, row.date_kind, planningDay(s)))
        availableTaken = availableTaken.add(taken);
      changes.push({
        id: row.id,
        amount: taken.toDecimal(),
        version: row.version,
      });
      remaining = remaining.subtract(taken);
    }
    if (remaining.numerator !== 0n)
      throw new InventoryError(rows.length === 257 ? 'limit' : 'insufficient');
    const operation = await s.query(
      "INSERT INTO gf.inventory_operations(kind,command_id) VALUES('consume',$1) RETURNING id::text",
      [command.commandId],
    );
    await this.fault('before_batch', s.client);
    const changed = await s.query(
      `UPDATE gf.stock_batches b SET remaining=b.remaining-c.amount::numeric,version=b.version+1 FROM jsonb_to_recordset($1::jsonb) AS c(id text,amount text,version text) WHERE b.id=c.id::bigint AND b.version=c.version::bigint RETURNING b.id::text,b.remaining::text,b.version::text,b.location_id::text`,
      [JSON.stringify(changes)],
    );
    if (changed.length !== changes.length) throw new InventoryError('conflict');
    await this.fault('after_batch', s.client);
    await this.fault('before_movement', s.client);
    await s.query(
      `INSERT INTO gf.inventory_movements(operation_id,batch_id,product_id,unit_id,location_id,delta,quantity_snapshot) SELECT $1::bigint,b.id,$2::bigint,$3::bigint,b.location_id,-c.amount::numeric,jsonb_build_object('protocol',1,'amount',c.amount,'inputAmount',$5::text,'inputUnitId',$6::text,'stockUnitId',$3::bigint::text,'conversionFactor',$7::jsonb) FROM jsonb_to_recordset($4::jsonb) AS c(id text,amount text) JOIN gf.stock_batches b ON b.id=c.id::bigint`,
      [
        operation[0].id,
        product.id,
        product.stock_unit_id,
        JSON.stringify(changes),
        amount,
        unitId,
        JSON.stringify(conversionFactor),
      ],
    );
    await this.fault('after_movement', s.client);
    await s.query('UPDATE gf.products SET version=version+1 WHERE id=$1', [
      product.id,
    ]);
    if (product.type_id)
      await s.query(
        'UPDATE gf.product_types SET version=version+1 WHERE id=$1',
        [product.type_id],
      );
    const movements: MovementResult[] = changes.map((c) => {
      const b = changed.find((b) => b.id === c.id)!;
      return {
        batchId: c.id,
        version: b.version,
        delta: `-${c.amount}`,
        remaining: b.remaining,
      };
    });
    let shopping: Receipt['shopping'];
    if (this.database.schemaVersion >= 3 && product.type_id) {
      await this.fault('before_demand', s.client);
      const row = await sync(
        s,
        product.type_id,
        undefined,
        afterStock(
          demandBefore!.state,
          demandBefore!.quantity,
          true,
          demandBefore!.quantity.multiply(availableTaken.divide(requested)),
        ),
      );
      shopping = {
        typeId: product.type_id,
        entryId: row?.id ?? null,
        entryVersion: row?.version ?? null,
      };
      await this.fault('after_demand', s.client);
    }
    return {
      protocol: 1,
      commandId: command.commandId,
      epoch: command.epoch,
      action: command.action,
      operationId: operation[0].id,
      productId: product.id,
      unitId: product.stock_unit_id,
      movements,
      ...(shopping ? { shopping } : {}),
    };
  }
}
