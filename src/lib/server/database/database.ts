import pg from 'pg';
import type { PoolClient, QueryResultRow } from 'pg';
import { schemaDigest, MIGRATIONS } from './schema.ts';
import { householdDay } from '../../household-day.ts';
export type DatabaseTiming = {
  phase: 'pool' | 'transaction' | 'commit';
  durationMs: number;
  outcome: 'success' | 'failure';
};
export type DatabaseObserver = (timing: DatabaseTiming) => void;
function report(
  observer: DatabaseObserver | undefined,
  phase: DatabaseTiming['phase'],
  start: number,
  outcome: DatabaseTiming['outcome'],
) {
  try {
    observer?.({ phase, durationMs: performance.now() - start, outcome });
  } catch {
    /* No observer may alter a committed outcome. */
  }
}

export class SchemaUnavailable extends Error {
  constructor() {
    super('Unsupported database schema or durability configuration');
  }
}
export class CommitUnknown extends Error {
  constructor() {
    super(
      'Commit outcome unknown; reconcile using command key before further action',
    );
  }
}
export class DatabaseBusy extends Error {
  constructor() {
    super('Database admission limit reached; retain the command key');
  }
}
// Per-pool parsers, never mutate global pg type handlers. NUMERIC/int8/DATE remain strings.
const exactTypes = {
  getTypeParser(oid: number, format?: string) {
    if ([20, 1700, 1082].includes(oid)) return (text: string) => text;
    return pg.types.getTypeParser(oid, format === 'binary' ? 'binary' : 'text');
  },
};
export class Database {
  readonly pool: pg.Pool;
  private closing = false;
  private endPromise?: Promise<void>;
  readonly schemaVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  readonly timezone: string;
  private readonly now: () => number;
  planningDay() {
    return householdDay(this.now(), this.timezone);
  }
  constructor(
    connectionString: string,
    maximum = 4,
    options: {
      schemaVersion?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
      timezone?: string;
      now?: () => number;
    } = {},
  ) {
    this.schemaVersion = options.schemaVersion ?? 4;
    this.timezone = options.timezone ?? 'Europe/Berlin';
    this.now = options.now ?? Date.now;
    this.planningDay();
    if (!Number.isInteger(maximum) || maximum < 1 || maximum > 10)
      throw new RangeError('Pool must have 1–10 clients');
    this.pool = new pg.Pool({
      connectionString,
      max: maximum,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 10000,
      statement_timeout: 10000,
      lock_timeout: 3000,
      idle_in_transaction_session_timeout: 15000,
      options: '-c transaction_timeout=15000',
      application_name: 'grocyflow-standalone',
      types: exactTypes,
    });
    // Error objects can contain server details; do not log them or credentials here.
    this.pool.on('error', () => {});
    this.pool.on('connect', (client) => client.on('error', () => {}));
  }
  private async checkout(): Promise<PoolClient> {
    if (this.closing) throw new Error('Database closing');
    if (this.pool.waitingCount >= 32) throw new DatabaseBusy();
    return this.pool.connect();
  }
  private async verify(client: PoolClient): Promise<void> {
    const result =
      await client.query(`SELECT current_setting('server_version_num')::integer AS server,
      current_setting('fsync') AS fsync, current_setting('full_page_writes') AS full_page_writes,
      current_setting('synchronous_commit') AS synchronous_commit,
      pg_has_role(current_user,'gf_runtime','MEMBER') AS runtime_member,
      pg_has_role(current_user,'gf_migration','MEMBER') AS migration_member,
      (SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls FROM pg_roles WHERE rolname=current_user) AS privileged,
      (SELECT jsonb_build_object('version',version,'digest',migration_sha256) FROM gf.schema_contract WHERE singleton) AS contract,
      (SELECT array_agg(name ORDER BY id) FROM gf.schema_migrations) AS migrations,
      (SELECT count(*)::text FROM gf.command_epoch WHERE active) AS epochs,
      (SELECT count(*)::text FROM gf.shopping_lists WHERE active) AS lists`);
    const row = result.rows[0];
    if (
      !row.runtime_member ||
      row.migration_member ||
      row.privileged ||
      row.epochs !== '1' ||
      (this.schemaVersion >= 3 && row.lists !== '1') ||
      row.server < 180000 ||
      row.server >= 190000 ||
      row.fsync !== 'on' ||
      row.full_page_writes !== 'on' ||
      row.synchronous_commit !== 'on' ||
      row.contract?.version !== this.schemaVersion ||
      row.contract?.digest !== schemaDigest(this.schemaVersion) ||
      JSON.stringify(row.migrations) !==
        JSON.stringify(MIGRATIONS.slice(0, this.schemaVersion))
    )
      throw new SchemaUnavailable();
  }
  /** One short read-only transaction. No last-seen writes or migrations. */
  async ready(): Promise<boolean> {
    let client: PoolClient | undefined;
    try {
      client = await this.checkout();
      await client.query('BEGIN READ ONLY');
      await this.verify(client);
      await client.query('COMMIT');
      return true;
    } catch {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return false;
    } finally {
      client?.release();
    }
  }
  async read<T extends QueryResultRow>(
    sql: string,
    values: readonly unknown[] = [],
  ): Promise<T[]> {
    return this.transaction(
      async (client) => (await client.query<T>(sql, [...values])).rows,
      true,
    );
  }
  /** Callback runs once. Never retries statements or an ambiguous COMMIT. */
  async transaction<T>(
    work: (client: PoolClient) => Promise<T>,
    readOnly = false,
    observe?: DatabaseObserver,
  ): Promise<T> {
    const poolStart = performance.now();
    const client = await this.checkout().catch((error) => {
      report(observe, 'pool', poolStart, 'failure');
      throw error;
    });
    report(observe, 'pool', poolStart, 'success');
    const transactionStart = performance.now();
    let commitStart = 0;
    let committing = false,
      discard = false;
    try {
      await client.query(
        readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN',
      );
      await this.verify(client);
      const result = await work(client);
      committing = true;
      commitStart = performance.now();
      await client.query('COMMIT');
      report(observe, 'commit', commitStart, 'success');
      report(observe, 'transaction', transactionStart, 'success');
      return result;
    } catch (error) {
      if (committing) report(observe, 'commit', commitStart, 'failure');
      report(observe, 'transaction', transactionStart, 'failure');
      if (committing) {
        discard = true;
        // A server-reported constraint/serialization failure confirms rejection.
        // Lost sockets and shutdown errors do not establish the commit outcome.
        if (!(
          error instanceof pg.DatabaseError && /^(23|40)/.test(error.code ?? '')
        ))
          throw new CommitUnknown();
      }
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw error;
    } finally {
      client.release(discard);
    }
  }
  /** Call after stopping new requests. pool.end waits for checked-out clients. */
  close(): Promise<void> {
    this.closing = true;
    return (this.endPromise ??= this.pool.end());
  }
}
