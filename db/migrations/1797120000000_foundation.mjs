import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function up(pgm) {
  const sql = readFileSync(
    new URL('./001_foundation.sql', import.meta.url),
    'utf8',
  ).replace(/\r\n/g, '\n');
  const digest = createHash('sha256').update(sql).digest('hex');
  pgm.sql(sql);
  pgm.sql(
    `INSERT INTO gf.schema_contract(version,migration_sha256) VALUES(1,'${digest}')`,
  );
}
export function down() {
  throw new Error(
    'No automatic rollback: restore a verified matching backup or roll forward',
  );
}
