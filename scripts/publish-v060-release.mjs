import { readFile } from 'node:fs/promises';
import { verifiedReferences } from './release-v060-evidence.mjs';
const source = process.env.GITHUB_SHA;
if (
  process.env.GITHUB_REF !== 'refs/tags/v0.6.0' ||
  !/^[a-f0-9]{40}$/.test(source || '')
)
  throw Error('Wrong release source');
const digests = await readFile(
  process.env.RUNNER_TEMP + '/digests.txt',
  'utf8',
);
const references = verifiedReferences(digests).join('\n');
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
        e.labels?.['org.opencontainers.image.version'] !== '0.6.0',
    )
)
  throw Error('Missing published runtime evidence');
const lock = JSON.parse(await readFile('docker/images.json', 'utf8'));
if (evidence[2].image !== lock.database)
  throw Error('External DB evidence mismatch');

const body =
  (await readFile('docs/release-v0.6.0.md', 'utf8')) +
  `\n\nSource: \`${source}\`\n\nVerified published images:\n\n\`\`\`text\n${references}\n${lock.database}\n\`\`\`\n\nVerified PostgreSQL / Debian package evidence:\n\n\`\`\`json\n${JSON.stringify(evidence, null, 2)}\n\`\`\`\n`;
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
      tag_name: 'v0.6.0',
      target_commitish: source,
      name: 'GrocyFlow v0.6.0',
      body,
      draft: false,
      prerelease: false,
      make_latest: 'false',
    }),
    signal: AbortSignal.timeout(30000),
  },
);
if (!response.ok)
  throw Error(`Official release creation failed: HTTP ${response.status}`);
console.log((await response.json()).html_url);
