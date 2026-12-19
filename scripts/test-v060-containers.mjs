import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
const image = JSON.parse(await readFile('docker/images.json', 'utf8')).database;
const volume = 'gf-v060-empty-' + randomUUID();
const invoke = (args) => spawnSync('docker', args, { encoding: 'utf8' });
function ok(args) {
  const r = invoke(args);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
const mount = [
  '--mount',
  `type=volume,source=${volume},target=/var/lib/postgresql`,
];
const script = [
  '--mount',
  `type=bind,source=${resolve('ops/db-entrypoint.sh')},target=/opt/grocyflow/db-entrypoint.sh,readonly`,
];
function refused(user, extra = []) {
  const r = invoke([
    'run',
    '--rm',
    '--network',
    'none',
    '--user',
    user,
    '--security-opt',
    'no-new-privileges',
    ...mount,
    ...script,
    ...extra,
    '--entrypoint',
    'sh',
    image,
    '/opt/grocyflow/db-entrypoint.sh',
    'postgres',
  ]);
  assert.notEqual(r.status, 0);
  assert.match(
    r.stderr,
    /refusing initialization|999:999|Unexpected PGDATA|Unknown database mode|minor downgrade refused/,
  );
}
try {
  ok([
    'volume',
    'create',
    '--label',
    'com.grocyflow.v060.disposable=true',
    volume,
  ]);
  refused('999:999');
  refused('0:0');
  refused('999:999', ['-e', 'PGDATA=/var/lib/postgresql/wrong']);
  refused('999:999', ['-e', 'GF_DATABASE_MODE=unknown']);
  refused('999:999', ['-e', 'GF_DATABASE_MIN_MINOR=99999']);
  assert.equal(
    ok([
      'run',
      '--rm',
      '--network',
      'none',
      '--read-only',
      ...mount,
      '--entrypoint',
      'sh',
      image,
      '-ec',
      'test ! -e /var/lib/postgresql/18/docker/PG_VERSION && echo untouched',
    ]),
    'untouched',
  );
  console.log(
    'Missing cluster, wrong UID/path/mode refuse startup without initialization.',
  );
} finally {
  const found = JSON.parse(ok(['volume', 'inspect', volume]))[0];
  assert.equal(found.Labels['com.grocyflow.v060.disposable'], 'true');
  ok(['volume', 'rm', volume]);
}
