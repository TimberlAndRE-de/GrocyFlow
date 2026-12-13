import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function up(pgm) {
  /** @param {string} n */
  const sql = (n) =>
    readFileSync(new URL(n, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const content = sql('./003_shopping.sql');
  const digest = createHash('sha256')
    .update(
      sql('./001_foundation.sql') +
        '\n' +
        sql('./002_inventory.sql') +
        '\n' +
        content,
    )
    .digest('hex');
  pgm.sql(content);
  pgm.sql(
    `UPDATE gf.schema_contract SET version=3,migration_sha256='${digest}'`,
  );
}
export function down() {
  throw new Error(
    'No automatic rollback; use reviewed roll-forward or matching backup',
  );
}
