import { lockActor, currentActor } from './auth-context.ts';
import { Mail } from './mail.ts';
import { Identity } from './identity.ts';
import * as env from '$app/env/private';
import { untilNextDay } from '../household-day.ts';
import { summarizeBatches } from './stock-availability.ts';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Database } from './database/database.ts';
import { InventoryEngine } from './inventory/engine.ts';
import { ShoppingEngine } from './shopping/engine.ts';
import { Catalog } from './catalog/catalog.ts';
import { ImageStore } from './catalog/images.ts';
import { OffClient } from './catalog/off.ts';
import { Experience } from './experience.ts';
import { buildMetadata } from './build-metadata.ts';
import { backupDiagnostics } from './backup-diagnostics.ts';
import { readConfig } from '../../../ops/shared.mts';
import { verifyBackup } from '../../../ops/backup.mts';
import { readFile } from 'node:fs/promises';
import { upstream, log } from './logging.js';
import { inventoryTiming } from './inventory/services.ts';
import { id, uuid, object, InventoryError } from './inventory/contract.ts';
export function authConfig() {
  return { timezone: env.GROCYFLOW_TIMEZONE || 'Europe/Berlin' };
}
export function identity() {
  return new Identity(standalone().database);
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
  const database = new Database(env.GF_DATABASE_URL, maximum, {
    schemaVersion: 9,
    timezone: authConfig().timezone,
  });
  const experience = new Experience(database, authConfig().timezone);
  const mailDatabase = new Database(env.GF_DATABASE_URL, 1, {
    schemaVersion: 9,
    timezone: authConfig().timezone,
  });
  let mailCa: string | undefined;
  if (env.GF_MAIL_CA_FILE) {
    try {
      const caFile = statSync(env.GF_MAIL_CA_FILE);
      if (!caFile.isFile() || caFile.size > 262144)
        throw Error('invalid_mail_ca');
      mailCa = readFileSync(env.GF_MAIL_CA_FILE, 'utf8');
    } catch {
      mailCa = 'Invalid private CA configuration';
    }
  }
  const mail = new Mail(mailDatabase, {
    appOrigin: process.env.ORIGIN,
    keyPath: env.GF_MAIL_KEY_FILE,
    ca: mailCa,
    blocked: () => shuttingDown || restorePending(),
    onFailure: () =>
      log('warn', 'catalog.optional', {
        stage: 'mail',
        failure_class: 'storage',
      }),
  });
  let mailTimer: ReturnType<typeof setTimeout>;
  const scheduleMail = () => {
    if (shuttingDown) return;
    mailTimer = setTimeout(() => {
      void mail
        .tick(false)
        .catch(() => {
          log('warn', 'catalog.optional', {
            stage: 'mail',
            failure_class: 'storage',
          });
        })
        .finally(scheduleMail);
    }, 30000);
    mailTimer.unref();
  };
  scheduleMail();
  const stopMail = () => {
    clearTimeout(mailTimer);
    mail.stop();
  };
  process.once('SIGTERM', stopMail);
  process.once('SIGINT', stopMail);
  process.once('sveltekit:shutdown', () => {
    stopMail();
    void mail.shutdown().finally(() => mailDatabase.close());
  });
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
  let timer: ReturnType<typeof setTimeout>;
  const schedule = (initial = false) => {
    if (shuttingDown) return;
    timer = setTimeout(
      () => {
        void background()
          .catch(() =>
            log('warn', 'catalog.optional', {
              stage: 'notifications',
              failure_class: 'storage',
            }),
          )
          .finally(() => schedule());
      },
      initial
        ? 1000
        : Math.min(300000, untilNextDay(Date.now(), database.timezone)),
    );
    timer.unref();
  };
  schedule(true);
  process.once('SIGTERM', () => clearTimeout(timer));
  process.once('SIGINT', () => clearTimeout(timer));
  return { database, catalog, stock, shopping, experience, mail };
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
        `SELECT p.id::text,p.name,p.version::text,p.stock_unit_id::text AS unit_id,p.default_location_id::text AS location_id,p.type_id::text,t.name AS type_name,u.name AS unit,coalesce(s.amount,'0') AS amount,i.sha256 AS image,pf.metadata-'imageSource' AS profile,pf.overrides,coalesce((SELECT jsonb_agg(jsonb_build_object('code',bc.code,'amount',bc.package_amount::text,'unit',bu.name)) FROM gf.barcodes bc JOIN gf.quantity_units bu ON bu.id=bc.unit_id WHERE bc.product_id=p.id AND bc.archived_at IS NULL),'[]'::jsonb) AS barcodes,CASE WHEN p.image_id IS NOT NULL THEN 'stored' WHEN ist.state IS NOT NULL THEN ist.state WHEN pf.metadata ? 'imageSource' AND pf.metadata->'imageSource'='null'::jsonb THEN 'missing' ELSE 'unknown' END AS image_status,CASE WHEN (pf.metadata->>'imageSource') LIKE 'https://images.openfoodfacts.org/%' THEN pf.metadata->>'imageSource' ELSE NULL END AS image_source FROM gf.products p JOIN gf.quantity_units u ON u.id=p.stock_unit_id LEFT JOIN gf.product_types t ON t.id=p.type_id LEFT JOIN gf.stock_totals s ON s.product_id=p.id AND s.unit_id=p.stock_unit_id LEFT JOIN gf.product_images i ON i.id=p.image_id LEFT JOIN gf.product_profile pf ON pf.product_id=p.id LEFT JOIN gf.product_image_status ist ON ist.product_id=p.id WHERE p.state='active' AND ($1::bigint[] IS NULL OR p.id=ANY($1::bigint[])) ORDER BY p.name,p.id`,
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
        `SELECT p.id::text AS product_id,c.id::text,'group:'||c.id::text AS tag,jsonb_build_object('default',c.display_name) AS labels FROM gf.products p JOIN gf.product_types t ON t.id=p.type_id JOIN gf.categories c ON c.id=t.category_id WHERE c.app_group AND c.archived_at IS NULL AND ($1::bigint[] IS NULL OR p.id=ANY($1::bigint[])) UNION ALL SELECT pc.product_id::text,c.id::text,c.external_tag AS tag,c.labels FROM gf.product_categories pc JOIN gf.categories c ON c.id=pc.category_id JOIN gf.products p ON p.id=pc.product_id LEFT JOIN gf.product_types t ON t.id=p.type_id WHERE NOT pc.excluded AND t.category_id IS NULL AND ($1::bigint[] IS NULL OR pc.product_id=ANY($1::bigint[]))`,
        [ids ?? null],
      )
    ).rows;
    const planningDay = database.planningDay();
    const totals = summarizeBatches(
      batches as Parameters<typeof summarizeBatches>[0],
      planningDay,
    );
    return {
      products: products.map((p) => {
        const t = totals.get(p.id);
        return {
          ...p,
          amount: t?.amount.toDecimal() ?? '0',
          available: t?.available.toDecimal() ?? '0',
          expired: t?.expired.toDecimal() ?? '0',
        };
      }),
      batches,
      categories,
      planningDay,
    };
  }, true);
}
export async function initialView() {
  const s = standalone();
  let snapshot, day;
  do {
    day = s.database.planningDay();
    if (!restorePending()) await s.experience.ensurePlanningDay();
    snapshot = await initialSnapshot();
  } while (day !== s.database.planningDay() || snapshot.planningDay !== day);
  return snapshot;
}
async function initialSnapshot() {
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
    experience: {
      master: await s.experience.master(),
      preferences: await s.experience.preferences(),
      notifications: await s.experience.notifications(),
      about: {
        ...buildMetadata,
        schemaVersion: (
          await s.database.read(
            'SELECT version FROM gf.schema_contract WHERE singleton',
          )
        )[0].version,
      },
    },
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
    await lockActor(client, String(p.action));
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
        'SELECT actor_user_id::text,epoch::text,action,receipt FROM gf.idempotency_records WHERE command_id=$1',
        [commandId],
      )
    ).rows;
    if (rows.length) {
      if (
        rows[0].actor_user_id !== currentActor()?.userId ||
        rows[0].epoch !== epoch ||
        rows[0].action !== p.action
      )
        throw new InventoryError('conflict');
      return { status: 'confirmed', receipt: rows[0].receipt };
    }
    const cancelled = (
      await client.query(
        'SELECT actor_user_id::text,epoch::text,action FROM gf.command_cancellations WHERE command_id=$1',
        [commandId],
      )
    ).rows;
    if (cancelled.length) {
      if (
        cancelled[0].actor_user_id !== currentActor()?.userId ||
        cancelled[0].epoch !== epoch ||
        cancelled[0].action !== p.action
      )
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

async function background() {
  const s = standalone();
  if (shuttingDown || restorePending() || !(await s.database.ready())) return;
  await s.experience.check();
  await s.database.transaction((c) =>
    c.query('SELECT gf.activity_prune_security()'),
  );
  const diagnostics = await backupDiagnostics();
  if (!diagnostics.enabled) return;
  await s.experience.notice(
    'backup:failure',
    'backupFailure',
    'error',
    String(
      diagnostics.failureMessage ||
        'Datensicherung fehlgeschlagen, verpasst oder Frist überschritten',
    ).slice(0, 200),
    { view: 'backup' },
    !!diagnostics.failure ||
      !!diagnostics.missed ||
      !!diagnostics.deadlineExceeded,
    String(diagnostics.failure || diagnostics.lastScheduledDate || 'pending'),
  );
  if (diagnostics.lastSuccessAt) {
    const raw = JSON.parse(
      await readFile(
        join(env.GF_BACKUP_ROOT || '/backups', 'status.json'),
        'utf8',
      ),
    );
    if (
      typeof raw.lastSuccessId !== 'string' ||
      !/^[a-zA-Z0-9._:-]+$/.test(raw.lastSuccessId)
    )
      return;
    const prior = await s.database.read(
      "SELECT fingerprint FROM gf.notification_conditions WHERE key='backup:success'",
    );
    if (prior[0]?.fingerprint === raw.lastSuccessId) return;
    const config = await readConfig(
      env.GF_BACKUP_CONFIG_FILE || '/run/secrets/backup.json',
    );
    const verified = await verifyBackup(
      config,
      join(env.GF_BACKUP_ROOT || '/backups', raw.lastSuccessId),
    );
    await s.experience.notice(
      'backup:success',
      'backupSuccess',
      'success',
      'Datensicherung abgeschlossen und verifiziert',
      { view: 'backup' },
      true,
      verified.id,
    );
  }
}
