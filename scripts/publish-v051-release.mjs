import { readFile } from 'node:fs/promises';
import { verifiedReferences } from './release-v051-evidence.mjs';
const source = process.env.GITHUB_SHA;
if (
  process.env.GITHUB_REF !== 'refs/tags/v0.5.1' ||
  !/^[a-f0-9]{40}$/.test(source || '')
)
  throw Error('Wrong release source');
const digests = await readFile(
  process.env.RUNNER_TEMP + '/digests.txt',
  'utf8',
);
const references = verifiedReferences(digests).join('\n');
const evidence = JSON.parse(
  await readFile('test-results/v051-image-evidence.json', 'utf8'),
);
if (
  evidence.length !== 3 ||
  evidence.some(
    (e) =>
      e.sourceCommit !== source ||
      e.version !== '0.5.1' ||
      e.platform !== 'linux/amd64',
  )
)
  throw Error('Missing published runtime evidence');
const body =
  (await readFile('docs/release-v0.5.1.md', 'utf8')) +
  `\n\nSource: \`${source}\`\n\nVerified published images:\n\n\`\`\`text\n${references}\n\`\`\`\n\nVerified PostgreSQL / Debian package evidence:\n\n\`\`\`json\n${JSON.stringify(evidence, null, 2)}\n\`\`\`\n`;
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
      tag_name: 'v0.5.1',
      target_commitish: source,
      name: 'GrocyFlow v0.5.1',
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
