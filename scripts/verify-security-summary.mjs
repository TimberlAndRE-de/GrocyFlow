import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { summary } from './security-policy.mjs';

const root = 'test-results/security/';
const json = async (name) =>
  JSON.parse(await readFile(root + name + '.json', 'utf8'));
const markdown = await readFile(process.env.GITHUB_STEP_SUMMARY, 'utf8');
const { images, mode } = await json('inventory');
assert.equal(mode, 'candidates');
assert.match(markdown, /^### Trivy candidates/);
await writeFile(root + 'step-summary.md', markdown);
const rows = markdown.split('\n');
for (const [i, image] of images.entries()) {
  for (const kind of ['all', 'sbom', 'gate']) {
    const name = i + '-' + kind;
    const result = await json(name + '-status');
    assert.equal(result.image, image);
    const expected = summary(image, mode, kind, result).trimEnd();
    assert.equal(
      rows.filter((row) => row.trimEnd() === expected).length,
      1,
      'Missing or duplicate summary row: ' + name,
    );
    if (result.outcome === 'error') continue;
    const report = await json(name);
    if (kind === 'sbom') {
      assert.equal(report.bomFormat, 'CycloneDX');
      const packages = report.components.filter((c) =>
        [
          'node-pg-migrate',
          'glob',
          'minimatch',
          'nonrecursive-glob-match',
        ].includes(c.name),
      );
      console.log(
        image,
        'CycloneDX components',
        report.components.length,
        packages.map((c) => c.name + '@' + c.version).join(','),
      );
    } else {
      const vulns = report.Results.flatMap((r) => r.Vulnerabilities ?? []);
      const secrets = report.Results.flatMap((r) => r.Secrets ?? []);
      assert.equal(result.secrets, secrets.length);
      assert.equal(
        result.counts.reduce((a, b) => a + b, 0),
        vulns.length + secrets.length,
      );
      if (kind === 'all')
        console.log(
          image,
          'HIGH/CRITICAL IDs',
          [
            ...new Set(
              vulns
                .filter((v) => ['HIGH', 'CRITICAL'].includes(v.Severity))
                .map((v) => v.VulnerabilityID)
                .filter((id) => /^CVE-\d+-\d+$/.test(id)),
            ),
          ]
            .sort()
            .join(','),
        );
    }
  }
}
console.log('Verified summary rows:', images.length * 3);
console.log(
  (await readFile(root + 'scanner-version.txt', 'utf8'))
    .split('\n')
    .filter((line) => /^\s*(Version|UpdatedAt|DownloadedAt):/.test(line))
    .join('\n'),
);
