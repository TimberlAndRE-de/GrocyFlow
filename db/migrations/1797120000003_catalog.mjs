import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export function up(pgm) {
  const names = [
    '001_foundation.sql',
    '002_inventory.sql',
    '003_shopping.sql',
    '004_catalog.sql',
  ];
  const files = names.map((n) =>
    readFileSync(new URL(n, import.meta.url), 'utf8').replace(/\r\n/g, '\n'),
  );
  pgm.sql(files[3]);
  pgm.sql(
    `UPDATE gf.schema_contract SET version=4,migration_sha256='${createHash('sha256').update(files.join('\n')).digest('hex')}'`,
  );
}
export function down() {
  throw new Error(
    'No automatic rollback; use reviewed roll-forward or matching backup',
  );
}
