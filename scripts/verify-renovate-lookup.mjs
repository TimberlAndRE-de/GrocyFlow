import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const events = (await readFile('test-results/renovate-dry-run.log', 'utf8'))
  .split('\n')
  .filter((line) => line.startsWith('{'))
  .map((line) => JSON.parse(line));
assert.ok(events.length, 'Structured Renovate lookup evidence required');
assert.equal(
  events.filter((event) => event.level >= 40).length,
  0,
  'Renovate warnings/errors must be investigated',
);
const final = events.findLast(
  (event) => event.msg === 'packageFiles with updates',
);
assert.ok(final?.config, 'Completed package lookup evidence required');
const dependencies = Object.values(final.config).flatMap((files) =>
  files.flatMap((file) => file.deps ?? []),
);
for (const dependency of dependencies) {
  assert.equal(
    dependency.warnings?.length ?? 0,
    0,
    `${dependency.depName} lookup warnings`,
  );
  if (dependency.skipReason) {
    assert.ok(
      (dependency.datasource === 'deb' &&
        ['unspecified-version', 'contains-variable'].includes(
          dependency.skipReason,
        )) ||
        (dependency.depType === 'github-runner' &&
          dependency.currentValue === 'latest' &&
          dependency.skipReason === 'invalid-version'),
      `${dependency.depName} unexpectedly skipped: ${dependency.skipReason}`,
    );
  }
}
for (const name of [
  'libc6',
  'libzstd1',
  'postgresql-client-18',
  'libpq5',
  'postgresql-client-common',
  'postgres',
  'node',
  'debian',
]) {
  assert.ok(
    dependencies.some(
      (dependency) => dependency.depName === name && !dependency.skipReason,
    ),
    `${name} must be covered by successful lookups`,
  );
}
console.log(
  `Renovate lookup evidence verified: ${dependencies.length} dependencies`,
);
