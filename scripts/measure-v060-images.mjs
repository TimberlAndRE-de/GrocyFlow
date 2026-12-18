import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
    uncompressedBytes: info.Size,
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
