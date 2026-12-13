import pg from 'pg';
import type { PoolClient, QueryResultRow } from 'pg';
import { SCHEMA_SHA256 } from './schema.ts';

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
  constructor(connectionString: string, maximum = 4) {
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
      application_name: 'grocyflow-standalone',
      types: exactTypes,
    });
    // Error objects can contain server details; do not log them or credentials here.
    this.pool.on('error', () => {});
    this.pool.on('connect', (client) => client.on('error', () => {}));
  }
  private async checkout(): Promise<PoolClient> {
    if (this.closing) throw new Error('Database closing');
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
      (SELECT count(*)::text FROM gf.command_epoch WHERE active) AS epochs`);
    const row = result.rows[0];
    if (
      !row.runtime_member ||
      row.migration_member ||
      row.privileged ||
      row.epochs !== '1' ||
      row.server < 180000 ||
      row.server >= 190000 ||
      row.fsync !== 'on' ||
      row.full_page_writes !== 'on' ||
      row.synchronous_commit !== 'on' ||
      row.contract?.version !== 1 ||
      row.contract?.digest !== SCHEMA_SHA256 ||
      JSON.stringify(row.migrations) !==
        JSON.stringify(['1797120000000_foundation'])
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
  ): Promise<T> {
    const client = await this.checkout();
    let committing = false,
      discard = false;
    try {
      await client.query(
        readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN',
      );
      await this.verify(client);
      const result = await work(client);
      committing = true;
      await client.query('COMMIT');
      return result;
    } catch (error) {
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
