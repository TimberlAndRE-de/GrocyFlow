import * as env from '$app/env/private';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Database } from './database/database.ts';
import { InventoryEngine } from './inventory/engine.ts';
import { ShoppingEngine } from './shopping/engine.ts';
import { Catalog } from './catalog/catalog.ts';
import { ImageStore } from './catalog/images.ts';
import { OffClient } from './catalog/off.ts';
import { upstream } from './logging.js';
import { inventoryTiming } from './inventory/services.ts';
import { id, uuid, object, InventoryError } from './inventory/contract.ts';
export function authConfig() {
  if (
    !env.GROCYFLOW_PASSWORD ||
    !env.GROCYFLOW_SESSION_SECRET ||
    env.GROCYFLOW_SESSION_SECRET.length < 32
  )
    throw new Error('Zugangskonfiguration fehlt');
  return {
    password: env.GROCYFLOW_PASSWORD,
    secret: env.GROCYFLOW_SESSION_SECRET,
    timezone: env.GROCYFLOW_TIMEZONE || 'Europe/Berlin',
  };
}
let services: ReturnType<typeof create> | undefined;
let shuttingDown = false;
process.on('SIGTERM', () => {
  shuttingDown = true;
});
process.on('SIGINT', () => {
  shuttingDown = true;
});
process.on('sveltekit:shutdown', () => {
  shuttingDown = true;
  void services?.database.close();
});
export function restorePending() {
  return (
    !!env.GF_IMAGE_DIR &&
    existsSync(join(env.GF_IMAGE_DIR, 'RESTORE-ACK-REQUIRED'))
  );
}
export async function readiness() {
  return (
    !shuttingDown && !restorePending() && (await standalone().database.ready())
  );
}
function create() {
  if (!env.GF_DATABASE_URL || !env.GF_IMAGE_DIR)
    throw new Error('Standalone-Konfiguration fehlt');
  const maximum = env.GF_POOL_MAX === undefined ? 4 : Number(env.GF_POOL_MAX);
  const database = new Database(env.GF_DATABASE_URL, maximum);
  const catalog = new Catalog(
    database,
    new ImageStore(env.GF_IMAGE_DIR, (input, init) =>
      upstream(
        'open_food_facts',
        '/external/open-food-facts/image',
        'GET',
        (request) => request(input, init),
        'headers',
      ),
    ),
    new OffClient((input, init) =>
      upstream(
        'open_food_facts',
        '/external/open-food-facts/product/:barcode',
        'GET',
        (request) => request(input, init),
        'headers',
      ),
    ),
    inventoryTiming,
  );
  const stock = new InventoryEngine(database, {
    observe: inventoryTiming,
    enrich: (s, r, c) => catalog.enrich(s, r, c),
  });
  const shopping = new ShoppingEngine(database, { observe: inventoryTiming });
  return { database, catalog, stock, shopping };
}
export function standalone() {
  return (services ??= create());
}
export async function stockView(ids?: string[]) {
  const { database } = standalone();
  if (ids?.length) ids.forEach(id);
  return database.transaction(async (client) => {
    const products = (
      await client.query(
        `SELECT p.id::text,p.name,p.version::text,p.stock_unit_id::text AS unit_id,p.default_location_id::text AS location_id,p.type_id::text,t.name AS type_name,u.name AS unit,coalesce(s.amount,'0') AS amount,i.sha256 AS image,pf.metadata-'imageSource' AS profile,pf.overrides FROM gf.products p JOIN gf.quantity_units u ON u.id=p.stock_unit_id LEFT JOIN gf.product_types t ON t.id=p.type_id LEFT JOIN gf.stock_totals s ON s.product_id=p.id AND s.unit_id=p.stock_unit_id LEFT JOIN gf.product_images i ON i.id=p.image_id LEFT JOIN gf.product_profile pf ON pf.product_id=p.id WHERE p.state='active' AND ($1::bigint[] IS NULL OR p.id=ANY($1::bigint[])) ORDER BY p.name,p.id`,
        [ids ?? null],
      )
    ).rows;
    const batches = (
      await client.query(
        'SELECT b.id::text,b.product_id::text,b.remaining::text,b.version::text,b.location_id::text,l.name AS location,b.due_date::text,b.date_kind,b.received_at::text FROM gf.stock_batches b JOIN gf.locations l ON l.id=b.location_id WHERE b.remaining>0 AND ($1::bigint[] IS NULL OR b.product_id=ANY($1::bigint[])) ORDER BY b.due_date ASC NULLS LAST,b.received_at,b.id',
        [ids ?? null],
      )
    ).rows;
    const categories = (
      await client.query(
        'SELECT pc.product_id::text,c.id::text,c.external_tag AS tag,c.labels FROM gf.product_categories pc JOIN gf.categories c ON c.id=pc.category_id WHERE NOT pc.excluded AND ($1::bigint[] IS NULL OR pc.product_id=ANY($1::bigint[]))',
        [ids ?? null],
      )
    ).rows;
    return { products, batches, categories };
  }, true);
}
export async function initialView() {
  const s = standalone();
  const [stock, shopping, types, units, locations, mini, epoch] =
    await Promise.all([
      stockView(),
      s.shopping.list(),
      s.shopping.types(),
      s.database.read(
        'SELECT id::text,name,code,dimension,scale_n::text,scale_d::text FROM gf.quantity_units ORDER BY id',
      ),
      s.database.read(
        'SELECT id::text,name FROM gf.locations WHERE archived_at IS NULL ORDER BY id',
      ),
      s.database.read(
        "SELECT value#>>'{}' AS id FROM gf.application_settings WHERE key='scan_location_id'",
      ),
      s.stock.epoch(),
    ]);
  return {
    ...stock,
    shopping,
    types,
    units,
    locations,
    mini: mini[0].id,
    epoch,
    timezone: authConfig().timezone,
  };
}
export async function referenceStatus(raw: unknown, cancel = false) {
  object(raw, ['protocol', 'commandId', 'epoch', 'action']);
  if (raw.protocol !== 1) throw new InventoryError('invalid');
  const p = raw as Record<string, unknown>,
    commandId = uuid(p.commandId),
    epoch = uuid(p.epoch);
  if (typeof p.action !== 'string' || p.action.length > 80)
    throw new InventoryError('invalid');
  const { database } = standalone();
  return database.transaction(async (client) => {
    if (
      !(
        await client.query('SELECT gf.lock_command_epoch($1) AS valid', [epoch])
      ).rows[0].valid
    )
      throw new InventoryError('stale_epoch');
    await client.query('SELECT pg_advisory_xact_lock(470042,hashtext($1))', [
      commandId,
    ]);
    const rows = (
      await client.query(
        'SELECT epoch::text,action,receipt FROM gf.idempotency_records WHERE command_id=$1',
        [commandId],
      )
    ).rows;
    if (rows.length) {
      if (rows[0].epoch !== epoch || rows[0].action !== p.action)
        throw new InventoryError('conflict');
      return { status: 'confirmed', receipt: rows[0].receipt };
    }
    const cancelled = (
      await client.query(
        'SELECT epoch::text,action FROM gf.command_cancellations WHERE command_id=$1',
        [commandId],
      )
    ).rows;
    if (cancelled.length) {
      if (cancelled[0].epoch !== epoch || cancelled[0].action !== p.action)
        throw new InventoryError('conflict');
      return { status: 'cancelled' };
    }
    if (cancel) {
      await client.query(
        'INSERT INTO gf.command_cancellations(command_id,epoch,action) VALUES($1,$2,$3)',
        [commandId, epoch, p.action],
      );
      return { status: 'cancelled' };
    }
    return { status: 'unknown' };
  });
}
