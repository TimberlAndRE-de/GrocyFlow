import { readFile } from 'node:fs/promises';
const source = process.env.GITHUB_SHA;
if (
  process.env.GITHUB_REF !== 'refs/tags/v0.4.0' ||
  !/^[a-f0-9]{40}$/.test(source || '')
)
  throw Error('Wrong release source');
const digests = await readFile(
  process.env.RUNNER_TEMP + '/digests.txt',
  'utf8',
);
if (
  digests.trim().split('\n').length !== 3 ||
  digests
    .trim()
    .split('\n')
    .some(
      (line) =>
        !/^ghcr\.io\/timberlandre-de\/grocyflow:0\.4\.0(?:-postgres|-operator)? ghcr\.io\/timberlandre-de\/grocyflow@sha256:[a-f0-9]{64}$/.test(
          line,
        ),
    )
)
  throw Error('Incomplete image verification');
const body =
  (await readFile('docs/release-v0.4.0.md', 'utf8')) +
  `\n\nSource: \`${source}\`\n\nVerified published images:\n\n\`\`\`text\n${digests}\`\`\`\n`;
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
      tag_name: 'v0.4.0',
      target_commitish: source,
      name: 'GrocyFlow v0.4.0 Standalone',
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
