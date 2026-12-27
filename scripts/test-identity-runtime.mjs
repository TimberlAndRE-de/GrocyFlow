import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
const name = 'grocyflow-identity-runtime-' + randomBytes(6).toString('hex');
const network = name + '-net',
  volume = name + '-data',
  password = randomBytes(32).toString('hex');
const label = 'com.grocyflow.identity.disposable';
function docker(args, input) {
  const r = spawnSync('docker', args, { encoding: 'utf8', input });
  if (r.status !== 0) throw Error(r.stderr || r.stdout);
  return r.stdout.trim();
}
let net = false,
  vol = false,
  db = false;
try {
  docker([
    'network',
    'create',
    '--internal',
    '--label',
    label + '=true',
    network,
  ]);
  net = true;
  docker(['volume', 'create', '--label', label + '=true', volume]);
  vol = true;
  docker([
    'run',
    '-d',
    '--name',
    name,
    '--label',
    label + '=true',
    '--network',
    network,
    '--network-alias',
    'db-m5',
    '--user',
    '999:999',
    '--security-opt',
    'no-new-privileges',
    '--mount',
    `type=volume,source=${volume},target=/var/lib/postgresql`,
    '-e',
    'POSTGRES_DB=grocyflow',
    '-e',
    'POSTGRES_PASSWORD=' + password,
    process.env.GF_TEST_DATABASE_IMAGE || 'postgres:18-trixie',
  ]);
  db = true;
  for (let i = 0; i < 100; i++) {
    const r = spawnSync(
      'docker',
      [
        'exec',
        name,
        'pg_isready',
        '-U',
        'postgres',
        '-d',
        'grocyflow',
        '-h',
        '127.0.0.1',
      ],
      { stdio: 'ignore' },
    );
    if (r.status === 0) break;
    if (i === 99) throw Error('PG not ready');
    await new Promise((r) => setTimeout(r, 200));
  }
  const setup = `import {bootstrap} from './ops/operator.mts';import {migrate} from './scripts/db-migrate.mts';import {provisionAdmin} from './src/lib/server/identity.ts';import {client,url} from './ops/shared.mts';const p=process.env.GF_TEST_PASSWORD;const c={version:1,host:'db-m5',database:'grocyflow',adminPassword:p,runtimePassword:p,migrationPassword:p,backupPassword:p,backupKey:p};await bootstrap(c);await migrate(url(c,'migration'),9);const db=await client(c,'migration');await db.query('SET ROLE gf_migration');await provisionAdmin(db,{username:'smoke.admin',displayName:'Synthetic Smoke',password:'Synthetic smoke password'});await db.query('UPDATE gf.users SET must_change_password=false,temporary_expires_at=NULL');await db.end();`;
  docker(
    [
      'run',
      '--rm',
      '-i',
      '--label',
      label + '=true',
      '--network',
      network,
      '--entrypoint',
      'node',
      '-e',
      'GF_TEST_PASSWORD=' + password,
      process.argv[3] || 'grocyflow:m1-operator-local',
      '--input-type=module',
    ],
    setup,
  );
  const result = spawnSync(
    process.execPath,
    [
      'scripts/container-smoke.mjs',
      process.argv[2] || 'grocyflow:m1-app-local',
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        GF_SMOKE_NETWORK: network,
        GF_SMOKE_DATABASE_URL: `postgres://gf_app:${password}@db-m5:5432/grocyflow`,
      },
    },
  );
  process.exitCode = result.status ?? 1;
} finally {
  if (
    db &&
    docker([
      'inspect',
      '--format',
      '{{index .Config.Labels "' + label + '"}}',
      name,
    ]) === 'true'
  )
    docker(['rm', '-fv', name]);
  if (
    vol &&
    docker([
      'volume',
      'inspect',
      '--format',
      '{{index .Labels "' + label + '"}}',
      volume,
    ]) === 'true'
  )
    docker(['volume', 'rm', volume]);
  if (
    net &&
    docker([
      'network',
      'inspect',
      '--format',
      '{{index .Labels "' + label + '"}}',
      network,
    ]) === 'true'
  )
    docker(['network', 'rm', network]);
}
