import { readFile } from 'node:fs/promises';
import { verifiedReferences } from './release-v100-evidence.mjs';
import { guard } from './release-v100-guard.mjs';
const source = process.env.GITHUB_SHA;
if (
  process.env.GITHUB_REF !== 'refs/tags/v1.0.0' ||
  !/^[a-f0-9]{40}$/.test(source || '')
)
  throw Error('Wrong release source');
const digests = await readFile(
  process.env.RUNNER_TEMP + '/digests.txt',
  'utf8',
);
const refs = verifiedReferences(digests);
const references = refs.join('\n');
const ciRun = await guard();
const evidence = JSON.parse(
  await readFile('test-results/v060-image-evidence.json', 'utf8'),
);
if (
  evidence.length !== 3 ||
  evidence.some((e) => e.platform !== 'linux/amd64') ||
  evidence
    .slice(0, 2)
    .some(
      (e) =>
        e.labels?.['org.opencontainers.image.revision'] !== source ||
        e.labels?.['org.opencontainers.image.version'] !== '1.0.0',
    )
)
  throw Error('Missing published runtime evidence');
const lock = JSON.parse(await readFile('docker/images.json', 'utf8'));
const database = process.env.GF_M5_DATABASE_IMAGE;
if (
  !/^postgres:18-trixie@sha256:[a-f0-9]{64}$/.test(database || '') ||
  evidence[2].image !== database ||
  evidence[0].image !== refs[0] ||
  evidence[1].image !== refs[1] ||
  lock.database !== 'postgres:18-trixie'
)
  throw Error('Published image digest evidence mismatch');
const restore = JSON.parse(
  await readFile('test-results/standalone-m5-restore.json', 'utf8'),
);
if (!Number.isFinite(restore.restore?.operatorElapsedMs) || restore.checks < 1)
  throw Error('Missing successful published recovery evidence');
const runUrl = 'https://github.com/TimberlAndRE-de/GrocyFlow/actions/runs/';
const docsUrl =
  'https://github.com/TimberlAndRE-de/GrocyFlow/blob/v1.0.0/docs/';
const notes = (await readFile('docs/release-v1.0.0.md', 'utf8'))
  .replace(/^\uFEFF/, '')
  .replace('# GrocyFlow v1.0.0 – Entwurf der Release Notes', '# GrocyFlow v1.0.0')
  .replace('**Unveröffentlicht.** ', '')
  .replace(
    ' Keine Image-Referenz in diesem Entwurf ist zur Installation freigegeben.',
    '',
  )
  .split('## Vor Veröffentlichung zu ergänzen')[0]
  .replace(/\]\(([^):]+\.md)\)/g, (_, path) => '](' + docsUrl + path + ')');

const body =
  notes +
  `\n\nSource: \`${source}\`\n\nVerified published images:\n\n\`\`\`text\n${references}\n${database}\n\`\`\`\n\nFinal main CI: ${runUrl}${ciRun}\nRelease gates, full vulnerability findings, SBOMs and recovery artifacts: ${runUrl}${process.env.GITHUB_RUN_ID}\nSynthetic recovery (no NAS RTO claim): ${JSON.stringify(restore.restore)}\n\nVerified PostgreSQL / Debian package evidence:\n\n\`\`\`json\n${JSON.stringify(evidence, null, 2)}\n\`\`\`\n`;
const response = await fetch(
  'https://api.github.com/repos/TimberlAndRE-de/GrocyFlow/releases',
  {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      tag_name: 'v1.0.0',
      target_commitish: source,
      name: 'GrocyFlow v1.0.0',
      body,
      draft: false,
      prerelease: false,
      make_latest: 'true',
    }),
    signal: AbortSignal.timeout(30000),
  },
);
if (!response.ok)
  throw Error(`Official release creation failed: HTTP ${response.status}`);
console.log((await response.json()).html_url);
