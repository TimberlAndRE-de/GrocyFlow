import { pathToFileURL } from 'node:url';

const repository = 'TimberlAndRE-de/GrocyFlow';
const tag = '0.2.0-rc.1';

/** @param {string} path @param {string} token @param {typeof fetch} request */
async function github(path, token, request) {
  return request(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
  });
}

export async function validateSource(env = process.env, request = fetch) {
  if (
    env.GITHUB_REPOSITORY !== repository ||
    ![
      'refs/heads/feat/v0.1.0',
      'refs/tags/test-image/0.2.0-rc.1',
      'refs/tags/test-image/0.2.0-rc.1-build.2',
    ].includes(env.GITHUB_REF || '') ||
    !['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME || '') ||
    !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '') ||
    !env.GH_TOKEN
  )
    throw new Error(
      'Nur der ausdrücklich geprüfte PR-7-RC-Stand darf veröffentlicht werden.',
    );
  const response = await github(
    `/repos/${repository}/pulls/7`,
    env.GH_TOKEN,
    request,
  );
  if (!response.ok) throw new Error('PR #7 konnte nicht geprüft werden.');
  const pr = await response.json();
  if (
    pr.state !== 'open' ||
    !pr.draft ||
    pr.merged ||
    pr.base?.ref !== 'develop' ||
    pr.head?.repo?.full_name !== repository ||
    pr.head?.ref !== 'feat/v0.1.0' ||
    pr.head?.sha !== env.GITHUB_SHA
  ) {
    throw new Error(
      'Quelle stimmt nicht mit dem offenen Draft-PR #7 gegen develop überein.',
    );
  }
  const runs = await github(
    `/repos/${repository}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${env.GITHUB_SHA}&per_page=100`,
    env.GH_TOKEN,
    request,
  );
  if (!runs.ok) throw new Error('CI-Status konnte nicht geprüft werden.');
  let latest;
  for (const run of (await runs.json()).workflow_runs || []) {
    if (
      run.head_sha === env.GITHUB_SHA &&
      run.event === 'pull_request' &&
      (!latest || run.run_number > latest.run_number)
    )
      latest = run;
  }
  if (
    !latest ||
    latest.status !== 'completed' ||
    latest.conclusion !== 'success'
  )
    throw new Error(
      'Die neueste PR-CI für diesen Commit muss vollständig erfolgreich sein.',
    );
  const jobs = await github(
    `/repos/${repository}/actions/runs/${latest.id}/jobs?per_page=100`,
    env.GH_TOKEN,
    request,
  );
  if (!jobs.ok) throw new Error('CI-Jobs konnten nicht geprüft werden.');
  const passed = new Set();
  for (const job of (await jobs.json()).jobs || [])
    if (job.status === 'completed' && job.conclusion === 'success')
      passed.add(job.name);
  for (const name of ['test', 'container', 'codeql'])
    if (!passed.has(name))
      throw new Error(`Erfolgreicher CI-Job fehlt: ${name}`);
  return {
    sha: env.GITHUB_SHA,
    ci:
      latest.html_url ||
      `https://github.com/${repository}/actions/runs/${latest.id}`,
  };
}

export async function assertTagUnused(env = process.env, request = fetch) {
  if (!env.GH_TOKEN) throw new Error('GitHub-Workflow-Token fehlt.');
  for (let page = 1; page <= 100; page++) {
    const response = await github(
      `/users/TimberlAndRE-de/packages/container/grocyflow/versions?per_page=100&page=${page}`,
      env.GH_TOKEN,
      request,
    );
    if (response.status === 404 && page === 1) return;
    if (!response.ok)
      throw new Error(
        'Vorhandene GHCR-Tags konnten nicht sicher geprüft werden; Veröffentlichung gestoppt.',
      );
    const versions = await response.json();
    if (!Array.isArray(versions)) throw new Error('Ungültige GHCR-Antwort.');
    for (const version of versions)
      if (version.metadata?.container?.tags?.includes(tag))
        throw new Error(
          `GHCR-Tag ${tag} existiert bereits und wird nicht überschrieben.`,
        );
    if (versions.length < 100) return;
  }
  throw new Error('GHCR-Prüfung unvollständig; Veröffentlichung gestoppt.');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv[2] === 'source')
      console.log(JSON.stringify(await validateSource()));
    else if (process.argv[2] === 'tag-unused') {
      await assertTagUnused();
      console.log('RC-Tag ist noch nicht vorhanden.');
    } else
      throw new Error(
        'Aufruf: node scripts/release-guard.mjs source|tag-unused',
      );
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'RC-Prüfung fehlgeschlagen.',
    );
    process.exitCode = 1;
  }
}
