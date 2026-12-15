import pg from 'pg';
import { spawn } from 'node:child_process';
import { readFile, open, lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isMainThread } from 'node:worker_threads';
if (isMainThread) process.umask(0o077);
export const backupAbort = new AbortController();
export type Config = {
  version: 1;
  host: string;
  database: string;
  adminPassword?: string;
  runtimePassword?: string;
  migrationPassword?: string;
  backupPassword?: string;
  backupKey?: string;
};
export type Image = { sha256: string; file_key: string; bytes: string };
export type File = { path: string; bytes: number; sha256: string };
export type Manifest = {
  version: 1;
  id: string;
  createdAt: string;
  snapshotStartedAt: string;
  schema: number;
  purpose: 'nightly' | 'maintenance';
  images: Image[];
  files: File[];
};
const roles = {
  admin: 'postgres',
  runtime: 'gf_app',
  migration: 'gf_migrator',
  backup: 'gf_archiver',
} as const;
export async function readConfig(file: string): Promise<Config> {
  const c = JSON.parse(await readFile(file, 'utf8'));
  if (
    c.version !== 1 ||
    !['db-m5', '127.0.0.1', 'localhost'].includes(c.host) ||
    c.database !== 'grocyflow' ||
    [
      'adminPassword',
      'runtimePassword',
      'migrationPassword',
      'backupPassword',
      'backupKey',
    ].some(
      (k) =>
        c[k] !== undefined &&
        (typeof c[k] !== 'string' || !/^[a-f0-9]{64}$/.test(c[k])),
    )
  )
    throw Error('Invalid operator configuration');
  return c;
}
export function connection(c: Config, role: keyof typeof roles) {
  const password =
    role === 'admin'
      ? c.adminPassword
      : role === 'runtime'
        ? c.runtimePassword
        : role === 'migration'
          ? c.migrationPassword
          : c.backupPassword;
  if (!password) throw Error('Required role credential is not mounted');
  return {
    host: c.host,
    port: 5432,
    database: c.database,
    user: roles[role],
    password,
    connectionTimeoutMillis: 5000,
  };
}
export function url(c: Config, role: 'migration' | 'runtime') {
  const p = connection(c, role);
  return `postgres://${p.user}:${p.password}@${p.host}:5432/${p.database}`;
}
export async function client(c: Config, role: keyof typeof roles) {
  const p = new pg.Client(connection(c, role));
  await p.connect();
  return p;
}
export async function syncDirectory(path: string) {
  const fd = await open(path, 'r');
  try {
    await fd.sync();
  } finally {
    await fd.close();
  }
}
export async function durable(path: string, body: string | Buffer) {
  const fd = await open(path, 'wx', 0o600);
  try {
    await fd.writeFile(body);
    await fd.sync();
  } finally {
    await fd.close();
  }
}
export async function digest(path: string): Promise<File> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink())
    throw Error('Nonregular backup file');
  const fd = await open(path, 'r'),
    hash = createHash('sha256');
  try {
    for await (const chunk of fd.createReadStream({ autoClose: false })) {
      if (backupAbort.signal.aborted) throw Error('Backup aborted');
      hash.update(chunk);
    }
  } finally {
    await fd.close();
  }
  return { path, bytes: stat.size, sha256: hash.digest('hex') };
}
export async function tool(
  c: Config,
  role: 'backup' | 'migration',
  binary: 'pg_dump' | 'pg_restore',
  args: string[],
) {
  const p = connection(c, role),
    pass = join('/tmp', `gf-pgpass-${randomUUID()}`);
  await durable(pass, `${p.host}:5432:${p.database}:${p.user}:${p.password}\n`);
  try {
    await new Promise<void>((ok, fail) => {
      const child = spawn(
        binary,
        ['--host', p.host, '--port', '5432', '--username', p.user, ...args],
        {
          env: { ...process.env, PGPASSFILE: pass },
          signal: backupAbort.signal,
          stdio: ['ignore', 'ignore', 'pipe'],
        },
      );
      let diagnosticBytes = 0;
      child.stderr.on('data', (d) => {
        diagnosticBytes += d.length;
        if (diagnosticBytes > 1048576) child.kill();
      });
      child.on('error', () =>
        fail(Error('PostgreSQL operator tool unavailable')),
      );
      child.on('exit', (code) =>
        code === 0
          ? ok()
          : fail(
              Error(
                'PostgreSQL operator tool failed; destination remains unaccepted',
              ),
            ),
      );
    });
  } finally {
    await unlink(pass);
  }
}
export function signingKey(c: Config) {
  if (!c.backupKey) throw Error('Backup authentication key is not mounted');
  return c.backupKey;
}
