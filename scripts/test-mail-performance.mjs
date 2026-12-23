import { spawnSync, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
// Read-only archived engines from the released and locally accepted references.
for (const [kind, ref] of [
  ['v060', 'v0.6.0'],
  ['m3', '129b39f'],
  ['accepted', 'fa57981'],
]) {
  const directory = '.cache/m4-baselines/' + kind;
  mkdirSync(directory, { recursive: true });
  execFileSync('git', [
    '-c',
    'safe.directory=*',
    'archive',
    '--format=tar',
    '--output=.cache/m4-' + kind + '.tar',
    ref,
    'src/lib',
    'data',
  ]);
  execFileSync('tar', ['-xf', '.cache/m4-' + kind + '.tar', '-C', directory]);
  process.env['GF_PERF_' + kind.toUpperCase() + '_COMMIT'] = execFileSync(
    'git',
    ['-c', 'safe.directory=*', 'rev-parse', ref + '^{commit}'],
    { encoding: 'utf8' },
  ).trim();
}
const name = `grocyflow-mail-${randomBytes(6).toString('hex')}`;
const password = randomBytes(24).toString('hex');
const image =
  process.env.GF_TEST_DATABASE_IMAGE ||
  JSON.parse(readFileSync('docker/images.json', 'utf8')).database;
/** @param {string[]} args @param {string | undefined} input */
function docker(args, input = undefined) {
  const result = spawnSync('docker', args, { encoding: 'utf8', input });
  if (result.status !== 0)
    throw new Error(`Disposable Docker operation failed: ${result.stderr}`);
  return result.stdout.trim();
}
let created = false;
let volumeCreated = false;
const volume = name + '-data';
try {
  docker([
    'volume',
    'create',
    '--label',
    'com.grocyflow.m3.disposable=true',
    volume,
  ]);
  volumeCreated = true;
  docker([
    'run',
    '-d',
    '--name',
    name,
    '--user',
    '999:999',
    '--security-opt',
    'no-new-privileges',
    '--label',
    'com.grocyflow.m1.disposable=true',
    '--mount',
    `type=volume,source=${volume},target=/var/lib/postgresql`,
    '-p',
    '127.0.0.1::5432',
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-e',
    'POSTGRES_DB=grocyflow_test',
    image,
  ]);
  created = true;
  let ready = false;
  for (let i = 0; i < 60; i++) {
    const probe = spawnSync(
      'docker',
      [
        'exec',
        name,
        'pg_isready',
        '-h',
        '127.0.0.1',
        '-U',
        'postgres',
        '-d',
        'grocyflow_test',
      ],
      { stdio: 'ignore' },
    );
    if (probe.status === 0) {
      ready = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!ready) throw new Error('Disposable PostgreSQL did not become ready');
  console.log(
    docker([
      'exec',
      name,
      'psql',
      '-U',
      'postgres',
      '-d',
      'grocyflow_test',
      '-Atc',
      'SELECT version()',
    ]),
  );
  docker(
    ['exec', '-i', name, 'psql', '-U', 'postgres', '-d', 'grocyflow_test'],
    readFileSync(new URL('../db/bootstrap.sql', import.meta.url), 'utf8') +
      `\nCREATE ROLE test_runtime LOGIN PASSWORD '${password}';\nGRANT gf_runtime TO test_runtime;\nCREATE ROLE test_migration LOGIN PASSWORD '${password}';\nGRANT gf_migration TO test_migration;\nCREATE ROLE test_backup LOGIN PASSWORD '${password}';\nGRANT gf_backup TO test_backup;\n`,
  );
  for (const test of ['tests/standalone/mail-performance.mts']) {
    const port = docker(['port', name, '5432/tcp']).split(':').at(-1);
    const result = spawnSync(process.execPath, [test], {
      stdio: 'inherit',
      env: {
        ...process.env,
        GF_PG_DISPOSABLE: '1',
        GF_TEST_CONTAINER: name,
        GF_TEST_STORAGE:
          'disposable Docker named volume in host VM; not TIMBERHOME HDD/Btrfs',
        GF_TEST_ADMIN_URL: `postgres://postgres:${password}@127.0.0.1:${port}/grocyflow_test`,
        GF_TEST_RUNTIME_URL: `postgres://test_runtime:${password}@127.0.0.1:${port}/grocyflow_test`,
        GF_TEST_MIGRATION_URL: `postgres://test_migration:${password}@127.0.0.1:${port}/grocyflow_test`,
        GF_TEST_BACKUP_URL: `postgres://test_backup:${password}@127.0.0.1:${port}/grocyflow_test`,
      },
    });
    process.exitCode = result.status ?? 1;
    if (process.exitCode) break;
  }
} finally {
  if (created) {
    if (
      docker([
        'inspect',
        '--format',
        '{{index .Config.Labels "com.grocyflow.m1.disposable"}}',
        name,
      ]) !== 'true'
    ) {
      console.error('Refusing to remove unlabelled container');
      process.exitCode = 1;
    } else docker(['rm', '-f', '-v', name]);
  }
  if (volumeCreated) {
    if (
      docker([
        'volume',
        'inspect',
        '--format',
        '{{index .Labels "com.grocyflow.m3.disposable"}}',
        volume,
      ]) === 'true'
    )
      docker(['volume', 'rm', volume]);
    else {
      console.error('Refusing to remove unlabelled volume');
      process.exitCode = 1;
    }
  }
}
