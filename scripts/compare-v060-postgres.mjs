import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const images = JSON.parse(await readFile('docker/images.json', 'utf8'));
const reports = [
  'standalone-m2-performance.json',
  'standalone-m3-performance.json',
  'standalone-m4-http-performance.json',
];
const results = [];
// Run the entire existing suite twice. No reduced benchmark-only test path,
// changed thresholds, shared database volume, or production inputs.
for (const [role, image] of [
  ['previous', images.previousDatabase],
  ['candidate', images.database],
]) {
  const pull = spawnSync(
    'docker',
    ['pull', '--platform', 'linux/amd64', image],
    {
      stdio: 'inherit',
    },
  );
  assert.equal(pull.status, 0, `${role} PostgreSQL pull`);
  console.log(`Complete PostgreSQL regression/performance: ${role} ${image}`);
  const run = spawnSync(process.execPath, ['scripts/test-postgres.mjs'], {
    stdio: 'inherit',
    env: { ...process.env, GF_TEST_DATABASE_IMAGE: image },
  });
  assert.equal(run.status, 0, `${role} complete PostgreSQL regression`);
  const measurements = {};
  for (const file of reports) {
    measurements[file] = JSON.parse(
      await readFile(`test-results/${file}`, 'utf8'),
    );
  }
  results.push({ role, image, measurements });
  await mkdir('test-results', { recursive: true });
  await writeFile(
    'test-results/v060-postgres-comparison.json',
    JSON.stringify(
      {
        measuredAt: new Date().toISOString(),
        environment:
          'Sequential runs on one Linux CI runner, fresh disposable PG18 volume per image; identical application source, Node runtime, test workloads and thresholds. Synthetic fixtures, not a NAS or production load test.',
        order:
          'previous then candidate; single paired observation, no statistical speedup claim',
        results,
      },
      null,
      2,
    ) + '\n',
  );
}
