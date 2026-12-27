import { activityContext } from '../activity-context.ts';
import { lockActor, currentActor } from '../auth-context.ts';
import type { PoolClient, QueryResultRow } from 'pg';
import {
  Database,
  CommitUnknown,
  type DatabaseTiming,
} from '../database/database.ts';
import { InventoryError, requestHash } from './contract.ts';
export type Envelope = {
  protocol: 1;
  commandId: string;
  epoch: string;
  action: string;
  payload: unknown;
};
export type Completed = {
  protocol: 1;
  commandId: string;
  epoch: string;
  action: string;
};
export type Timing = {
  phase:
    | DatabaseTiming['phase']
    | 'lock'
    | 'command'
    | 'reconciliation'
    | 'shopping.read'
    | 'types.read';
  durationMs: number;
  outcome: 'success' | 'failure';
  sqlRoundTrips?: number;
  durableCommits?: number;
};
export type Observer = (timing: Timing) => void;
/** Test-only server dependency, never accepted in command DTOs or environment configuration. */
export type FaultPoint =
  | 'before_type'
  | 'after_type'
  | 'before_assignment'
  | 'after_assignment'
  | 'before_shopping'
  | 'after_shopping'
  | 'before_demand'
  | 'after_demand'
  | 'before_product'
  | 'after_product'
  | 'before_batch'
  | 'after_batch'
  | 'before_movement'
  | 'after_movement'
  | 'before_receipt'
  | 'after_receipt'
  | 'before_commit'
  | 'after_commit'
  | 'reconciliation';
export type Session = {
  planningDay?: string;
  getPlanningDay?: () => string;
  schemaVersion?: number;
  client: PoolClient;
  query: <T extends QueryResultRow = QueryResultRow>(
    sql: string,
    values?: unknown[],
  ) => Promise<T[]>;
};
export class OutcomeUnknown extends Error {
  constructor() {
    super(
      'Outcome unknown: retain the original command and reconcile; never issue a replacement booking',
    );
  }
}

export class CommandExecutor {
  private readonly database: Database;
  private readonly options: {
    observe?: Observer;
    fault?: (
      point: FaultPoint,
      client: PoolClient | null,
    ) => void | Promise<void>;
  };
  constructor(database: Database, options: CommandExecutor['options'] = {}) {
    this.database = database;
    this.options = options;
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
  async execute<C extends Envelope, R extends Completed>(
    command: C,
    work: (session: Session) => Promise<R>,
  ): Promise<R> {
    const hash = requestHash(command),
      start = performance.now();
    let trips = 0,
      commits = 0,
      wrote = false;
    try {
      const result = await this.database.transaction(
        async (client) => {
          // BEGIN + schema verification + COMMIT are database-helper round trips.
          trips += 3;
          const s: Session = {
            getPlanningDay: () => this.database.planningDay(),
            schemaVersion: this.database.schemaVersion,
            client,
            query: async (sql, values = []) => {
              trips++;
              return (await client.query(sql, values)).rows;
            },
          };
          if (this.database.schemaVersion >= 6)
            await lockActor(client, command.action);
          const epochs = await this.lock(
            s,
            'SELECT gf.lock_command_epoch($1) AS valid',
            [command.epoch],
          );
          if (!epochs[0].valid) throw new InventoryError('stale_epoch');
          await this.lock(
            s,
            'SELECT pg_advisory_xact_lock(470042,hashtext($1))',
            [command.commandId],
          );
          const prior = await this.existing<R>(s, command, hash);
          if (prior) return prior;
          if (
            this.database.schemaVersion >= 4 &&
            (
              await s.query(
                'SELECT 1 FROM gf.command_cancellations WHERE command_id=$1',
                [command.commandId],
              )
            ).length
          )
            throw new InventoryError('conflict');
          if (
            this.database.schemaVersion >= 8 &&
            !['profile.preferences', 'notifications.read'].includes(
              command.action,
            )
          )
            await activityContext(client, command.action, command.commandId);
          wrote = true;
          const receipt = await work(s);
          const recordsMailFact =
            this.database.schemaVersion >= 9 &&
            [
              'inventory.purchase',
              'inventory.consume',
              'inventory.initial_balance',
              'shopping.finish',
            ].includes(command.action);
          await this.fault('before_receipt', client);
          await s.query(
            recordsMailFact
              ? 'WITH mail_fact AS MATERIALIZED (SELECT gf.mail_command_facts($1::uuid,$3::text)) INSERT INTO gf.idempotency_records(command_id,epoch,action,request_sha256,receipt) SELECT $1,$2,$3,$4,$5::jsonb FROM mail_fact'
              : 'INSERT INTO gf.idempotency_records(command_id,epoch,action,request_sha256,receipt) VALUES($1,$2,$3,$4,$5::jsonb)',
            [
              command.commandId,
              command.epoch,
              command.action,
              hash,
              JSON.stringify(receipt),
            ],
          );
          await this.fault('after_receipt', client);
          await this.fault('before_commit', client);
          return receipt;
        },
        false,
        (t) => {
          if (wrote && t.phase === 'commit' && t.outcome === 'success')
            commits++;
          this.emit(t);
        },
      );
      // Simulated response loss is outside the transaction and cannot roll back success.
      if (this.options.fault) {
        try {
          await this.options.fault('after_commit', null);
        } catch {
          throw new OutcomeUnknown();
        }
      }
      this.emit({
        phase: 'command',
        durationMs: performance.now() - start,
        outcome: 'success',
        sqlRoundTrips: trips,
        durableCommits: commits,
      });
      return result;
    } catch (error) {
      if (error instanceof CommitUnknown) {
        try {
          const receipt = await this.reconcile<R>(command);
          if (receipt) {
            this.emit({
              phase: 'command',
              durationMs: performance.now() - start,
              outcome: 'success',
              sqlRoundTrips: trips,
              durableCommits: commits,
            });
            return receipt;
          }
        } catch {
          /* Preserve ambiguity, including failure to reconcile. */
        }
        this.emit({
          phase: 'command',
          durationMs: performance.now() - start,
          outcome: 'failure',
          sqlRoundTrips: trips,
          durableCommits: commits,
        });
        throw new OutcomeUnknown();
      }
      this.emit({
        phase: 'command',
        durationMs: performance.now() - start,
        outcome: 'failure',
        sqlRoundTrips: trips,
        durableCommits: commits,
      });
      throw error;
    }
  }
  /** Wait for the original key lock on a fresh transaction; never execute business writes here. */
  async reconcile<R extends Completed>(command: Envelope): Promise<R | null> {
    const hash = requestHash(command),
      start = performance.now();
    let trips = 3;
    try {
      const receipt = await this.database.transaction(
        async (client) => {
          const s: Session = {
            schemaVersion: this.database.schemaVersion,
            client,
            query: async (sql, values = []) => {
              trips++;
              return (await client.query(sql, values)).rows;
            },
          };
          if (this.database.schemaVersion >= 6)
            await lockActor(client, command.action);
          await this.fault('reconciliation', client);
          const epochs = await s.query(
            'SELECT gf.lock_command_epoch($1) AS valid',
            [command.epoch],
          );
          if (!epochs[0].valid) throw new InventoryError('stale_epoch');
          await this.lock(
            s,
            'SELECT pg_advisory_xact_lock(470042,hashtext($1))',
            [command.commandId],
          );
          return this.existing<R>(s, command, hash);
        },
        false,
        (t) => this.emit(t),
      );
      this.emit({
        phase: 'reconciliation',
        durationMs: performance.now() - start,
        outcome: 'success',
        sqlRoundTrips: trips,
        durableCommits: 0,
      });
      return receipt;
    } catch (error) {
      this.emit({
        phase: 'reconciliation',
        durationMs: performance.now() - start,
        outcome: 'failure',
        sqlRoundTrips: trips,
        durableCommits: 0,
      });
      throw error;
    }
  }
  private async existing<R extends Completed>(
    s: Session,
    command: Envelope,
    hash: string,
  ): Promise<R | null> {
    const rows = await s.query(
      this.database.schemaVersion >= 6
        ? 'SELECT actor_user_id::text,epoch::text,action,request_sha256,receipt FROM gf.idempotency_records WHERE command_id=$1'
        : 'SELECT epoch::text,action,request_sha256,receipt FROM gf.idempotency_records WHERE command_id=$1',
      [command.commandId],
    );
    if (!rows.length) return null;
    if (
      (this.database.schemaVersion >= 6 &&
        rows[0].actor_user_id !== currentActor()?.userId) ||
      rows[0].epoch !== command.epoch ||
      rows[0].action !== command.action ||
      rows[0].request_sha256 !== hash
    )
      throw new InventoryError('conflict');
    return rows[0].receipt as R;
  }
}
