import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import {
  mkdtemp,
  readFile,
  writeFile,
  mkdir,
  rm,
  readdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes, randomUUID, createHash, createHmac } from 'node:crypto';
const personalHeaders = new Map();
const latestPersonalSessions = new Map();
async function loginPersonal(base) {
  const page = await fetch(base + '/login');
  const pre = page.headers
    .getSetCookie()
    .find((c) => c.startsWith('__Host-grocyflow-login='))
    .split(';')[0];
  const response = await fetch(base + '/login', {
    method: 'POST',
    headers: { Origin: base, Accept: 'text/html', Cookie: pre },
    body: new URLSearchParams({
      username: 'm1.fixture',
      password: 'Synthetic M5 password',
      csrf: pre.split('=')[1],
    }),
    redirect: 'manual',
  });
  assert.equal(response.status, 303);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const root = await fetch(base + '/', { headers: { Cookie: cookie } });
  personalHeaders.set(cookie, {
    'X-GrocyFlow-Context': root.headers.get('X-GrocyFlow-Context'),
    'X-CSRF-Token': createHmac('sha256', cookie.split('=')[1])
      .update('grocyflow-csrf-v1')
      .digest('base64url'),
    'X-GrocyFlow-Protocol': '2',
  });
  latestPersonalSessions.set(base, cookie);
  return response;
}
const prefix = 'grocyflow-m5-test-' + randomBytes(5).toString('hex'),
  root = await mkdtemp(join(tmpdir(), prefix + '-')),
  repo = process.cwd();
const app = process.env.GF_M5_APP_IMAGE || 'grocyflow:m5-local',
  databaseImage =
    process.env.GF_M5_DATABASE_IMAGE || 'grocyflow:m5-postgres-local',
  operator = process.env.GF_M5_OPERATOR_IMAGE || 'grocyflow:m5-operator-local';
const previousDatabaseImage = process.env.GF_M5_PREVIOUS_DATABASE_IMAGE;
const previousApp = process.env.GF_M5_PREVIOUS_APP_IMAGE;
const measurements = [];
const notRun = [];
async function recordMeasurement(value) {
  measurements.push(value);
  await mkdir('test-results', { recursive: true });
  await writeFile(
    'test-results/v060-runtime-metrics.json',
    JSON.stringify(measurements, null, 2),
  );
}

const binaryVersion = (image) =>
  docker([
    'run',
    '--rm',
    '--network',
    'none',
    '--entrypoint',
    'postgres',
    image,
    '--version',
  ]);
const projects = [prefix + '-source', prefix + '-restore'];
let checks = 0,
  restorationStart = 0;
function docker(args, options = {}) {
  const fixtureEnvironment = { ...process.env };
  for (const key of Object.keys(fixtureEnvironment))
    if (key.startsWith('GF_') || key.startsWith('COMPOSE_'))
      delete fixtureEnvironment[key];
  const r = spawnSync('docker', args, {
    env: fixtureEnvironment,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
    ...options,
  });
  if (r.status !== 0)
    throw Error(
      'Disposable Docker command failed: ' +
        (r.stderr || r.stdout).slice(-2000),
    );
  return r.stdout.trim();
}
function compose(project, args) {
  return docker([
    'compose',
    '--project-name',
    project,
    '--env-file',
    join(root, project + '.env'),
    '-f',
    'compose.m5.yaml',
    '-f',
    'compose.m5.disposable.yaml',
    ...args,
  ]);
}
function opArguments(project, args, worker = false, legacy = false) {
  const secret = worker
    ? 'operator'
    : args[0] === 'bootstrap'
      ? 'operator'
      : args[0] === 'migrate'
        ? 'migration'
        : args[0] === 'backup' || args[0] === 'verify'
          ? 'backup'
          : 'restore';
  return [
    'run',
    '--rm',
    '--network',
    project + '_database',
    ...(legacy
      ? [
          '--user',
          '1000:1000',
          '--read-only',
          '--cap-drop',
          'ALL',
          '--security-opt',
          'no-new-privileges',
          '--mount',
          `type=bind,source=${root}/secrets/${secret}.json,target=/run/secrets/operator.json,readonly`,
        ]
      : [
          '-i',
          '--user',
          '1000:1000',
          '--read-only',
          '--cap-drop',
          'ALL',
          '--security-opt',
          'no-new-privileges',
        ]),
    '--mount',
    `type=volume,source=${project}_images,target=/images`,
    '--mount',
    `type=bind,source=${root}/backups,target=/backups`,
    '--mount',
    `type=bind,source=${repo}/src,target=/app/src,readonly`,
    '--mount',
    `type=bind,source=${repo}/tests,target=/app/tests,readonly`,
    '--tmpfs',
    '/tmp:size=64m',
    '--env',
    'GF_PG_DISPOSABLE=1',
    ...(!legacy ? ['--entrypoint', 'node'] : []),
    operator,
    ...(!legacy
      ? ['ops/operator-stdin.mjs', worker ? 'worker' : 'operator']
      : []),
    ...args,
  ];
}
function op(project, args, worker = false) {
  if (args[0] === 'migrate' && args.length === 1) args = ['migrate', '5'];
  const credential =
    worker || args[0] === 'bootstrap'
      ? 'operator'
      : args[0] === 'migrate'
        ? 'migration'
        : args[0] === 'backup' || args[0] === 'verify'
          ? 'backup'
          : 'restore';
  return docker(opArguments(project, args, worker), {
    input: readFileSync(join(root, 'secrets/' + credential + '.json'), 'utf8'),
  });
}
function readFixtureFile(name) {
  assert.ok(['seed.json', 'status.json'].includes(name));
  return docker([
    'run',
    '--rm',
    '--entrypoint',
    'cat',
    '--mount',
    `type=bind,source=${root}/backups,target=/backups,readonly`,
    operator,
    '/backups/' + name,
  ]);
}
async function wait(project) {
  for (let i = 0; i < 100; i++) {
    try {
      const id = compose(project, ['ps', '-q', 'db-m5']);
      if (
        JSON.parse(docker(['inspect', id]))[0].State.Health.Status === 'healthy'
      )
        return;
    } catch {
      /* Starting fixture. */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw Error('PG fixture unavailable');
}
async function startFresh(project) {
  const file = join(root, project + '.env');
  await writeFile(
    file,
    (await readFile(file, 'utf8')).replace(
      /GF_DATABASE_MODE=[^\n]+/,
      'GF_DATABASE_MODE=initialize',
    ),
  );
  compose(project, ['up', '-d', 'db-m5']);
  await wait(project);
  await writeFile(
    file,
    (await readFile(file, 'utf8')).replace(
      'GF_DATABASE_MODE=initialize',
      'GF_DATABASE_MODE=existing',
    ),
  );
  compose(project, ['up', '-d', '--no-deps', '--force-recreate', 'db-m5']);
  await wait(project);
}
async function measureApp(project, image, recreate = false) {
  const started = performance.now();
  compose(project, [
    'up',
    '-d',
    '--no-deps',
    ...(recreate ? ['--force-recreate'] : []),
    'app-m5',
  ]);
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch('http://localhost:4281/healthz')).status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* starting */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(ready, 'App health for performance baseline');
  const elapsed = performance.now() - started;
  const id = compose(project, ['ps', '-q', 'app-m5']);
  await recordMeasurement({
    image,
    kind: 'app-start',
    startToHealthyMs: elapsed,
    stats: JSON.parse(
      docker(['stats', '--no-stream', '--format', '{{json .}}', id]),
    ),
  });
}
async function check(name, work) {
  await work();
  console.log(`ok M5 ${++checks} - ${name}`);
}
try {
  await check(
    'German disaster-recovery SSH command blocks parse as POSIX shell without execution',
    async () => {
      const text = (
        (await readFile('docs/disaster-recovery.md', 'utf8')) +
        '\n' +
        (await readFile('docs/deployment-v0.5.0.md', 'utf8')) +
        (await readFile('docs/deployment-v0.5.1.md', 'utf8')) +
        (await readFile('docs/security-v0.5.1-postgres.md', 'utf8'))
      ).replace(/\r\n/g, '\n');
      const blocks = [...text.matchAll(/```sh\r?\n([\s\S]*?)```/g)].map(
        (m) => m[1],
      );
      assert.ok(blocks.length >= 7);
      docker(
        [
          'run',
          '--rm',
          '-i',
          '--network',
          'none',
          '--entrypoint',
          'sh',
          operator,
          '-n',
        ],
        { input: blocks.join('\n') },
      );
    },
  );
  await check(
    'POSIX runbook keeps the parent SSH shell alive and fails closed on Compose 2.20.1/state errors',
    async () => {
      const helpers = (await readFile('ops/runbook-status.sh', 'utf8'))
        .replace(/\r\n/g, '\n')
        .trim();
      for (const path of [
        'docs/disaster-recovery.md',
        'docs/deployment-v0.5.0.md',
      ])
        assert.ok(
          (await readFile(path, 'utf8'))
            .replace(/\r\n/g, '\n')
            .includes(helpers),
        );
      const fixture = (await readFile('tests/runbook-shell.sh', 'utf8'))
        .replace(/\r\n/g, '\n')
        .replace('__GF_STATUS_HELPERS__', helpers);
      const output = docker(
        [
          'run',
          '--rm',
          '-i',
          '--network',
          'none',
          '--tmpfs',
          '/tmp:size=16m',
          '--entrypoint',
          'sh',
          operator,
        ],
        { input: fixture },
      );
      assert.ok(output.includes('parent-session-alive'));
    },
  );
  await mkdir(join(root, 'backups'), { mode: 0o700 });
  const generated = spawnSync(
    process.execPath,
    ['ops/operator.mts', 'secrets', join(root, 'secrets')],
    { encoding: 'utf8' },
  );
  assert.equal(generated.status, 0, generated.stderr);
  // Test-only bind readability across host/container UIDs. The parent stays private.
  docker([
    'run',
    '--rm',
    '--mount',
    `type=bind,source=${root}/secrets,target=/secrets`,
    '--user',
    '0:0',
    '--entrypoint',
    'sh',
    operator,
    '-c',
    'chmod 444 /secrets/runtime.json /secrets/backup.json /secrets/postgres-password',
  ]);
  docker([
    'run',
    '--rm',
    '--mount',
    `type=bind,source=${root}/backups,target=/backups`,
    '--user',
    '0:0',
    '--entrypoint',
    'sh',
    operator,
    '-c',
    'chown 1000:1000 /backups',
  ]);
  for (const [i, project] of projects.entries()) {
    await writeFile(
      join(root, project + '.env'),
      `GF_PROJECT=${project}\nGF_APP_IMAGE=${i === 0 && previousApp ? previousApp : app}\nGF_DATABASE_IMAGE=${i === 0 && previousDatabaseImage ? previousDatabaseImage : databaseImage}\nGF_SECRETS_DIR=${root}/secrets\nGF_APP_PORT=${i ? 4282 : 4281}\nGF_BACKUP_ENABLED=false\nGF_TEST_BACKUPS_DIR=${root}/backups\nGF_DATA_DIR=${root}/unused\nGF_ORIGIN=http://localhost:${i ? 4282 : 4281}\nGF_DISPOSABLE=true\nGF_DATABASE_MODE=initialize\n`,
    );
    if (i === 0) {
      await startFresh(project);
      compose(project, ['create', 'app-m5']);
      op(project, ['bootstrap']);
    }
  }
  const source = projects[0],
    target = projects[1];
  await check(
    'populated schema-4 backup restores, migrates to 5 and produces a verified new recovery set',
    async () => {
      const legacy = JSON.parse(
        op(source, ['legacy-seed'], true).split('\n').at(-1),
      );
      if (process.env.GF_M5_LEGACY_OPERATOR_IMAGE) {
        const args = opArguments(source, ['backup'], false, true);
        for (let i = args.length - 1; i > 0; i--)
          if (
            args[i].includes('target=/app/src,') ||
            args[i].includes('target=/app/tests,')
          )
            args.splice(i - 1, 2);
        args[args.indexOf(operator)] = process.env.GF_M5_LEGACY_OPERATOR_IMAGE;
        const output = JSON.parse(docker(args).split('\n').at(-1));
        legacy.id = output.result.split('/').at(-1);
        args[args.length - 1] = 'verify';
        args.push('/backups/' + legacy.id);
        docker(args);
        console.log(
          'Published operator 0.4.0 created and verified the schema-4 recovery set; no source overlays.',
        );
      }
      await startFresh(target);
      compose(target, ['create', 'app-m5']);
      op(target, ['bootstrap']);
      op(target, ['verify', '/backups/' + legacy.id]);
      op(target, ['restore', '/backups/' + legacy.id, '--fresh']);
      op(target, ['migrate']);
      op(target, ['validate']);
      op(target, ['legacy-verify'], true);
      op(target, ['ack', legacy.id, '--accept-restored-state']);
      const fresh = JSON.parse(op(target, ['backup']).split('\n').at(-1));
      op(target, ['verify', fresh.result]);
      // Only the generated and explicitly labelled disposable target is reset.
      const ids = JSON.parse(
        docker(['volume', 'inspect', target + '_postgres', target + '_images']),
      );
      for (const volume of ids)
        assert.equal(volume.Labels['com.grocyflow.m5.disposable'], 'true');
      compose(target, ['down', '--volumes']);
    },
  );
  await check(
    'patched PostgreSQL bootstraps a fresh empty schema-5 installation',
    async () => {
      await startFresh(target);
      compose(target, ['create', 'app-m5']);
      op(target, ['bootstrap']);
      op(target, ['migrate']);
      op(target, ['validate']);
      op(target, ['fresh-schema'], true);
      op(target, ['migrate', '9']);
      op(target, ['migrate', '9']);
      op(target, ['validate']);
      const volumes = JSON.parse(
        docker(['volume', 'inspect', target + '_postgres', target + '_images']),
      );
      for (const v of volumes)
        assert.equal(v.Labels['com.grocyflow.m5.disposable'], 'true');
      compose(target, ['down', '--volumes']);
    },
  );
  await check(
    'direct clean schema 9 install and ordered history recheck',
    async () => {
      await startFresh(target);
      compose(target, ['create', 'app-m5']);
      op(target, ['bootstrap']);
      op(target, ['migrate', '9']);
      op(target, ['migrate', '9']);
      op(target, ['validate']);
      for (const v of JSON.parse(
        docker(['volume', 'inspect', target + '_postgres', target + '_images']),
      ))
        assert.equal(v.Labels['com.grocyflow.m5.disposable'], 'true');
      compose(target, ['down', '--volumes']);
    },
  );
  op(source, ['migrate']);
  op(source, ['seed'], true);
  await check(
    'private original credentials are streamed to the hardened UID1000 operator',
    async () => {
      const result = op(source, ['validate']);
      assert.ok(JSON.parse(result.split('\n').at(-1)).completed);
    },
  );

  if (previousApp) {
    await measureApp(source, previousApp);
    compose(source, ['stop', 'app-m5']);
  }
  if (previousDatabaseImage) {
    const secretProof = async () =>
      Object.fromEntries(
        await Promise.all(
          (await readdir(join(root, 'secrets'))).sort().map(async (name) => [
            name,
            createHash('sha256')
              .update(await readFile(join(root, 'secrets', name)))
              .digest('hex'),
          ]),
        ),
      );
    async function restoreProbe(path) {
      await startFresh(target);
      compose(target, ['create', 'app-m5']);
      op(target, ['bootstrap']);
      op(target, ['verify', path]);
      op(target, ['restore', path, '--fresh']);
      op(target, ['validate']);
      const vols = JSON.parse(
        docker(['volume', 'inspect', target + '_postgres', target + '_images']),
      );
      for (const v of vols)
        assert.equal(v.Labels['com.grocyflow.m5.disposable'], 'true');
      compose(target, ['down', '--volumes']);
    }
    const secretsBefore = await secretProof();
    const mount = () =>
      JSON.parse(
        docker(['inspect', compose(source, ['ps', '-q', 'db-m5'])]),
      )[0].Mounts.find((m) => m.Destination === '/var/lib/postgresql').Name;
    const volume = mount();
    const coldVolume = source + '-cold-postgres',
      coldNetwork = source + '-cold-network',
      coldContainer = source + '-cold-db';
    async function coldCopy() {
      const started = performance.now();
      compose(source, ['restart', 'db-m5']);
      await wait(source);
      const healthyMs = performance.now() - started;
      op(source, ['image-verify'], true);
      await recordMeasurement({
        image: previousDatabaseImage,
        kind: 'old-db-restart',
        startToHealthyMs: healthyMs,
        stats: JSON.parse(
          docker([
            'stats',
            '--no-stream',
            '--format',
            '{{json .}}',
            compose(source, ['ps', '-q', 'db-m5']),
          ]),
        ),
      });
      compose(source, ['stop', 'db-m5']);
      const stopped = JSON.parse(
        docker(['inspect', compose(source, ['ps', '-a', '-q', 'db-m5'])]),
      )[0];
      assert.equal(stopped.State.Running, false);
      assert.equal(stopped.State.ExitCode, 0);
      assert.equal(
        JSON.parse(docker(['volume', 'inspect', volume]))[0].Labels[
          'com.grocyflow.m5.disposable'
        ],
        'true',
      );
      docker([
        'volume',
        'create',
        '--label',
        'com.grocyflow.m5.disposable=true',
        '--label',
        'com.docker.compose.project=' + source,
        coldVolume,
      ]);
      docker([
        'run',
        '--rm',
        '--network',
        'none',
        '--user',
        '0:0',
        '--mount',
        'type=volume,source=' + volume + ',target=/from,readonly',
        '--mount',
        'type=volume,source=' + coldVolume + ',target=/to',
        '--entrypoint',
        'sh',
        previousDatabaseImage,
        '-ec',
        'cp -a /from/. /to/',
      ]);
    }
    async function proveColdRollback() {
      docker([
        'network',
        'create',
        '--internal',
        '--label',
        'com.grocyflow.m5.disposable=true',
        '--label',
        'com.docker.compose.project=' + source,
        coldNetwork,
      ]);
      docker([
        'run',
        '-d',
        '--name',
        coldContainer,
        '--label',
        'com.grocyflow.m5.disposable=true',
        '--label',
        'com.docker.compose.project=' + source,
        '--network',
        coldNetwork,
        '--network-alias',
        'db-m5',
        '--user',
        '999:999',
        '--security-opt',
        'no-new-privileges',
        '--memory',
        '768m',
        '--pids-limit',
        '256',
        '--shm-size',
        '128m',
        '--mount',
        'type=volume,source=' + coldVolume + ',target=/var/lib/postgresql',
        previousDatabaseImage,
        'postgres',
        '-c',
        'max_connections=30',
        '-c',
        'shared_buffers=128MB',
        '-c',
        'fsync=on',
        '-c',
        'full_page_writes=on',
        '-c',
        'synchronous_commit=on',
      ]);
      let healthy = false;
      for (let i = 0; i < 100; i++) {
        const ready = spawnSync(
          'docker',
          [
            'exec',
            coldContainer,
            'pg_isready',
            '-U',
            'postgres',
            '-d',
            'grocyflow',
          ],
          { stdio: 'ignore' },
        );
        if (ready.status === 0) {
          healthy = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.ok(healthy, 'Cold-copy old image readiness');
      const args = opArguments(source, ['image-verify'], true);
      args[args.indexOf(source + '_database')] = coldNetwork;
      docker(args, {
        input: readFileSync(join(root, 'secrets/operator.json'), 'utf8'),
      });
      assert.equal(mount(), volume);
      docker(['stop', coldContainer]);
      docker(['rm', coldContainer]);
    }
    const swap = async (image) => {
      const started = performance.now();
      compose(source, ['stop', 'db-m5']);
      const path = join(root, source + '.env');
      const text = await readFile(path, 'utf8');
      assert.match(text, /\nGF_DATABASE_IMAGE=[^\n]+\n/);
      await writeFile(
        path,
        text
          .replace('GF_DATABASE_MODE=initialize', 'GF_DATABASE_MODE=existing')
          .replace(
            /\nGF_DATABASE_IMAGE=[^\n]+\n/,
            '\nGF_DATABASE_IMAGE=' + image + '\n',
          ),
      );
      compose(source, ['up', '-d', '--no-deps', '--force-recreate', 'db-m5']);
      await wait(source);
      const healthyMs = performance.now() - started;
      assert.equal(
        JSON.parse(
          docker(['inspect', compose(source, ['ps', '-q', 'db-m5'])]),
        )[0].Image,
        JSON.parse(docker(['image', 'inspect', image]))[0].Id,
      );
      assert.equal(mount(), volume);
      op(source, ['validate']);
      op(source, ['image-verify'], true);
      assert.deepEqual(await secretProof(), secretsBefore);
      await recordMeasurement({
        image,
        startToHealthyMs: healthyMs,
        stats: JSON.parse(
          docker([
            'stats',
            '--no-stream',
            '--format',
            '{{json .}}',
            compose(source, ['ps', '-q', 'db-m5']),
          ]),
        ),
      });
    };
    await check(
      'controlled old-to-patched PG18 image switch retains populated PGDATA, every table, roles, secrets and epoch',
      async () => {
        const saved = JSON.parse(op(source, ['backup']).split('\n').at(-1));
        op(source, ['verify', saved.result]);
        await restoreProbe(saved.result);
        if (process.env.GF_M5_V051_OPERATOR_IMAGE) {
          const args = opArguments(source, ['backup'], false, true);
          for (let i = args.length - 1; i > 0; i--)
            if (
              args[i].includes('target=/app/src,') ||
              args[i].includes('target=/app/tests,')
            )
              args.splice(i - 1, 2);
          args[args.indexOf(operator)] = process.env.GF_M5_V051_OPERATOR_IMAGE;
          const legacy = JSON.parse(docker(args).split('\n').at(-1));
          await restoreProbe(legacy.result);
        }
        op(source, ['image-checkpoint'], true);
        await coldCopy();
        await swap(databaseImage);
        const after = JSON.parse(op(source, ['backup']).split('\n').at(-1));
        op(source, ['verify', after.result]);
        await restoreProbe(after.result);
      },
    );
    await check(
      'patched PostgreSQL restart preserves the existing cluster and role isolation',
      async () => {
        compose(source, ['restart', 'db-m5']);
        await wait(source);
        op(source, ['image-verify'], true);
        assert.equal(mount(), volume);
      },
    );
    await check(
      'old image validates an isolated clean cold copy while original cluster stays on new image',
      proveColdRollback,
    );
    if (binaryVersion(previousDatabaseImage) === binaryVersion(databaseImage)) {
      await check(
        'same PostgreSQL binary version permits controlled image rollback and forward without reinitializing data',
        async () => {
          await swap(previousDatabaseImage);
          await swap(databaseImage);
        },
      );
    } else {
      notRun.push(
        'Same-binary rollback not applicable; minor downgrade forbidden. Use cold pre-switch copy.',
      );
    }
  }
  if (previousApp) {
    const envfile = join(root, source + '.env');
    await writeFile(
      envfile,
      (await readFile(envfile, 'utf8')).replace(
        'GF_APP_IMAGE=' + previousApp,
        'GF_APP_IMAGE=' + app,
      ),
    );
  }
  op(source, ['migrate', '9']);
  op(source, ['identity-fixture'], true);
  const databaseBeforeAppSwitch = compose(source, ['ps', '-q', 'db-m5']);
  await measureApp(source, app, Boolean(previousApp));
  assert.equal(
    compose(source, ['ps', '-q', 'db-m5']),
    databaseBeforeAppSwitch,
    'App switch must not recreate DB',
  );
  await mkdir('test-results', { recursive: true });
  await writeFile(
    'test-results/v060-runtime-metrics.json',
    JSON.stringify(measurements, null, 2),
  );
  compose(source, ['start', 'app-m5']);
  await check(
    'exactly two services, private database/no DB port, app-only secrets and health',
    async () => {
      const config = JSON.parse(
        compose(source, ['config', '--format', 'json']),
      );
      assert.deepEqual(Object.keys(config.services).sort(), [
        'app-m5',
        'db-m5',
      ]);
      assert.equal(config.services['db-m5'].ports, undefined);
      assert.equal(config.networks.database.internal, true);
      assert.equal(config.services['app-m5'].restart, 'no');
      assert.equal(config.services['app-m5'].user, '1000:1000');
      assert.ok(
        !JSON.stringify(config.services['app-m5']).includes('operator.json'),
      );
      for (let i = 0; i < 100; i++) {
        try {
          if ((await fetch('http://localhost:4281/healthz')).status === 200)
            return;
        } catch {
          /* Wait for the isolated listener. */
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      throw Error('Application not ready');
    },
  );
  let reverseRestoreVerified = false;
  let backupPath;
  await check(
    'container About reports actual package, source commit and schema',
    async () => {
      const base = 'http://localhost:4281';
      const login = await loginPersonal(base);
      assert.equal(login.status, 303);
      const r = await fetch(base + '/api/standalone/about', {
        headers: {
          Cookie: login.headers.get('set-cookie').split(';')[0],
          ...personalHeaders.get(login.headers.get('set-cookie').split(';')[0]),
        },
      });
      assert.equal(r.status, 200);
      const metadata = await r.json();
      assert.equal(
        metadata.version,
        JSON.parse(await readFile('package.json', 'utf8')).version,
      );
      assert.equal(metadata.schemaVersion, 9);
      assert.match(metadata.commit, /^[a-f0-9]{40}$/);
      if (process.env.GF_EXPECT_BUILD_COMMIT)
        assert.equal(metadata.commit, process.env.GF_EXPECT_BUILD_COMMIT);
    },
  );
  await check('live consistent exported-snapshot DB/image backup', async () => {
    const id = compose(source, ['ps', '-q', 'app-m5']),
      time = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Europe/Berlin',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(new Date());
    const output = docker([
      'exec',
      '-e',
      'GF_BACKUP_TIME=' + time,
      id,
      'node',
      '--input-type=module',
      '-e',
      "import {startScheduler,stopScheduler} from './ops/scheduler.mts';await startScheduler();stopScheduler();",
    ]);
    backupPath = JSON.parse(
      output.split('\n').find((line) => line.includes('backup.complete')),
    ).result;
    op(source, ['verify', backupPath]);
  });
  await check(
    'backup window rejects before start, preserves last verified success and releases locks without poisoning abort state',
    async () => {
      op(source, ['window-rejection'], true);
    },
  );
  if (process.env.GF_M5_V100_OPERATOR_IMAGE)
    await check(
      'released 1.0.0 backup, damaged dump rejection and fresh candidate restore',
      async () => {
        const released = process.env.GF_M5_V100_OPERATOR_IMAGE;
        function pristine(project, image, command) {
          const args = opArguments(project, command);
          for (let i = args.length - 1; i > 0; i--)
            if (
              args[i].includes('target=/app/src,') ||
              args[i].includes('target=/app/tests,')
            )
              args.splice(i - 1, 2);
          args[args.indexOf(operator)] = image;
          const role = ['backup', 'verify'].includes(command[0])
            ? 'backup'
            : 'restore';
          return JSON.parse(
            docker(args, {
              input: readFileSync(
                join(root, 'secrets', role + '.json'),
                'utf8',
              ),
            })
              .split('\n')
              .at(-1),
          ).result;
        }
        assert.equal(
          pristine(source, released, ['verify', backupPath]).verified,
          true,
        );
        const reversePath = pristine(source, operator, ['backup']);
        const path = pristine(source, released, ['backup']);
        assert.match(path, /^\/backups\/[0-9][a-zA-Z0-9_.-]+$/);
        op(source, ['verify', path]);
        op(source, ['post-backup'], true);
        await startFresh(target);
        compose(target, ['create', 'app-m5']);
        op(target, ['bootstrap']);
        await check(
          '1.0.1 operator backup restored by published 1.0.0 with epoch and mail protection',
          async () => {
            const verified = pristine(target, released, [
              'verify',
              reversePath,
            ]);
            assert.equal(verified.verified, true);
            const recovery = pristine(target, released, [
              'restore',
              reversePath,
              '--fresh',
            ]);
            assert.equal(recovery.backupId, verified.id);
            assert.equal(recovery.accepted, false);
            assert.equal(
              pristine(target, released, ['validate']).verified,
              true,
            );
            assert.throws(() =>
              pristine(target, released, [
                'ack',
                'wrong',
                '--accept-restored-state',
              ]),
            );
            op(target, ['verify-restored'], true);
            pristine(target, released, [
              'ack',
              verified.id,
              '--accept-restored-state',
            ]);
            reverseRestoreVerified = true;
            for (const volume of JSON.parse(
              docker([
                'volume',
                'inspect',
                target + '_postgres',
                target + '_images',
              ]),
            ))
              assert.equal(
                volume.Labels['com.grocyflow.m5.disposable'],
                'true',
              );
            compose(target, ['down', '--volumes']);
            await startFresh(target);
            compose(target, ['create', 'app-m5']);
            op(target, ['bootstrap']);
          },
        );
        const mutateDump = (action) =>
          docker([
            'run',
            '--rm',
            '--network',
            'none',
            '--user',
            '1000:1000',
            '--entrypoint',
            'node',
            '--mount',
            'type=bind,source=' + root + '/backups,target=/backups',
            operator,
            '-e',
            action,
            path + '/database.dump',
          ]);
        try {
          mutateDump(
            "const fs=require('fs'),p=process.argv[1];fs.copyFileSync(p,'/backups/original-v100.dump');fs.truncateSync(p,32)",
          );
          assert.throws(() => op(target, ['verify', path]));
          assert.throws(() => op(target, ['restore', path, '--fresh']));
        } finally {
          mutateDump(
            "const fs=require('fs'),p=process.argv[1];fs.renameSync('/backups/original-v100.dump',p)",
          );
        }
        const restored = JSON.parse(
          op(target, ['restore', path, '--fresh']).split('\n').at(-1),
        ).result;
        assert.equal(restored.accepted, false);
        op(target, ['validate']);
        op(target, ['verify-restored'], true);
        for (const v of JSON.parse(
          docker([
            'volume',
            'inspect',
            target + '_postgres',
            target + '_images',
          ]),
        ))
          assert.equal(v.Labels['com.grocyflow.m5.disposable'], 'true');
        compose(target, ['down', '--volumes']);
      },
    );
  else op(source, ['post-backup'], true);
  let rehearsal;
  await check(
    'complete fresh-volume restore plus new epoch, never auto-accepted',
    async () => {
      const start = performance.now();
      restorationStart = start;
      await startFresh(target);
      compose(target, ['create', 'app-m5']);
      op(target, ['bootstrap']);
      rehearsal = JSON.parse(
        op(target, ['restore', backupPath, '--fresh']).split('\n').at(-1),
      ).result;
      rehearsal.operatorElapsedMs = performance.now() - start;
      assert.equal(rehearsal.accepted, false);
      compose(target, ['start', 'app-m5']);
      for (let i = 0; i < 100; i++) {
        try {
          const r = await fetch('http://localhost:4282/healthz');
          if (r.status === 503) {
            rehearsal.toGatedAppMs = performance.now() - restorationStart;
            return;
          }
        } catch {
          /* Wait for the isolated listener. */
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      throw Error('Restore gate not enforced');
    },
  );
  await check(
    'restore gate refuses HTTP writes and old-epoch references remain explicit',
    async () => {
      const origin = 'http://localhost:4282';
      const login = await loginPersonal(origin);
      assert.equal(login.status, 303);
      const cookie = login.headers.get('set-cookie').split(';')[0],
        seed = JSON.parse(readFixtureFile('seed.json'));
      const headers = {
        Cookie: cookie,
        ...personalHeaders.get(cookie),
        Origin: origin,
        'Content-Type': 'application/json',
      };
      assert.equal(
        (
          await fetch(origin + '/api/standalone/command', {
            method: 'POST',
            headers,
            body: JSON.stringify(seed.original),
          })
        ).status,
        503,
      );
      const ref = {
        protocol: 1,
        commandId: seed.original.commandId,
        epoch: seed.epoch,
        action: seed.original.action,
      };
      const stale = await fetch(origin + '/api/standalone/receipt', {
        method: 'POST',
        headers,
        body: JSON.stringify(ref),
      });
      assert.equal((await stale.json()).status, 'stale_epoch');
    },
  );
  await check(
    'wrong acknowledgement and nonempty restore refused',
    async () => {
      assert.throws(() =>
        op(target, ['ack', 'wrong', '--accept-restored-state']),
      );
      assert.throws(() => op(target, ['restore', backupPath, '--fresh']));
    },
  );
  await check(
    'all recovered data/epochs and no duplicate stock after replay',
    async () => {
      op(target, ['verify-restored'], true);
    },
  );
  await check('explicit owner acknowledgement enables readiness', async () => {
    op(target, ['ack', rehearsal.backupId, '--accept-restored-state']);
    let ready = false;
    for (let i = 0; i < 30; i++) {
      try {
        if (
          (
            await fetch('http://localhost:4282/healthz', {
              headers: { Connection: 'close' },
            })
          ).status === 200
        ) {
          ready = true;
          break;
        }
      } catch {
        /* Read-only readiness may race an idle TCP close. */
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(ready, true);
    rehearsal.toReadyMs = performance.now() - restorationStart;
    rehearsal.scriptedAcknowledgement = true;
  });
  await check(
    'M4 mail consent remains isolated across two stacks with identical users and recipient addresses',
    async () => {
      const sessions = [];
      for (const origin of ['http://localhost:4281', 'http://localhost:4282']) {
        if (!latestPersonalSessions.has(origin)) await loginPersonal(origin);
        const cookie = latestPersonalSessions.get(origin);
        const headers = { Cookie: cookie, ...personalHeaders.get(cookie) };
        const get = async (path) => {
          const response = await fetch(origin + '/api/standalone/' + path, {
            headers,
          });
          assert.equal(response.status, 200);
          return response.json();
        };
        const post = async (path, data) => {
          const response = await fetch(origin + '/api/standalone/' + path, {
            method: 'POST',
            headers: {
              ...headers,
              Origin: origin,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(data),
          });
          assert.equal(response.status, 200);
          return response.json();
        };
        const account = await get('account');
        await post('account', {
          action: 'update',
          version: account.version,
          displayName: account.displayName,
          email: 'shared-synthetic@example.invalid',
        });
        const profile = await get('mail-profile');
        assert.equal(profile.enabled, false);
        assert.equal(profile.confirmed, false);
        sessions.push({ origin, headers, get, post, profile });
      }
      const [first, second] = sessions;
      await first.post('mail-confirm', {
        revision: first.profile.revision,
        address: first.profile.address,
        confirm: true,
      });
      assert.equal((await first.get('mail-profile')).confirmed, true);
      assert.equal((await second.get('mail-profile')).confirmed, false);
      await second.post('mail-profile', {
        revision: second.profile.revision,
        enabled: false,
        events: { stockChanged: true },
        frequency: 'daily',
        time: '08:00',
        timezone: 'Europe/Berlin',
        weekday: 1,
      });
      assert.equal((await first.get('mail-profile')).confirmed, true);
      for (const session of sessions) {
        const smtp = await session.get('smtp');
        assert.equal(smtp.config.enabled, false);
        assert.equal(smtp.keyReady, false);
        assert.deepEqual(smtp.counts, []);
      }
      assert.equal(
        (
          await fetch(second.origin + '/api/standalone/mail-profile', {
            headers: first.headers,
          })
        ).status,
        401,
      );
    },
  );
  await check(
    'authenticated manifest and image failure injection',
    async () => {
      op(source, ['faults', backupPath], true);
    },
  );
  await check(
    'graceful shutdown drains an in-flight stock command exactly once',
    async () => {
      const requestId = randomUUID();
      const child = spawn(
        'docker',
        opArguments(target, ['hold', requestId], true),
        { stdio: ['pipe', 'pipe', 'pipe'] },
      );
      child.stdin.end(await readFile(join(root, 'secrets/operator.json')));
      const exited = new Promise((ok, fail) => {
        child.once('exit', (code) =>
          code === 0 ? ok(code) : fail(Error('Lock fixture failed')),
        );
        child.once('error', fail);
      });
      await new Promise((ok, fail) => {
        let output = '';
        child.stdout.on('data', (d) => {
          output += String(d);
          if (output.includes('locked')) ok(true);
        });
        setTimeout(() => fail(Error('Lock fixture timeout')), 10000).unref();
      });
      const origin = 'http://localhost:4282';
      const login = await loginPersonal(origin);
      const cookie = login.headers.get('set-cookie').split(';')[0];
      const seed = JSON.parse(readFixtureFile('seed.json'));
      const command = {
        protocol: 1,
        commandId: requestId,
        epoch: rehearsal.epoch,
        action: 'inventory.purchase',
        payload: {
          barcode: 'm5-synthetic',
          barcodeVersion: '1',
          locationId: seed.mini,
          due: { date: null, kind: 'unknown' },
          scan: true,
        },
      };
      const response = fetch(origin + '/api/standalone/command', {
        method: 'POST',
        headers: {
          Origin: origin,
          Cookie: cookie,
          ...personalHeaders.get(cookie),
          'Content-Type': 'application/json',
          Connection: 'close',
        },
        body: JSON.stringify(command),
      }).then(async (r) => ({ status: r.status, result: await r.json() }));
      await new Promise((r) => setTimeout(r, 300));
      compose(target, ['stop', 'app-m5']);
      await exited;
      assert.equal((await response).result.status, 'confirmed');
      op(target, ['verify-shutdown', requestId], true);
      const id = compose(target, ['ps', '-a', '-q', 'app-m5']);
      assert.notEqual(
        JSON.parse(docker(['inspect', id]))[0].State.ExitCode,
        137,
      );
    },
  );
  await mkdir('test-results', { recursive: true });
  await writeFile(
    'test-results/standalone-m5-restore.json',
    JSON.stringify(
      {
        checks,
        reverseRestoreVerified,
        notRun,
        environment:
          'Disposable PG18 Docker named volumes on local Docker host; not TIMBERHOME representative storage',
        restore: rehearsal,
        physicalDevices: 'not tested',
        rtoClaim:
          'Synthetic elapsed time only; 2h RTO remains operator acceptance target',
      },
      null,
      2,
    ),
  );
  console.log(
    `${checks} M5 deployment/backup/restore checks passed; restoration ${Math.round(rehearsal.operatorElapsedMs)} ms (synthetic only)`,
  );
} finally {
  for (const project of projects) {
    const containers = docker([
      'ps',
      '-a',
      '-q',
      '--filter',
      'label=com.docker.compose.project=' + project,
    ])
      .split('\n')
      .filter(Boolean);
    const volumes = docker([
      'volume',
      'ls',
      '-q',
      '--filter',
      'label=com.docker.compose.project=' + project,
    ])
      .split('\n')
      .filter(Boolean);
    const networks = docker([
      'network',
      'ls',
      '-q',
      '--filter',
      'label=com.docker.compose.project=' + project,
    ])
      .split('\n')
      .filter(Boolean);
    for (const id of containers)
      assert.equal(
        JSON.parse(docker(['inspect', id]))[0].Config.Labels[
          'com.grocyflow.m5.disposable'
        ],
        'true',
      );
    for (const id of volumes)
      assert.equal(
        JSON.parse(docker(['volume', 'inspect', id]))[0].Labels[
          'com.grocyflow.m5.disposable'
        ],
        'true',
      );
    for (const id of networks)
      assert.equal(
        JSON.parse(docker(['network', 'inspect', id]))[0].Labels[
          'com.grocyflow.m5.disposable'
        ],
        'true',
      );
    if (containers.length) docker(['rm', '-f', ...containers]);
    if (volumes.length) docker(['volume', 'rm', ...volumes]);
    if (networks.length) docker(['network', 'rm', ...networks]);
  }
  if (
    resolve(root).startsWith(
      resolve(tmpdir()) + (process.platform === 'win32' ? '\\' : '/'),
    ) &&
    root.includes(prefix)
  ) {
    if (process.getuid && process.getgid) {
      const uid = process.getuid(),
        gid = process.getgid();
      docker([
        'run',
        '--rm',
        '--mount',
        `type=bind,source=${root},target=/fixture`,
        '--user',
        '0:0',
        '--entrypoint',
        'sh',
        operator,
        '-c',
        `chown -R ${uid}:${gid} /fixture && chmod -R u+rwX /fixture`,
      ]);
    }
    await rm(root, { recursive: true, force: true });
  }
}
