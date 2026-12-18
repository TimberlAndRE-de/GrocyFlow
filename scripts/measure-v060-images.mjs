import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
const lock = JSON.parse(await readFile('docker/images.json', 'utf8'));
const images = [
  lock.previousApp,
  lock.previousOperator,
  lock.previousDatabase,
  ...process.argv.slice(2),
];
const docker = (args) =>
  execFileSync('docker', args, { encoding: 'utf8' }).trim();
const rows = [];
for (const image of [...new Set(images)]) {
  if (image.includes('@sha256:'))
    docker(['pull', '--platform', 'linux/amd64', image]);
  const info = JSON.parse(docker(['image', 'inspect', image]))[0];
  // Docker's containerd image-store .Size can contain only compressed blobs
  // before unpacking, or compressed+unpacked usage afterwards. Do not label it
  // as an uncompressed size. A stopped disposable container exposes SizeRootFs.
  const name = 'gf-v060-size-' + randomUUID();
  const uid =
    image === lock.previousDatabase || image.startsWith('postgres:')
      ? '999:999'
      : '1000:1000';
  const container = docker([
    'create',
    '--name',
    name,
    '--label',
    'com.grocyflow.v060.disposable=true',
    '--network',
    'none',
    '--read-only',
    '--user',
    uid,
    '--entrypoint',
    '/bin/true',
    image,
  ]);
  let uncompressedBytes;
  try {
    const measured = JSON.parse(
      docker(['container', 'inspect', '--size', container]),
    )[0];
    if (
      measured.State.Running ||
      measured.Config.Labels['com.grocyflow.v060.disposable'] !== 'true'
    )
      throw Error('Unexpected measurement container');
    uncompressedBytes = measured.SizeRootFs;
    if (!Number.isSafeInteger(uncompressedBytes) || uncompressedBytes <= 0)
      throw Error('Root filesystem size unavailable');
  } finally {
    const owned = JSON.parse(docker(['container', 'inspect', container]))[0];
    assert.equal(
      owned.State.Running,
      false,
      'Refusing running measurement-container removal',
    );
    assert.equal(
      owned.Config.Labels['com.grocyflow.v060.disposable'],
      'true',
      'Refusing unlabelled measurement-container removal',
    );
    docker(['rm', '--volumes', container]);
  }
  let manifest = image.includes('@sha256:')
    ? JSON.parse(docker(['buildx', 'imagetools', 'inspect', '--raw', image]))
    : { layers: [] };
  if (manifest.manifests) {
    const amd64 = manifest.manifests.find(
      (m) => m.platform.os === 'linux' && m.platform.architecture === 'amd64',
    );
    if (!amd64) throw Error('Missing AMD64 manifest');
    manifest = JSON.parse(
      docker([
        'buildx',
        'imagetools',
        'inspect',
        '--raw',
        image.split('@')[0] + '@' + amd64.digest,
      ]),
    );
  }
  rows.push({
    image,
    platform: info.Os + '/' + info.Architecture,
    imageId: info.Id,
    engineReportedBytes: info.Size,
    uncompressedBytes,
    uncompressedSizeSource:
      'docker container inspect --size SizeRootFs (stopped disposable container)',
    compressedLayerBytes: manifest.layers.length
      ? manifest.layers.reduce((n, l) => n + l.size, 0)
      : null,
    layerDigests: manifest.layers.map((l) => l.digest),
    localLayerIds: info.RootFS.Layers,
  });
}
await mkdir('test-results', { recursive: true });
await writeFile(
  'test-results/v060-image-sizes.json',
  JSON.stringify(
    { measuredAt: new Date().toISOString(), images: rows },
    null,
    2,
  ),
);
