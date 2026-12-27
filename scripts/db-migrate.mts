import pg from 'pg';
import { runner } from 'node-pg-migrate';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  SCHEMA_SHA256,
  INVENTORY_SHA256,
  SHOPPING_SHA256,
  CATALOG_SHA256,
  EXPERIENCE_SHA256,
  IDENTITY_SHA256,
  PROFILES_SHA256,
  ACTIVITY_SHA256,
  MAIL_SHA256,
  MIGRATIONS,
  schemaDigest,
} from '../src/lib/server/database/schema.ts';
export async function migrate(
  connectionString: string,
  targetVersion: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 9,
) {
  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    statement_timeout: 30000,
  });
  await client.connect();
  try {
    await client.query('SET ROLE gf_migration');
    const sql = (
      await readFile(
        new URL('../db/migrations/001_foundation.sql', import.meta.url),
        'utf8',
      )
    ).replace(/\r\n/g, '\n');
    if (createHash('sha256').update(sql).digest('hex') !== SCHEMA_SHA256)
      throw new Error('Migration file checksum mismatch');
    const inventory = (
      await readFile(
        new URL('../db/migrations/002_inventory.sql', import.meta.url),
        'utf8',
      )
    ).replace(/\r\n/g, '\n');
    if (
      createHash('sha256')
        .update(sql + '\n' + inventory)
        .digest('hex') !== INVENTORY_SHA256
    )
      throw new Error('Inventory migration checksum mismatch');
    const shopping = (
      await readFile(
        new URL('../db/migrations/003_shopping.sql', import.meta.url),
        'utf8',
      )
    ).replace(/\r\n/g, '\n');
    if (
      createHash('sha256')
        .update(sql + '\n' + inventory + '\n' + shopping)
        .digest('hex') !== SHOPPING_SHA256
    )
      throw new Error('Shopping migration checksum mismatch');
    const catalog = (
      await readFile(
        new URL('../db/migrations/004_catalog.sql', import.meta.url),
        'utf8',
      )
    ).replace(/\r\n/g, '\n');
    if (
      createHash('sha256')
        .update(sql + '\n' + inventory + '\n' + shopping + '\n' + catalog)
        .digest('hex') !== CATALOG_SHA256
    )
      throw new Error('Catalog migration checksum mismatch');
    const experience = (
      await readFile(
        new URL('../db/migrations/005_experience.sql', import.meta.url),
        'utf8',
      )
    ).replace(/\r\n/g, '\n');
    const seed = (
      await readFile(
        new URL('../data/catalog-v1.json', import.meta.url),
        'utf8',
      )
    ).replace(/\r\n/g, '\n');
    if (
      createHash('sha256')
        .update(
          [sql, inventory, shopping, catalog, experience, seed].join('\n'),
        )
        .digest('hex') !== EXPERIENCE_SHA256
    )
      throw Error('Experience migration checksum mismatch');
    const identity = (
      await readFile(
        new URL('../db/migrations/006_identity.sql', import.meta.url),
        'utf8',
      )
    ).replace(/\r\n/g, '\n');
    if (
      createHash('sha256')
        .update(
          [sql, inventory, shopping, catalog, experience, seed, identity].join(
            '\n',
          ),
        )
        .digest('hex') !== IDENTITY_SHA256
    )
      throw Error('Identity checksum mismatch');
    const profiles = (
      await readFile(
        new URL('../db/migrations/007_profiles.sql', import.meta.url),
        'utf8',
      )
    ).replace(/\r\n/g, '\n');
    if (
      createHash('sha256')
        .update(
          [
            sql,
            inventory,
            shopping,
            catalog,
            experience,
            seed,
            identity,
            profiles,
          ].join('\n'),
        )
        .digest('hex') !== PROFILES_SHA256
    )
      throw Error('Profiles checksum mismatch');
    const activity = (
      await readFile(
        new URL('../db/migrations/008_activity.sql', import.meta.url),
        'utf8',
      )
    ).replace(/\r\n/g, '\n');
    if (
      createHash('sha256')
        .update(
          [
            sql,
            inventory,
            shopping,
            catalog,
            experience,
            seed,
            identity,
            profiles,
            activity,
          ].join('\n'),
        )
        .digest('hex') !== ACTIVITY_SHA256
    )
      throw Error('Activity checksum mismatch');
    const mail = (
      await readFile(
        new URL('../db/migrations/009_mail.sql', import.meta.url),
        'utf8',
      )
    ).replace(/\r\n/g, '\n');
    if (
      createHash('sha256')
        .update(
          [
            sql,
            inventory,
            shopping,
            catalog,
            experience,
            seed,
            identity,
            profiles,
            activity,
            mail,
          ].join('\n'),
        )
        .digest('hex') !== MAIL_SHA256
    )
      throw Error('Mail checksum mismatch');
    const server = await client.query(
      "SELECT current_setting('server_version_num')::integer AS version,current_setting('fsync') AS fsync,current_setting('full_page_writes') AS full_page_writes,current_setting('synchronous_commit') AS synchronous_commit,to_regclass('gf.schema_contract') AS contract",
    );
    const row = server.rows[0];
    if (
      row.version < 180000 ||
      row.version >= 190000 ||
      row.fsync !== 'on' ||
      row.full_page_writes !== 'on' ||
      row.synchronous_commit !== 'on'
    )
      throw new Error('Unsupported PostgreSQL/durability configuration');
    if (row.contract) {
      const state = await client.query(
        'SELECT version,migration_sha256 FROM gf.schema_contract WHERE singleton',
      );
      if (
        state.rows.length !== 1 ||
        ![1, 2, 3, 4, 5, 6, 7, 8, 9].includes(state.rows[0].version) ||
        state.rows[0].version > targetVersion ||
        state.rows[0].migration_sha256 !== schemaDigest(state.rows[0].version)
      )
        throw new Error(
          'Incompatible schema contract; operator review required',
        );
      const history = await client.query(
        'SELECT name FROM gf.schema_migrations ORDER BY id',
      );
      if (
        JSON.stringify(history.rows.map((r) => r.name)) !==
        JSON.stringify(MIGRATIONS.slice(0, state.rows[0].version))
      )
        throw new Error('Unknown migration history');
      if (state.rows[0].version === targetVersion) return [];
    }
    const applied = await runner({
      dbClient: client,
      direction: 'up',
      count:
        targetVersion -
        (row.contract
          ? (
              await client.query(
                'SELECT version FROM gf.schema_contract WHERE singleton',
              )
            ).rows[0].version
          : 0),
      dir: fileURLToPath(new URL('../db/migrations/', import.meta.url)),
      migrationsTable: 'schema_migrations',
      migrationsSchema: 'gf',
      schema: 'gf',
      createSchema: false,
      createMigrationsSchema: false,
      ignorePattern: '.*\\.sql$',
      checkOrder: true,
      singleTransaction: true,
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });
    return applied;
  } finally {
    await client.end();
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv[2] !== '--apply' || !process.env.GF_MIGRATION_DATABASE_URL)
    throw new Error('Explicit --apply and GF_MIGRATION_DATABASE_URL required');
  await migrate(process.env.GF_MIGRATION_DATABASE_URL);
  console.log('Explicit schema migration completed');
}
