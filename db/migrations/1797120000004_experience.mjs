import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const text = (name) =>
  readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const quote = (value) => "'" + String(value).replaceAll("'", "''") + "'";
/** Explicit operator migration only. No startup or inventory side effects. */
export function up(pgm) {
  const seed = text('../../data/catalog-v1.json'),
    data = JSON.parse(seed);
  pgm.sql(text('005_experience.sql'));
  for (const category of data.categories)
    pgm.sql(
      `INSERT INTO gf.categories(provider,external_tag,labels,app_group,display_name,position) VALUES('local',${quote('grocyflow:' + category.key)},jsonb_build_object('de',${quote(category.name)}),true,${quote(category.name)},${category.position}) ON CONFLICT(provider,external_tag) DO NOTHING;`,
    );
  for (const t of data.types) {
    const array = (a) => `ARRAY[${a.map(quote).join(',')}]::text[]`;
    pgm.sql(`WITH candidate AS (SELECT id FROM gf.product_types WHERE archived_at IS NULL AND (lower(trim(name))=lower(${quote(t.name)}) OR (catalog_key IS NULL AND unit_id=(SELECT id FROM gf.quantity_units WHERE code=${quote(t.unit)}) AND lower(trim(name))=ANY(${array(t.aliases.map((a) => a.trim().toLocaleLowerCase('de')))})))), inserted AS (
      INSERT INTO gf.product_types(name,unit_id,minimum,catalog_key,category_id,icon,aliases,off_tags,excludes)
      SELECT ${quote(t.name)},u.id,0,${quote(t.key)},c.id,${quote(t.icon)},${array(t.aliases)},${array(t.offTags)},${array(t.excludes)} FROM gf.quantity_units u JOIN gf.categories c ON c.provider='local' AND c.external_tag=${quote('grocyflow:' + t.category)} WHERE u.code=${quote(t.unit)} AND NOT EXISTS(SELECT 1 FROM candidate) AND NOT EXISTS(SELECT 1 FROM gf.catalog_seed_decisions WHERE key=${quote(t.key)}) ON CONFLICT(catalog_key) DO NOTHING RETURNING id
    ) INSERT INTO gf.catalog_seed_decisions(key,type_id,conflict_ids,catalog_version) VALUES(${quote(t.key)},(SELECT id FROM inserted),ARRAY(SELECT id FROM candidate),1) ON CONFLICT(key) DO NOTHING;`);
  }
  const files = [
    '001_foundation.sql',
    '002_inventory.sql',
    '003_shopping.sql',
    '004_catalog.sql',
    '005_experience.sql',
  ].map(text);
  const digest = createHash('sha256')
    .update([...files, seed].join('\n'))
    .digest('hex');
  pgm.sql(
    `UPDATE gf.schema_contract SET version=5,migration_sha256='${digest}'`,
  );
}
export function down() {
  throw Error(
    'No automatic downgrade; use matching verified backup and physical reconciliation',
  );
}
