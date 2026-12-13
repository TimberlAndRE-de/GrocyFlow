import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function up(pgm) {
  const foundation = readFileSync(
    new URL('./001_foundation.sql', import.meta.url),
    'utf8',
  ).replace(/\r\n/g, '\n');
  const sql = readFileSync(
    new URL('./002_inventory.sql', import.meta.url),
    'utf8',
  ).replace(/\r\n/g, '\n');
  const digest = createHash('sha256')
    .update(foundation + '\n' + sql)
    .digest('hex');
  pgm.sql(sql);
  pgm.sql(
    `UPDATE gf.schema_contract SET version=2,migration_sha256='${digest}'`,
  );
}
export function down() {
  throw new Error(
    'No automatic rollback: restore matching backup or roll forward',
  );
}
