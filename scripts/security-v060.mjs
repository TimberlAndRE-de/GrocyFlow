import { spawnSync } from 'node:child_process';
import { appendFile, rm, mkdir, readFile, writeFile } from 'node:fs/promises';
import { officialReference, verifyDatabase } from './verify-v060-images.mjs';
import {
  scanArgs,
  evaluate,
  blocks,
  summary,
  informational,
} from './security-policy.mjs';
const mode = process.argv[2];
let images;
if (mode === 'tag') {
  try {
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
  } catch {
    const message = 'Official PostgreSQL tag resolution failed (informational)';
    await mkdir('test-results/security', { recursive: true });
    await writeFile('test-results/security/tag-resolution-failed.txt', message);
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(process.env.GITHUB_STEP_SUMMARY, message + '\n');
    console.warn(message);
    process.exit(0);
  }
} else if (mode === 'approved') {
  // This inventory stays on the last actually released and verified artifacts.
  images = JSON.parse(
    await readFile('docker/approved-images.json', 'utf8'),
  ).images;
} else if (mode === 'candidates') images = process.argv.slice(3);
else throw Error('Explicit approved/tag/candidates mode required');
if (
  !images.length ||
  images.some((r) => !r || !/^[a-zA-Z0-9][a-zA-Z0-9.:_/@-]*$/.test(r))
)
  throw Error('Image inventory missing');
await mkdir('test-results/security', { recursive: true });
await writeFile(
  'test-results/security/inventory.json',
  JSON.stringify({ mode, images, at: new Date().toISOString() }, null, 2),
);
let failed = false;
// Owner policy 2026-12-19: official upstream DB scans are monitoring, while
// every owned App/operator scan keeps the existing blocking policy.
if (mode === 'tag') {
  try {
    await writeFile(
      'test-results/security/database-evidence.json',
      JSON.stringify(await verifyDatabase(images[0]), null, 2),
    );
  } catch {
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(
        process.env.GITHUB_STEP_SUMMARY,
        'PostgreSQL metadata verification failed (informational)\n',
      );
    console.warn(
      'Official database metadata check failed; monitoring evidence retained',
    );
    await writeFile(
      'test-results/security/database-verification-failed.txt',
      'Official database metadata check failed; informational monitoring, inspect logs.',
    );
  }
}
const summaryFile = process.env.GITHUB_STEP_SUMMARY;
async function note(line) {
  if (summaryFile) await appendFile(summaryFile, line);
  console.log(line.trim());
}
await note(
  '### Trivy ' +
    mode +
    '\n\n|Image|Mode|Scan|Policy|Filter|UNKNOWN/LOW/MEDIUM/HIGH/CRITICAL|Secrets|Result|\n|---|---|---|---|---|---|---|---|\n',
);
async function version() {
  const r = spawnSync('trivy', ['--version'], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout.trim()) {
    for (const image of images) {
      const result = { reason: 'version unavailable', outcome: 'error' };
      await note(summary(image, mode, 'version', result));
      if (blocks(image, 'version', result)) failed = true;
    }
    return;
  }
  await writeFile('test-results/security/scanner-version.txt', r.stdout);
}
await version();
for (const [i, image] of images.entries()) {
  for (const kind of ['all', 'sbom', 'gate']) {
    const base = 'test-results/security/' + i + '-' + kind;
    await rm(base + '.json', { force: true });
    // Docker Desktop stores digest pulls without the optional tag.
    const ref = image.replace(/:[^/:@]+@sha256:/, '@sha256:');
    const r = spawnSync('trivy', scanArgs(ref, kind), {
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
    });
    const { report, ...result } = evaluate(kind, r);
    if (report) await writeFile(base + '.json', JSON.stringify(report));
    await writeFile(
      base + '-status.json',
      JSON.stringify({
        image,
        status: r.status,
        error: result.outcome === 'error' ? result.reason : null,
        policy: informational(image)
          ? 'informational-upstream'
          : 'blocking-owned',
        ...result,
      }),
    );
    await note(summary(image, mode, kind, result));
    if (blocks(image, kind, result)) failed = true;
  }
}
await version();
if (failed) process.exitCode = 1;
