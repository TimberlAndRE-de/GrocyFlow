import type { PoolClient } from 'pg';
import { Database } from '../database/database.ts';
import {
  CommandExecutor,
  type Session,
  type Observer,
  type FaultPoint,
  type Timing,
} from '../inventory/commands.ts';
import { InventoryError } from '../inventory/contract.ts';
import { Quantity } from '../../standalone/quantity.ts';
import {
  normalizeShopping,
  type ShoppingCommand,
  type ShoppingReceipt,
} from './contract.ts';
import { aggregates, sync, entry, unresolved, type Entry } from './domain.ts';
export class ShoppingEngine {
  private readonly database: Database;
  private readonly options: {
    observe?: Observer;
    fault?: (
      point: FaultPoint,
      client: PoolClient | null,
    ) => void | Promise<void>;
  };
  constructor(database: Database, options: ShoppingEngine['options'] = {}) {
    if (database.schemaVersion < 3) throw new InventoryError('conflict');
    this.database = database;
    this.options = options;
  }
  private emit(t: Timing) {
    try {
      this.options.observe?.(t);
    } catch {
      /* Metrics never affect commands. */
    }
  }
  private async fault(p: FaultPoint, s: Session) {
    await this.options.fault?.(p, s.client);
  }
  private async read<T>(
    phase: 'shopping.read' | 'types.read',
    work: (s: Session) => Promise<T>,
  ): Promise<T> {
    const start = performance.now();
    let trips = 3;
    try {
      const result = await this.database.transaction(
        async (client) =>
          work({
            getPlanningDay: () => this.database.planningDay(),
            schemaVersion: this.database.schemaVersion,
            client,
            query: async (sql, values = []) => {
              trips++;
              return (await client.query(sql, values)).rows;
            },
          }),
        true,
        (t) => this.emit(t),
      );
      this.emit({
        phase,
        durationMs: performance.now() - start,
        outcome: 'success',
        sqlRoundTrips: trips,
        durableCommits: 0,
      });
      return result;
    } catch (e) {
      this.emit({
        phase,
        durationMs: performance.now() - start,
        outcome: 'failure',
        sqlRoundTrips: trips,
        durableCommits: 0,
      });
      throw e;
    }
  }
  async types() {
    return this.read('types.read', (s) => aggregates(s));
  }
  async list() {
    return this.read('shopping.read', async (s) => {
      const types = await aggregates(s);
      const rows = await s.query<Entry>(
        'SELECT e.id::text,e.type_id::text,e.text,e.done,e.version::text,coalesce(d.numerator,0)::text AS numerator,coalesce(d.denominator,1)::text AS denominator,coalesce(d.package_requests,0)::text AS packages FROM gf.shopping_entries e JOIN gf.shopping_lists l ON l.id=e.list_id AND l.active LEFT JOIN gf.manual_shopping_demand d ON d.entry_id=e.id ORDER BY e.done,e.id',
      );
      const items = rows
        .map((e) => {
          const type = types.find((t) => t.id === e.type_id),
            manual = new Quantity(BigInt(e.numerator), BigInt(e.denominator));
          return {
            id: e.id,
            version: e.version,
            done: e.done,
            kind: e.type_id ? ('type' as const) : ('free' as const),
            text: e.text,
            type: type ?? null,
            manual: manual.toJSON(),
            packages: e.packages,
          };
        })
        .filter(
          (e) =>
            e.kind === 'free' ||
            (e.type &&
              unresolved(
                e.type,
                Quantity.fromJSON(e.manual),
                BigInt(e.packages),
              )),
        );
      return { items, reviewTypes: types.filter((t) => t.status === 'review') };
    });
  }
  execute(raw: unknown): Promise<ShoppingReceipt> {
    const command = normalizeShopping(raw);
    return new CommandExecutor(this.database, this.options).execute(
      command,
      async (s) => ({
        protocol: 1,
        commandId: command.commandId,
        epoch: command.epoch,
        action: command.action,
        result: await this.apply(s, command),
      }),
    );
  }
  reconcile(raw: unknown): Promise<ShoppingReceipt | null> {
    return new CommandExecutor(
      this.database,
      this.options,
    ).reconcile<ShoppingReceipt>(normalizeShopping(raw));
  }
  private async lockTypes(s: Session, ids: string[]) {
    const start = performance.now();
    try {
      const rows = await s.query(
        'SELECT id::text,version::text,unit_id::text FROM gf.product_types WHERE id=ANY($1::bigint[]) AND archived_at IS NULL ORDER BY id FOR UPDATE',
        [[...new Set(ids)]],
      );
      if (rows.length !== new Set(ids).size)
        throw new InventoryError('not_found');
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
  private async bump(s: Session, ids: string[]) {
    await s.query(
      'UPDATE gf.product_types SET version=version+1 WHERE id=ANY($1::bigint[])',
      [[...new Set(ids)]],
    );
  }
  private async apply(
    s: Session,
    command: ShoppingCommand,
  ): Promise<Record<string, unknown>> {
    switch (command.action) {
      case 'type.create': {
        const p = command.payload;
        await this.fault('before_type', s);
        const rows = await s.query(
          'INSERT INTO gf.product_types(name,unit_id,minimum) VALUES($1,$2,$3) RETURNING id::text,version::text',
          [p.name, p.unitId, p.minimum],
        );
        await sync(s, rows[0].id);
        await this.fault('after_type', s);
        return rows[0];
      }
      case 'type.minimum': {
        const p = command.payload,
          rows = await this.lockTypes(s, [p.typeId]);
        if (rows[0].version !== p.version) throw new InventoryError('conflict');
        await this.fault('before_type', s);
        await s.query(
          'UPDATE gf.product_types SET minimum=$1,version=version+1 WHERE id=$2',
          [p.minimum, p.typeId],
        );
        const shopping = await sync(s, p.typeId);
        await this.fault('after_type', s);
        return {
          typeId: p.typeId,
          version: (BigInt(p.version) + 1n).toString(),
          entryId: shopping?.id ?? null,
          entryVersion: shopping?.version ?? null,
        };
      }
      case 'type.assign': {
        const p = command.payload,
          found = await s.query(
            'SELECT type_id::text FROM gf.products WHERE id=$1',
            [p.productId],
          );
        if (!found.length) throw new InventoryError('not_found');
        const ids = [found[0].type_id, p.typeId].filter(
            (v): v is string => !!v,
          ),
          types = await this.lockTypes(s, ids);
        const products = await s.query(
          'SELECT id::text,type_id::text,version::text,stock_unit_id::text,state FROM gf.products WHERE id=$1 FOR UPDATE',
          [p.productId],
        );
        const product = products[0];
        if (
          !product ||
          product.state !== 'active' ||
          product.type_id !== found[0].type_id ||
          product.version !== p.productVersion
        )
          throw new InventoryError('conflict');
        const target = types.find((t) => t.id === p.typeId);
        if (p.typeId && target?.version !== p.typeVersion)
          throw new InventoryError('conflict');
        await this.fault('before_assignment', s);
        if (p.conversion) {
          const c = p.conversion;
          if (
            c.fromUnitId !== product.stock_unit_id ||
            c.toUnitId !== target!.unit_id ||
            c.fromUnitId === c.toUnitId
          )
            throw new InventoryError('invalid');
          const asc = BigInt(c.fromUnitId) < BigInt(c.toUnitId),
            original = Quantity.fromJSON(c.factor),
            factor = asc ? original : new Quantity(1n).divide(original),
            from = asc ? c.fromUnitId : c.toUnitId,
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
              throw new InventoryError('conflict');
          } else
            await s.query(
              'INSERT INTO gf.quantity_conversions(product_id,from_unit_id,to_unit_id,numerator,denominator,evidence) VALUES($1,$2,$3,$4,$5,$6::jsonb)',
              [
                product.id,
                from,
                to,
                factor.numerator.toString(),
                factor.denominator.toString(),
                JSON.stringify({
                  source: 'owner_confirmed_type_assignment',
                  protocol: 1,
                }),
              ],
            );
        }
        await s.query(
          'UPDATE gf.products SET type_id=$1,version=version+1 WHERE id=$2',
          [p.typeId, p.productId],
        );
        if (p.typeId && (await aggregates(s, [p.typeId]))[0].status !== 'ok')
          throw new InventoryError('invalid');
        await this.bump(s, ids);
        for (const typeId of [...new Set(ids)].sort((a, b) =>
          BigInt(a) < BigInt(b) ? -1 : 1,
        ))
          await sync(s, typeId);
        await this.fault('after_assignment', s);
        return {
          productId: p.productId,
          typeId: p.typeId,
          productVersion: (BigInt(p.productVersion) + 1n).toString(),
        };
      }
      case 'shopping.demand': {
        const p = command.payload,
          types = await this.lockTypes(s, [p.typeId]);
        if (types[0].version !== p.typeVersion)
          throw new InventoryError('conflict');
        const current = await entry(s, p.typeId, true);
        if ((current?.version ?? null) !== p.entryVersion)
          throw new InventoryError('conflict');
        await this.fault('before_demand', s);
        const result = await sync(s, p.typeId, {
          manual: Quantity.fromJSON(p.amount),
          packages: BigInt(p.packages),
        });
        await this.fault('after_demand', s);
        return {
          typeId: p.typeId,
          entryId: result?.id ?? null,
          entryVersion: result?.version ?? null,
        };
      }
      case 'shopping.text': {
        await this.fault('before_shopping', s);
        const rows = await s.query(
          "INSERT INTO gf.shopping_entries(list_id,kind,text) SELECT id,'free',$1 FROM gf.shopping_lists WHERE active RETURNING id::text,version::text",
          [command.payload.text],
        );
        if (rows.length !== 1) throw new InventoryError('conflict');
        await this.fault('after_shopping', s);
        return rows[0];
      }
      case 'shopping.check':
      case 'shopping.finish': {
        const selected =
          command.action === 'shopping.check'
            ? [
                {
                  entryId: command.payload.entryId,
                  version: command.payload.version,
                },
              ]
            : command.payload.entries;
        const ids = selected.map((e) => e.entryId),
          found = await s.query(
            'SELECT id::text,type_id::text FROM gf.shopping_entries WHERE id=ANY($1::bigint[])',
            [ids],
          );
        if (found.length !== ids.length) throw new InventoryError('conflict');
        await this.lockTypes(
          s,
          found.map((e) => e.type_id).filter((v): v is string => !!v),
        );
        const rows = await s.query(
          'SELECT e.id::text,e.type_id::text,e.version::text,e.done,coalesce(d.numerator,0)::text AS numerator,coalesce(d.denominator,1)::text AS denominator,coalesce(d.package_requests,0)::text AS packages FROM gf.shopping_entries e JOIN gf.shopping_lists l ON l.id=e.list_id AND l.active LEFT JOIN gf.manual_shopping_demand d ON d.entry_id=e.id WHERE e.id=ANY($1::bigint[]) ORDER BY e.id FOR UPDATE OF e',
          [ids],
        );
        if (
          rows.length !== ids.length ||
          rows.some(
            (e) =>
              e.version !== selected.find((v) => v.entryId === e.id)!.version ||
              e.type_id !== found.find((f) => f.id === e.id)!.type_id ||
              (command.action === 'shopping.finish' && !e.done),
          )
        )
          throw new InventoryError('conflict');
        await this.fault('before_shopping', s);
        if (command.action === 'shopping.check') {
          const changed = await s.query(
            'UPDATE gf.shopping_entries SET done=$1,version=version+1 WHERE id=$2 RETURNING id::text,version::text,done',
            [command.payload.done, rows[0].id],
          );
          await this.fault('after_shopping', s);
          return changed[0];
        }
        const states = await aggregates(
            s,
            rows.map((r) => r.type_id).filter((v): v is string => !!v),
          ),
          removed: string[] = [],
          reopen: string[] = [];
        for (const row of rows) {
          if (
            row.type_id &&
            unresolved(
              states.find((t) => t.id === row.type_id)!,
              new Quantity(BigInt(row.numerator), BigInt(row.denominator)),
              BigInt(row.packages),
            )
          )
            reopen.push(row.id);
          else removed.push(row.id);
        }
        if (removed.length) {
          await s.query(
            'DELETE FROM gf.manual_shopping_demand WHERE entry_id=ANY($1::bigint[])',
            [removed],
          );
          await s.query(
            'DELETE FROM gf.shopping_entries WHERE id=ANY($1::bigint[])',
            [removed],
          );
        }
        const reopened = reopen.length
          ? await s.query(
              'UPDATE gf.shopping_entries SET done=false,version=version+1 WHERE id=ANY($1::bigint[]) RETURNING id::text,version::text',
              [reopen],
            )
          : [];
        await this.fault('after_shopping', s);
        return { removed, reopened };
      }
    }
  }
}
