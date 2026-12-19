import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
export const securityMinimum = '1:4.17.5-0+deb13u1';
/** @param {string} text */
export function serverVersion(text) {
  const m = /PostgreSQL\)? (18)\.(\d+)(?:\D|$)/.exec(text);
  if (!m || Number(m[2]) < 7)
    throw Error('PostgreSQL >=18.7 and major exactly 18 required');
  return 180000 + Number(m[2]);
}
/** @param {string} ref */
export function officialReference(ref) {
  if (!/^postgres:18-trixie(?:@sha256:[a-f0-9]{64})?$/.test(ref))
    throw Error('Official postgres:18-trixie AMD64 reference required');
  return ref;
}
/** @param {string[]} args */
export function docker(args) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  }).trim();
}
/** @param {string} image @param {string} entry @param {string[]} args @param {string} [user] */
function run(image, entry, args, user = '1000:1000') {
  return docker([
    'run',
    '--rm',
    '--network',
    'none',
    '--user',
    user,
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--entrypoint',
    entry,
    image,
    ...args,
  ]);
}
/** @param {string} image */
export async function verifyDatabase(image) {
  return verifyImages([image], undefined, true);
}
/** @param {string[]} images @param {string | undefined} [expected] @param {boolean} [databaseOnly] */
export async function verifyImages(
  images,
  expected = process.env.GF_EXPECT_BUILD_COMMIT,
  databaseOnly = false,
) {
  assert.equal(images.length, databaseOnly ? 1 : 3);
  assert.equal(new Set(images).size, images.length);
  officialReference(images.at(-1) || '');
  const version = JSON.parse(await readFile('package.json', 'utf8')).version;
  const evidence = [];
  await mkdir('test-results', { recursive: true });
  await writeFile('test-results/v060-image-evidence.json', '[]\n');
  for (const [position, image] of images.entries()) {
    /** @type {number} */
    const index = databaseOnly ? 2 : position;
    const info = JSON.parse(docker(['image', 'inspect', image]))[0];
    assert.equal(info.Os + '/' + info.Architecture, 'linux/amd64');
    /** @type {string} */
    const user = index === 2 ? '999:999' : '1000:1000';
    assert.equal(
      run(image, 'sh', ['-ec', 'printf "%s:%s" "$(id -u)" "$(id -g)"'], user),
      user,
    );
    const packages = run(image, 'dpkg-query', [
      '-W',
      '-f=${Package}\t${Version}\t${db:Status-Status}\n',
    ]);
    if (index === 2)
      await writeFile(
        'test-results/v060-database-preflight.json',
        JSON.stringify(
          {
            image,
            imageId: info.Id,
            repositoryDigests: info.RepoDigests,
            engineReportedBytes: info.Size,
            platform: info.Os + '/' + info.Architecture,
            packages,
            postgres: run(image, 'postgres', ['--version'], user),
          },
          null,
          2,
        ),
      );
    for (const pkg of index < 2 ? ['passwd', 'login.defs'] : []) {
      const line = packages.split('\n').find((l) => l.startsWith(pkg + '\t'));
      assert.ok(line, 'Missing security package');
      run(
        image,
        'dpkg',
        ['--compare-versions', line.split('\t')[1], 'ge', securityMinimum],
        user,
      );
    }
    const os = run(image, 'cat', ['/etc/os-release'], user);
    assert.match(os, /^VERSION_CODENAME=trixie$/m);
    /** @type {Record<string,string>} */
    const clients = {};
    for (const tool of ['pg_dump', 'pg_restore', 'psql']) {
      clients[tool] = run(image, tool, ['--version'], user);
      serverVersion(clients[tool]);
    }
    let node = null,
      postgres = null;
    if (index < 2) {
      assert.ok(
        !packages.split('\n').some((line) => {
          const [name, , status] = line.split('\t');
          return /^postgresql-18(?::|$)/.test(name) && status === 'installed';
        }),
        'PostgreSQL server package must not be installed',
      );
      assert.match(
        packages.split('\n').find((l) => l.startsWith('libpq5\t')) || '',
        /^libpq5\t18\./,
      );
      node = run(image, 'node', ['--version']);
      assert.match(node, /^v24\./);
      assert.equal(info.Config.User, 'node');
      if (expected) {
        assert.equal(
          info.Config.Labels?.['org.opencontainers.image.revision'],
          expected,
        );
        assert.equal(
          info.Config.Labels?.['org.opencontainers.image.version'],
          version,
        );
      }
      run(image, 'sh', [
        '-ec',
        'for b in postgres initdb pg_ctl gosu su sudo runuser setpriv newgrp sg; do if command -v "$b"; then exit 1; fi; done',
      ]);
      assert.equal(
        run(image, 'sh', [
          '-ec',
          'find /usr/bin /usr/sbin -type f -perm /6000 -print',
        ]),
        '',
      );
      assert.equal(
        run(image, 'sh', [
          '-ec',
          'find /usr/lib/postgresql/18/bin -maxdepth 1 -type f -printf "%f\\n" | sort',
        ]),
        'pg_dump\npg_restore\npsql',
      );
      // Exercise native sharp, not only Node startup/ldd.
      run(image, 'node', [
        '--input-type=module',
        '-e',
        "import sharp from 'sharp';await sharp({create:{width:1,height:1,channels:3,background:'white'}}).png().toBuffer()",
      ]);
    } else {
      postgres = run(image, 'postgres', ['--version'], user);
      serverVersion(postgres);
    }
    /** @type {{layers?: Array<{size:number}>}} */
    const manifest = image.includes('@sha256:')
      ? JSON.parse(docker(['buildx', 'imagetools', 'inspect', '--raw', image]))
      : {};
    const compressedBytes =
      manifest.layers?.reduce((n, l) => n + l.size, 0) ?? null;
    evidence.push({
      role: ['app', 'operator', 'database'][index],
      image,
      imageId: info.Id,
      repositoryDigests: info.RepoDigests,
      resolvedReference:
        index === 2
          ? info.RepoDigests?.find((/** @type {string} */ ref) =>
              ref.startsWith('postgres@sha256:'),
            )
          : null,
      platform: 'linux/amd64',
      user,
      postgres,
      node,
      clients,
      os,
      packages,
      engineReportedBytes: info.Size,
      compressedBytes,
      buildManifestDigest:
        index < 2
          ? (process.env[
              index === 0 ? 'GF_APP_BUILD_DIGEST' : 'GF_OPERATOR_BUILD_DIGEST'
            ] ?? null)
          : null,
      registryManifest: manifest,
      upstreamSource:
        index === 2
          ? 'https://github.com/docker-library/postgres/tree/master/18/trixie'
          : null,
      labels: info.Config.Labels,
    });
    await writeFile(
      'test-results/v060-image-evidence.json',
      JSON.stringify(evidence, null, 2) + '\n',
    );
  }
  return evidence;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await mkdir('test-results', { recursive: true });
  const evidence = await verifyImages(process.argv.slice(2));
  await writeFile(
    'test-results/v060-image-evidence.json',
    JSON.stringify(evidence, null, 2) + '\n',
  );
  console.log(
    'Verified three image roles; package/size/provenance evidence written.',
  );
}
