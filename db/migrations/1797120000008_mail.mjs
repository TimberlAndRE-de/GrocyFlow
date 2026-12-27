import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const text = (name) =>
  readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
export function up(pgm) {
  pgm.sql(text('009_mail.sql'));
  const digest = createHash('sha256')
    .update(
      [
        '001_foundation.sql',
        '002_inventory.sql',
        '003_shopping.sql',
        '004_catalog.sql',
        '005_experience.sql',
        '../../data/catalog-v1.json',
        '006_identity.sql',
        '007_profiles.sql',
        '008_activity.sql',
        '009_mail.sql',
      ]
        .map(text)
        .join('\n'),
    )
    .digest('hex');
  pgm.sql(
    `UPDATE gf.schema_contract SET version=9,migration_sha256='${digest}'`,
  );
}
export function down() {
  throw Error('Restore a matching verified backup; no automatic downgrade');
}
