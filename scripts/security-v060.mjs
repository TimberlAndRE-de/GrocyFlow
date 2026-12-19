import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { officialReference, verifyDatabase } from './verify-v060-images.mjs';
const mode = process.argv[2];
let images;
if (mode === 'tag') {
  const pulled = spawnSync(
    'docker',
    ['pull', '--platform', 'linux/amd64', 'postgres:18-trixie'],
    { encoding: 'utf8' },
  );
  if (pulled.status !== 0) throw Error('Official tag pull failed');
  const inspected = spawnSync(
    'docker',
    ['image', 'inspect', 'postgres:18-trixie'],
    { encoding: 'utf8' },
  );
  if (inspected.status !== 0) throw Error('Tag inspection failed');
  const ref = JSON.parse(inspected.stdout)[0].RepoDigests.find((r) =>
    r.startsWith('postgres@sha256:'),
  );
  if (!ref) throw Error('No official immutable digest');
  images = [officialReference('postgres:18-trixie@' + ref.split('@')[1])];
} else if (mode === 'approved') {
  // This inventory stays on the last actually released and verified artifacts.
  images = JSON.parse(
    await readFile('docker/approved-images.json', 'utf8'),
  ).images;
} else if (mode === 'candidates') images = process.argv.slice(3);
else throw Error('Explicit approved/tag/candidates mode required');
if (!images.length || images.some((r) => !r || /\s/.test(r)))
  throw Error('Image inventory missing');
await mkdir('test-results/security', { recursive: true });
await writeFile(
  'test-results/security/inventory.json',
  JSON.stringify({ mode, images, at: new Date().toISOString() }, null, 2),
);
let failed = false;
// Owner policy 2026-12-19: official upstream DB scans are monitoring, while
// every owned App/operator scan keeps the existing blocking policy.
const informational = (image) =>
  /^postgres(?::18-trixie)?@sha256:[a-f0-9]{64}$/.test(image) ||
  image === 'postgres:18-trixie';
if (mode === 'tag') {
  try {
    await writeFile(
      'test-results/security/database-evidence.json',
      JSON.stringify(await verifyDatabase(images[0]), null, 2),
    );
  } catch {
    console.warn(
      'Official database metadata check failed; monitoring evidence retained',
    );
    await writeFile(
      'test-results/security/database-verification-failed.txt',
      'Official database metadata check failed; informational monitoring, inspect logs.',
    );
  }
}
const scanner = spawnSync('trivy', ['--version'], { encoding: 'utf8' });
await writeFile(
  'test-results/security/scanner-version.txt',
  scanner.stdout || scanner.stderr || 'Scanner unavailable',
);
if (scanner.status !== 0 && images.some((image) => !informational(image)))
  failed = true;
for (const [i, image] of images.entries()) {
  for (const [suffix, opts] of [
    [
      'all',
      ['--format', 'json', '--output', `test-results/security/${i}-all.json`],
    ],
    [
      'sbom',
      [
        '--format',
        'cyclonedx',
        '--scanners',
        'vuln',
        '--output',
        `test-results/security/${i}-sbom.json`,
      ],
    ],
    [
      'gate',
      ['--severity', 'HIGH,CRITICAL', '--ignore-unfixed', '--exit-code', '1'],
    ],
  ]) {
    const r = spawnSync(
      'trivy',
      [
        'image',
        '--severity',
        'UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL',
        '--ignore-unfixed=false',
        '--exit-code',
        '0',
        ...opts,
        image,
      ],
      {
        stdio: 'inherit',
      },
    );
    if (r.status !== 0) {
      if (informational(image))
        console.warn(
          `Official database ${suffix} status ${r.status}: informational monitoring`,
        );
      else failed = true;
    }
    await writeFile(
      `test-results/security/${i}-${suffix}-status.json`,
      JSON.stringify({
        image,
        status: r.status,
        error: r.error?.message ?? null,
        policy: informational(image)
          ? 'informational-upstream'
          : 'blocking-owned',
      }),
    );
  }
}
// First scan can download/update the vulnerability DB. Capture its final
// UpdatedAt/NextUpdate/DownloadedAt, rather than only the binary version.
const finalScanner = spawnSync('trivy', ['--version'], { encoding: 'utf8' });
await writeFile(
  'test-results/security/scanner-version.txt',
  finalScanner.stdout || finalScanner.stderr || 'Scanner unavailable',
);
if (finalScanner.status !== 0 && images.some((image) => !informational(image)))
  failed = true;
if (failed)
  throw Error('Security scan/infrastructure failure; no deployment permitted');
