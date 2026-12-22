import {
  provisionMailKey,
  inspectMailKey,
  rotateMailKey,
} from './mail-key.mts';
import { provisionAdmin } from '../src/lib/server/identity.ts';
import {
  readFile,
  writeFile,
  mkdir,
  open,
  readdir,
  unlink,
  copyFile,
  chmod,
  chown,
  rename,
} from 'node:fs/promises';
import { BackupStartRejected } from '../src/lib/backup-window.ts';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { migrate } from '../scripts/db-migrate.mts';
import { Database } from '../src/lib/server/database/database.ts';
import {
  readConfig,
  connection,
  url,
  client,
  tool,
  durable,
  syncDirectory,
  digest,
  type Config,
  type Image,
} from './shared.mts';
import {
  backup,
  verifyBackup,
  imageName,
  publishedBackups,
  reconcilePublished,
} from './backup.mts';
export { readConfig, backup, verifyBackup };
export async function generateSecrets(directory: string) {
  const root = resolve(directory),
    cwd = resolve(process.cwd()),
    rel = relative(cwd, root);
  if (
    !isAbsolute(directory) ||
    rel === '' ||
    (!rel.startsWith('..') && !isAbsolute(rel))
  )
    throw Error('Secrets must be outside the repository');
  await mkdir(root, { mode: 0o700 });
  const hex = () => randomBytes(32).toString('hex');
  const c: Config = {
    version: 1,
    host: 'db-m5',
    database: 'grocyflow',
    adminPassword: hex(),
    runtimePassword: hex(),
    migrationPassword: hex(),
    backupPassword: hex(),
    backupKey: hex(),
  };
  await durable(join(root, 'operator.json'), JSON.stringify(c));
  const base = { version: c.version, host: c.host, database: c.database };
  await durable(
    join(root, 'migration.json'),
    JSON.stringify({ ...base, migrationPassword: c.migrationPassword }),
  );
  await durable(
    join(root, 'backup.json'),
    JSON.stringify({
      ...base,
      backupPassword: c.backupPassword,
      backupKey: c.backupKey,
    }),
  );
  await durable(
    join(root, 'restore.json'),
    JSON.stringify({
      ...base,
      migrationPassword: c.migrationPassword,
      runtimePassword: c.runtimePassword,
      backupKey: c.backupKey,
    }),
  );
  await durable(join(root, 'postgres-password'), c.adminPassword!);
  await durable(
    join(root, 'runtime.json'),
    JSON.stringify({
      GF_DATABASE_URL: url(c, 'runtime'),
      GF_IMAGE_DIR: '/data/images',
      // Deprecated compatibility fields; normal identity runtime never accepts them as credentials.
      GROCYFLOW_PASSWORD: hex(),
      GROCYFLOW_SESSION_SECRET: hex(),
    }),
  );
  // Windows supports durable file writes but not opening directories for fsync.
  // This exception is ONLY private secret provisioning, never backup/image publication.
  if (process.platform !== 'win32') await syncDirectory(root);
}
export async function bootstrap(c: Config) {
  for (const role of ['admin', 'runtime', 'migration', 'backup'] as const)
    connection(c, role);
  const p = await client(c, 'admin');
  try {
    if (
      (await p.query("SELECT 1 FROM pg_namespace WHERE nspname='gf'")).rowCount
    )
      throw Error('Fresh cluster bootstrap only');
    const sql = (
      await readFile(new URL('../db/bootstrap.sql', import.meta.url), 'utf8')
    )
      .replace(/^\\.*$/gm, '')
      .replaceAll(':"DBNAME"', '"grocyflow"');
    await p.query(sql);
    await p.query('BEGIN');
    for (const [role, group, password] of [
      ['gf_app', 'gf_runtime', c.runtimePassword],
      ['gf_migrator', 'gf_migration', c.migrationPassword],
      ['gf_archiver', 'gf_backup', c.backupPassword],
    ]) {
      // Fixed role identifiers and validated generated hexadecimal secrets only.
      await p.query(
        `CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${password}'`,
      );
      await p.query(`GRANT ${group} TO ${role}`);
    }
    await p.query('COMMIT');
  } catch (e) {
    await p.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await p.end();
  }
}
export async function migrateExplicit(
  c: Config,
  target: 5 | 6 | 7 | 8 | 9 = 9,
) {
  await migrate(url(c, 'migration'), target);
}
export async function restore(c: Config, root: string, imagesRoot: string) {
  const started = performance.now(),
    manifest = await verifyBackup(c, root);
  const p = await client(c, 'migration');
  const epoch = randomUUID();
  try {
    const used = await p.query(
      "SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('gf','public') AND c.relkind IN ('r','p','v','m','S','f')",
    );
    if (used.rows[0].n !== 0)
      throw Error('Restore requires an empty destination database');
    await mkdir(imagesRoot, { recursive: true, mode: 0o700 });
    if ((await readdir(imagesRoot)).length)
      throw Error('Restore requires an empty destination image volume');
    await durable(
      join(imagesRoot, 'RESTORE-ACK-REQUIRED'),
      JSON.stringify({
        backupId: manifest.id,
        epoch,
        restoredAt: new Date().toISOString(),
        verified: false,
      }),
    );
    for (const image of manifest.images) {
      const name = imageName(image),
        target = join(imagesRoot, name);
      await copyFile(join(root, 'images', name), target);
      await chmod(target, 0o600);
      if (process.getuid?.() === 0) await chown(target, 1000, 1000);
      const fd = await open(target, 'r');
      await fd.sync();
      await fd.close();
    }
    if (process.getuid?.() === 0) await chown(imagesRoot, 1000, 1000);
    await syncDirectory(imagesRoot);
    if (
      !(await p.query("SELECT 1 FROM pg_namespace WHERE nspname='gf'")).rowCount
    )
      throw Error('Explicit empty-cluster bootstrap required');
    const toc = join('/tmp', `gf-restore-${randomUUID()}.list`);
    try {
      await tool(c, 'migration', 'pg_restore', [
        '--list',
        '--file=' + toc,
        join(root, 'database.dump'),
      ]);
      const list = (await readFile(toc, 'utf8'))
        .split('\n')
        .filter((line) => !/^\d+;.* SCHEMA - gf /.test(line))
        .join('\n');
      await writeFile(toc, list, { mode: 0o600 });
      await tool(c, 'migration', 'pg_restore', [
        '--dbname',
        c.database,
        '--role=gf_migration',
        '--single-transaction',
        '--exit-on-error',
        '--no-owner',
        '--use-list=' + toc,
        join(root, 'database.dump'),
      ]);
    } finally {
      await unlink(toc).catch(() => {});
    }
    await p.query('SET ROLE gf_migration');
    await p.query('BEGIN');
    if (manifest.schema >= 6) {
      await p.query(
        'UPDATE gf.auth_state SET generation=gen_random_uuid() WHERE singleton',
      );
      await p.query('UPDATE gf.sessions SET revoked_at=now()');
    }
    if (manifest.schema >= 9) {
      await p.query(
        "UPDATE gf.mail_control SET paused=true,reason='restore_confirmation_required',lease_owner=NULL,lease_until=NULL",
      );
      await p.query('UPDATE gf.smtp_config SET enabled=false');
      await p.query(
        "UPDATE gf.mail_outbox SET state='quarantined',finished_at=clock_timestamp(),last_error='restore_generation' WHERE state NOT IN ('accepted','unknown','quarantined')",
      );
      await p.query(
        'UPDATE gf.notification_events SET quarantined_at=clock_timestamp() WHERE quarantined_at IS NULL',
      );
      await p.query('DELETE FROM gf.mail_schedule');
    }
    await p.query('UPDATE gf.command_epoch SET active=false WHERE active');
    await p.query(
      'INSERT INTO gf.command_epoch(epoch,active) VALUES($1,true)',
      [epoch],
    );
    await p.query('COMMIT');
    const actual = (
      await p.query<Image>(
        'SELECT sha256,file_key,bytes::text FROM gf.product_images ORDER BY sha256',
      )
    ).rows;
    if (JSON.stringify(actual) !== JSON.stringify(manifest.images))
      throw Error('Restored image references differ');
    if (
      (
        await p.query(
          'SELECT 1 FROM gf.stock_batches b WHERE b.remaining<>(SELECT coalesce(sum(delta),0) FROM gf.inventory_movements m WHERE m.batch_id=b.id) LIMIT 1',
        )
      ).rowCount
    )
      throw Error('Restored inventory invariant failed');
    const runtime = new Database(url(c, 'runtime'), 4, {
      schemaVersion: manifest.schema as 4 | 5 | 6 | 7 | 8 | 9,
    });
    try {
      if (!(await runtime.ready()))
        throw Error('Restored schema/roles/durability unavailable');
    } finally {
      await runtime.close();
    }
    // A crash/failure before all checks must never leave an acknowledgeable gate.
    const verifiedMarker = join(
      imagesRoot,
      '.restore-verified-' + randomUUID(),
    );
    await durable(
      verifiedMarker,
      JSON.stringify({
        backupId: manifest.id,
        epoch,
        restoredAt: new Date().toISOString(),
        verified: true,
      }),
    );
    await rename(verifiedMarker, join(imagesRoot, 'RESTORE-ACK-REQUIRED'));
    await syncDirectory(imagesRoot);
    return {
      backupId: manifest.id,
      epoch,
      elapsedMs: performance.now() - started,
      accepted: false,
    };
  } finally {
    await p.end();
  }
}
export async function acknowledge(
  c: Config,
  imagesRoot: string,
  backupId: string,
) {
  const marker = join(imagesRoot, 'RESTORE-ACK-REQUIRED'),
    gate = JSON.parse(await readFile(marker, 'utf8'));
  if (gate.backupId !== backupId || gate.verified !== true)
    throw Error('Backup acknowledgement mismatch');
  const validation = await validateCurrent(c, imagesRoot);
  const p = await client(c, 'migration');
  try {
    if (
      (await p.query('SELECT epoch::text FROM gf.command_epoch WHERE active'))
        .rows[0]?.epoch !== gate.epoch
    )
      throw Error('Epoch acknowledgement mismatch');
    await unlink(marker);
    await syncDirectory(imagesRoot);
    if (validation.mailWarning)
      return {
        coreAccepted: true,
        mailWarning: validation.mailWarning,
        mail: validation.mail,
      };
  } finally {
    await p.end();
  }
}
export async function validateCurrent(c: Config, imagesRoot: string) {
  const p = await client(c, 'migration');
  try {
    const schema = (
      await p.query('SELECT version FROM gf.schema_contract WHERE singleton')
    ).rows[0]?.version;
    if (
      schema !== 4 &&
      schema !== 5 &&
      schema !== 6 &&
      schema !== 7 &&
      schema !== 8 &&
      schema !== 9
    )
      throw Error('Unsupported current schema');
    const runtime = new Database(url(c, 'runtime'), 4, {
      schemaVersion: schema,
    });
    try {
      if (!(await runtime.ready()))
        throw Error('Current schema, roles or durability unavailable');
    } finally {
      await runtime.close();
    }
    if (
      (
        await p.query(
          'SELECT 1 FROM gf.stock_batches b WHERE b.remaining<0 OR b.remaining<>(SELECT coalesce(sum(delta),0) FROM gf.inventory_movements m WHERE m.batch_id=b.id) LIMIT 1',
        )
      ).rowCount
    )
      throw Error('Current inventory invariant failed');
    const images = (
      await p.query<Image>(
        'SELECT sha256,file_key,bytes::text FROM gf.product_images ORDER BY sha256',
      )
    ).rows;
    for (const image of images) {
      const actual = await digest(join(imagesRoot, imageName(image)));
      if (
        actual.sha256 !== image.sha256 ||
        String(actual.bytes) !== image.bytes
      )
        throw Error('Current image integrity failed');
    }
    const counts = (
      await p.query(
        'SELECT (SELECT count(*)::text FROM gf.products) AS products,(SELECT count(*)::text FROM gf.stock_batches) AS batches,(SELECT count(*)::text FROM gf.inventory_operations) AS operations,(SELECT count(*)::text FROM gf.idempotency_records) AS receipts',
      )
    ).rows[0];
    const mail =
      schema === 9
        ? (
            await p.query(
              'SELECT s.enabled,m.paused,m.approved_generation<>a.generation AS "requiresReactivation" FROM gf.smtp_config s CROSS JOIN gf.mail_control m CROSS JOIN gf.auth_state a',
            )
          ).rows[0]
        : undefined;
    return {
      schema,
      images: images.length,
      counts,
      verified: true,
      ...(schema === 9
        ? {
            mail: {
              state: mail ? 'stored' : 'unavailable',
              ...mail,
              keyCheck: 'separate_operator_action',
            },
            mailWarning:
              'Core validation/ACK does not approve mail. Check the independent private key, administrative reactivation and new personal recipient/channel consent separately; a missing mail key does not prevent core ACK.',
          }
        : {}),
    };
  } finally {
    await p.end();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [action, ...args] = process.argv.slice(2);
    if (action === 'mail-key-create') {
      console.log(JSON.stringify(await provisionMailKey(args[0])));
    } else if (action === 'secrets') {
      await generateSecrets(args[0]);
      console.log('Private release credentials created; no values logged.');
    } else {
      const c = await readConfig(
        process.env.GF_OPERATOR_CONFIG_FILE || '/run/secrets/operator.json',
      );
      let result: unknown;
      if (action === 'mail-key-check')
        result = await inspectMailKey(c, args[0]);
      else if (action === 'mail-key-rotate')
        result = await rotateMailKey(c, args[0], args[1]);
      else if (action === 'admin-bootstrap' || action === 'admin-recover') {
        const input = JSON.parse(await readFile(args[0], 'utf8'));
        const connection = await client(c, 'migration');
        try {
          await connection.query('SET ROLE gf_migration');
          await provisionAdmin(connection, input, action === 'admin-recover');
        } finally {
          await connection.end();
        }
      } else if (action === 'bootstrap') await bootstrap(c);
      else if (action === 'migrate') {
        if (args.length && !['5', '6', '7', '8', '9'].includes(args[0]))
          throw Error('Unsupported explicit migration target');
        await migrateExplicit(
          c,
          args[0] === '5'
            ? 5
            : args[0] === '6'
              ? 6
              : args[0] === '7'
                ? 7
                : args[0] === '8'
                  ? 8
                  : 9,
        );
      } else if (action === 'backup')
        result = await backup(c, '/backups', '/images');
      else if (action === 'verify')
        result = { id: (await verifyBackup(c, args[0])).id, verified: true };
      else if (action === 'list')
        result = await publishedBackups(c, '/backups');
      else if (action === 'reconcile')
        result = await reconcilePublished(c, '/backups');
      else if (action === 'restore' && args[1] === '--fresh')
        result = await restore(c, args[0], '/images');
      else if (action === 'validate')
        result = await validateCurrent(c, '/images');
      else if (action === 'ack' && args[1] === '--accept-restored-state')
        result = await acknowledge(c, '/images', args[0]);
      else throw Error('Explicit operator action required');
      console.log(JSON.stringify({ action, result, completed: true }));
    }
  } catch (e) {
    if (e instanceof BackupStartRejected) {
      console.error(
        JSON.stringify({
          event: 'backup.rejected',
          code: e.code,
          message: e.message,
          attemptStarted: false,
        }),
      );
      process.exitCode = 3;
    } else {
      console.error(
        'Operator action failed. Preserve partial evidence; inspect the runbook. No automatic retry or acceptance.',
      );
      process.exitCode = 1;
    }
  }
}
