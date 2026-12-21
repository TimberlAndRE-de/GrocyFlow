import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
const name = 'grocyflow-identity-recovery-' + randomBytes(6).toString('hex');
const network = name + '-net',
  volume = name + '-data',
  password = randomBytes(32).toString('hex');
const label = 'com.grocyflow.identity.disposable';
function docker(args) {
  const r = spawnSync('docker', args, { encoding: 'utf8' });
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
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--label',
      label + '=true',
      '--network',
      network,
      '--user',
      '1000:1000',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--read-only',
      '--tmpfs',
      '/tmp:size=256m,mode=1777',
      '-e',
      'GF_PG_DISPOSABLE=1',
      '-e',
      'GF_TEST_ADMIN_PASSWORD=' + password,
      process.env.GF_IDENTITY_RECOVERY_IMAGE || 'grocyflow:m1-recovery-test',
    ],
    { stdio: 'inherit' },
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
