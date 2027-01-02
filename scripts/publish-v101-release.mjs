import { pathToFileURL } from 'node:url';
import { checkImages, checkRecovery } from './release-v101-check.mjs';
import { readFile } from 'node:fs/promises';
import { verifiedReferences } from './release-v101-evidence.mjs';
import { guard } from './release-v101-guard.mjs';
/** @param {NodeJS.ProcessEnv} env
 * @param {typeof fetch} request
 * @param {(path:string,encoding:'utf8')=>Promise<string>} read */
export async function publish(env, request, read) {
  const source = env.GITHUB_SHA;
  if (
    env.GITHUB_REF !== 'refs/tags/v1.0.1' ||
    !source ||
    !/^[a-f0-9]{40}$/.test(source)
  )
    throw Error('Wrong release source');
  const digests = await read(env.RUNNER_TEMP + '/digests.txt', 'utf8');
  const refs = verifiedReferences(digests);
  const references = refs.join('\n');
  const ciRun = await guard(env, request);
  const evidence = JSON.parse(
    await read('test-results/v060-image-evidence.json', 'utf8'),
  );
  checkImages(evidence, source, refs);
  const lock = JSON.parse(await read('docker/images.json', 'utf8'));
  const database = env.GF_M5_DATABASE_IMAGE;
  if (
    !/^postgres:18-trixie@sha256:[a-f0-9]{64}$/.test(database || '') ||
    evidence[2].image !== database ||
    evidence[0].image !== refs[0] ||
    evidence[1].image !== refs[1] ||
    lock.database !== 'postgres:18-trixie'
  )
    throw Error('Published image digest evidence mismatch');
  const restore = JSON.parse(
    await read('test-results/standalone-m5-restore.json', 'utf8'),
  );
  checkRecovery(restore);
  const runUrl = 'https://github.com/TimberlAndRE-de/GrocyFlow/actions/runs/';
  const docsUrl =
    'https://github.com/TimberlAndRE-de/GrocyFlow/blob/v1.0.1/docs/';
  const noteSource = await read('docs/release-v1.0.1.md', 'utf8');
  const notes = noteSource.replace(
    /\]\(([^):]+\.md)\)/g,
    (_, path) => '](' + docsUrl + path + ')',
  );

  const body =
    notes +
    `\n\nSource: \`${source}\`\n\nVerified published images:\n\n\`\`\`text\n${references}\n${database}\n\`\`\`\n\nFinal main CI: ${runUrl}${ciRun}\nRelease gates, full vulnerability findings, SBOMs and recovery artifacts: ${runUrl}${env.GITHUB_RUN_ID}\nSynthetic recovery (no NAS RTO claim): ${JSON.stringify(restore.restore)}\n\nVerified PostgreSQL / Debian package evidence:\n\n\`\`\`json\n${JSON.stringify(evidence, null, 2)}\n\`\`\`\n`;
  const response = await request(
    'https://api.github.com/repos/TimberlAndRE-de/GrocyFlow/releases',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        tag_name: 'v1.0.1',
        target_commitish: source,
        name: 'GrocyFlow v1.0.1',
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
  return (await response.json()).html_url;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  console.log(await publish(process.env, fetch, readFile));
}
