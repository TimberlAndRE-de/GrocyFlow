import pg from 'pg';
import { backupBudget, BackupStartRejected } from '../src/lib/backup-window.ts';
import {
  mkdir,
  copyFile,
  open,
  rename,
  readFile,
  lstat,
  statfs,
  readdir,
  rm,
} from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { schemaDigest } from '../src/lib/server/database/schema.ts';
import {
  client,
  tool,
  digest,
  durable,
  syncDirectory,
  signingKey,
  type Config,
  type Image,
  type File,
  type Manifest,
  backupAbort,
} from './shared.mts';
import { updateStatus, readStatus } from './backup-status.mts';
import {
  dockhandDeadline,
  localDate,
  localStamp,
} from '../src/lib/backup-schedule.ts';
export function imageName(image: Image) {
  if (
    !/^[a-f0-9]{64}$/.test(image.sha256) ||
    !new RegExp(`^${image.sha256}\\.(webp|jpg|png)$`).test(image.file_key) ||
    !/^\d+$/.test(image.bytes)
  )
    throw Error('Invalid image reference');
  return image.file_key;
}
export class BackupBusy extends Error {}
export async function backup(
  c: Config,
  root: string,
  imagesRoot: string,
  context: { scheduledDate?: string; deadline?: string } = {},
) {
  const now = Date.now(),
    deadline = context.deadline
      ? Date.parse(context.deadline)
      : dockhandDeadline(localDate(now), localStamp(now).slice(-5));
  const maximum = Number(process.env.GF_BACKUP_MAX_MINUTES || 45) * 60000;
  if (
    !Number.isFinite(deadline) ||
    !Number.isFinite(maximum) ||
    maximum < 60000 ||
    maximum > 55 * 60000
  )
    throw Error('Invalid backup deadline/budget');
  context = { ...context, deadline: new Date(deadline).toISOString() };
  await mkdir(root, { recursive: true, mode: 0o700 });
  const lock = join(root, '.backup-lock');
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e && e.code === 'EEXIST')
      throw new BackupBusy(
        'Backup already running or interrupted lock requires review',
      );
    throw e;
  }
  const id = new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID(),
    partial = join(root, '.partial-' + id),
    destination = join(root, id);
  let p: pg.Client | undefined;
  let published = false;
  const beginning = performance.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const budget = backupBudget(now, maximum, deadline);
    timeout = setTimeout(() => backupAbort.abort(), budget);
    await updateStatus(root, {
      phase: 'running',
      attemptStarted: true,
      lastStartedAt: new Date(now).toISOString(),
      lastAttemptAt: new Date().toISOString(),
      failure: null,
      ...(context.scheduledDate
        ? { lastScheduledDate: context.scheduledDate }
        : {}),
      ...(context.deadline ? { lastDeadline: context.deadline } : {}),
    });
    await mkdir(join(partial, 'images'), { recursive: true, mode: 0o700 });
    p = await client(c, 'backup');
    await p.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const started = (
      await p.query(
        'SELECT clock_timestamp()::text AS at,pg_export_snapshot() AS snapshot',
      )
    ).rows[0];
    const schema = (await p.query('SELECT version FROM gf.schema_contract'))
      .rows[0].version;
    if (![4, 5, 6, 7, 8, 9].includes(schema))
      throw Error('Unsupported backup schema');
    const state = (
      await p.query(
        "SELECT current_setting('server_version_num')::integer AS server,current_setting('fsync') AS fsync,current_setting('full_page_writes') AS full_page_writes,current_setting('synchronous_commit') AS synchronous_commit,(SELECT migration_sha256 FROM gf.schema_contract) AS digest,pg_database_size(current_database())::text AS bytes",
      )
    ).rows[0];
    if (
      state.server < 180000 ||
      state.server >= 190000 ||
      state.fsync !== 'on' ||
      state.full_page_writes !== 'on' ||
      state.synchronous_commit !== 'on' ||
      state.digest !== schemaDigest(schema)
    )
      throw Error('Unsupported source/durability contract');
    const images = (
      await p.query<Image>(
        'SELECT sha256,file_key,bytes::text FROM gf.product_images ORDER BY sha256',
      )
    ).rows;
    const space = await statfs(root, { bigint: true });
    if (
      space.bavail * space.bsize <
      BigInt(state.bytes) * 2n +
        images.reduce((n, i) => n + BigInt(i.bytes), 0n) +
        67108864n
    )
      throw Error('Insufficient backup storage headroom');
    await tool(c, 'backup', 'pg_dump', [
      '--dbname',
      c.database,
      '--format=custom',
      '--no-owner',
      '--schema=gf',
      '--snapshot=' + started.snapshot,
      '--file=' + join(partial, 'database.dump'),
    ]);
    const files: File[] = [];
    for (const image of images) {
      const name = imageName(image),
        from = join(imagesRoot, name),
        info = await digest(from);
      if (info.sha256 !== image.sha256 || String(info.bytes) !== image.bytes)
        throw Error('Referenced image missing or corrupt');
      const to = join(partial, 'images', name);
      await copyFile(from, to);
      const fd = await open(to, 'r');
      await fd.sync();
      await fd.close();
      const copied = await digest(to);
      if (copied.sha256 !== info.sha256)
        throw Error('Image changed during backup');
      files.push({ ...copied, path: 'images/' + name });
    }
    const dump = join(partial, 'database.dump'),
      fd = await open(dump, 'r');
    await fd.sync();
    await fd.close();
    files.unshift({ ...(await digest(dump)), path: 'database.dump' });
    await p.query('COMMIT');
    await p.end();
    p = undefined;
    // --list is structural validation; only a full rehearsal establishes restorability.
    await tool(c, 'backup', 'pg_restore', ['--list', dump]);
    const payload: Manifest = {
      version: 1,
      id,
      createdAt: new Date().toISOString(),
      snapshotStartedAt: started.at,
      schema,
      purpose: context.scheduledDate ? 'nightly' : 'maintenance',
      images,
      files,
    };
    await durable(
      join(partial, 'manifest.json'),
      JSON.stringify({
        payload,
        mac: createHmac('sha256', signingKey(c))
          .update(JSON.stringify(payload))
          .digest('hex'),
      }),
    );
    await syncDirectory(join(partial, 'images'));
    await syncDirectory(partial);
    if (backupAbort.signal.aborted)
      throw Error('Backup aborted before publication');
    await rename(partial, destination);
    await syncDirectory(root);
    published = true;
    // Publication is the recovery-set commit point. Housekeeping cannot undo it.
    await finishPublishedBackup(
      c,
      root,
      payload,
      performance.now() - beginning,
    );
    return destination;
  } catch (e) {
    await updateStatus(root, {
      phase: e instanceof BackupStartRejected ? 'rejected' : 'failed',
      attemptStarted: !(e instanceof BackupStartRejected),
      lastAttemptAt: new Date(now).toISOString(),
      lastDeadline: context.deadline,
      lastDurationMs: performance.now() - beginning,
      failure:
        e instanceof BackupStartRejected
          ? e.code
          : backupAbort.signal.aborted
            ? 'deadline_or_shutdown'
            : 'backup_failed',
      deadlineExceeded:
        !!context.deadline && Date.now() > Date.parse(context.deadline),
    }).catch(() => console.error('{"event":"backup.status_failure"}'));
    throw e;
  } finally {
    clearTimeout(timeout);
    if (p) {
      await p.query('ROLLBACK').catch(() => {});
      await p.end();
    }
    await (await import('node:fs/promises')).rmdir(lock).catch((e) => {
      if (!published) throw e;
      console.error('{"event":"backup.lock_cleanup_warning","published":true}');
    });
  }
}
export async function finishPublishedBackup(
  c: Config,
  root: string,
  manifest: Manifest,
  durationMs: number,
  effects = { status: updateStatus, retention: pruneNightly },
) {
  const previousStatus = await readStatus(root);
  const previous = previousStatus.lastSuccessId ?? '';
  let warning = false;
  try {
    await effects.status(root, {
      phase: 'success',
      lastSuccessAt: manifest.createdAt,
      lastSuccessId: manifest.id,
      lastDurationMs: durationMs,
      lastSuccessDurationMs: durationMs,
      failure: null,
      deadlineExceeded:
        !!previousStatus.lastDeadline &&
        Date.now() > Date.parse(previousStatus.lastDeadline),
    });
  } catch {
    warning = true;
  }
  if (manifest.purpose === 'nightly' && !backupAbort.signal.aborted) {
    try {
      await effects.retention(c, root, [manifest.id, previous]);
    } catch {
      warning = true;
    }
  }
  if (warning)
    console.error(
      '{"event":"backup.postpublication_warning","published":true}',
    );
  return { published: true, warning };
}
// Completed, authenticated directory contents are authoritative; status is repairable.
export async function publishedBackups(c: Config, root: string) {
  const results: Manifest[] = [];
  for (const entry of await readdir(root, { withFileTypes: true }).catch(
    () => [],
  )) {
    if (
      !entry.isDirectory() ||
      !/^\d{4}-\d{2}-\d{2}T[\d.-]+Z-[a-f0-9-]{36}$/.test(entry.name)
    )
      continue;
    try {
      const m = await verifyBackup(c, join(root, entry.name));
      if (m.id === entry.name && Number.isFinite(Date.parse(m.createdAt)))
        results.push(m);
    } catch {
      /* Partial, corrupt or aborted verification never becomes success. */
    }
  }
  return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function reconcilePublished(c: Config, root: string) {
  const completed = await publishedBackups(c, root),
    newest = completed[0];
  if (!newest) return completed;
  const status = await readStatus(root);
  if (
    status.lastSuccessId !== newest.id ||
    status.phase === 'running' ||
    (status.phase === 'failed' &&
      status.lastAttemptAt &&
      status.lastAttemptAt <= newest.createdAt)
  ) {
    await syncDirectory(root);
    await updateStatus(root, {
      lastSuccessId: newest.id,
      lastSuccessAt: newest.createdAt,
      ...(status.phase === 'running' ||
      (status.lastAttemptAt && status.lastAttemptAt <= newest.createdAt)
        ? {
            phase: 'success',
            failure: null,
            deadlineExceeded:
              status.deadlineExceeded === true ||
              (!!status.lastDeadline &&
                Date.parse(newest.createdAt) > Date.parse(status.lastDeadline)),
          }
        : {}),
    });
  }
  return completed;
}
export async function pruneNightly(
  c: Config,
  root: string,
  protectedIds: string[] = [],
) {
  const candidates: Array<{ path: string; at: string }> = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (
      !entry.isDirectory() ||
      !/^\d{4}-\d{2}-\d{2}T[\d.-]+Z-[a-f0-9-]{36}$/.test(entry.name)
    )
      continue;
    const path = join(root, entry.name);
    let manifest: Manifest;
    try {
      manifest = await verifyBackup(c, path);
    } catch {
      continue;
    }
    if (manifest.purpose === 'nightly')
      candidates.push({ path, at: manifest.createdAt });
  }
  candidates.sort((a, b) => b.at.localeCompare(a.at));
  const protectedPaths = new Set(
    protectedIds
      .filter((id) => /^[\da-fTZ.-]+$/.test(id))
      .map((id) => join(root, id)),
  );
  // Only authenticated complete archive copies; never source images or maintenance sets.
  for (const candidate of candidates.slice(2)) {
    if (protectedPaths.has(candidate.path)) continue;
    if (backupAbort.signal.aborted)
      throw Error('Backup aborted during retention');
    await rm(candidate.path, { recursive: true });
  }
  await syncDirectory(root);
}
export async function verifyBackup(c: Config, root: string): Promise<Manifest> {
  const manifest = join(root, 'manifest.json');
  if ((await lstat(manifest)).size > 10485760)
    throw Error('Manifest too large');
  const { payload, mac } = JSON.parse(await readFile(manifest, 'utf8'));
  const expected = createHmac('sha256', signingKey(c))
    .update(JSON.stringify(payload))
    .digest('hex');
  if (
    typeof mac !== 'string' ||
    !/^[a-f0-9]{64}$/.test(mac) ||
    !timingSafeEqual(Buffer.from(mac), Buffer.from(expected)) ||
    payload.version !== 1 ||
    ![4, 5, 6, 7, 8, 9].includes(payload.schema) ||
    !Array.isArray(payload.files) ||
    !Array.isArray(payload.images)
  )
    throw Error('Backup authentication failed');
  const names = new Set<string>();
  for (const f of payload.files) {
    if (
      typeof f.path !== 'string' ||
      (f.path !== 'database.dump' &&
        !/^images\/[a-f0-9]{64}\.(webp|jpg|png)$/.test(f.path)) ||
      names.has(f.path)
    )
      throw Error('Invalid backup path');
    names.add(f.path);
    const actual = await digest(join(root, f.path));
    if (actual.bytes !== f.bytes || actual.sha256 !== f.sha256)
      throw Error('Backup file integrity failed');
  }
  if (!names.has('database.dump') || names.size !== payload.images.length + 1)
    throw Error('Incomplete backup');
  for (const image of payload.images)
    if (!names.has('images/' + imageName(image)))
      throw Error('Missing referenced image');
  return payload;
}
