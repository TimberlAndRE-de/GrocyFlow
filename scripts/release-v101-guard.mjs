import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const repo = 'TimberlAndRE-de/GrocyFlow';
export const tags = ['1.0.1', '1.0.1-operator'];
export async function guard(env = process.env, request = fetch) {
  if (
    env.GITHUB_REPOSITORY !== repo ||
    env.GITHUB_EVENT_NAME !== 'push' ||
    env.GF_APPROVED_MAIN_SHA !== env.GITHUB_SHA ||
    JSON.parse(await readFile('package.json', 'utf8')).version !== '1.0.1' ||
    env.GITHUB_REF !== 'refs/tags/v1.0.1' ||
    !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '') ||
    !env.GH_TOKEN
  )
    throw Error('Exact authorized v1.0.1 tag required');
  /** @param {string} path */
  const api = async (path) => {
    const r = await request(`https://api.github.com/repos/${repo}/${path}`, {
      headers: {
        Authorization: `Bearer ${env.GH_TOKEN}`,
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw Error('Release guard GitHub read failed');
    return r.json();
  };
  const environment = await api('environments/release-v1.0.1');
  if (
    environment.can_admins_bypass !== false ||
    !environment.deployment_branch_policy?.custom_branch_policies ||
    !environment.protection_rules?.some(
      (/** @type {{type:string,reviewers?:unknown[]}} */ rule) =>
        rule.type === 'required_reviewers' && rule.reviewers?.length,
    )
  )
    throw Error(
      'Protected release environment with required reviewers missing',
    );
  const policies = await api(
    'environments/release-v1.0.1/deployment-branch-policies',
  );
  const policy = policies.branch_policies?.[0];
  if (
    policies.total_count !== 1 ||
    policy?.type !== 'tag' ||
    policy.name !== 'v1.0.1'
  )
    throw Error('Only the v1.0.1 deployment tag is allowed');
  const tag = await api('commits/refs/tags/v1.0.1');
  if (tag.sha !== env.GITHUB_SHA) throw Error('Release tag has moved');
  const existing = await request(
    `https://api.github.com/repos/${repo}/releases/tags/v1.0.1`,
    {
      headers: {
        Authorization: `Bearer ${env.GH_TOKEN}`,
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(30000),
    },
  );
  if (existing.status !== 404)
    throw Error('Cannot confirm unused GitHub release');
  const main = await api('git/ref/heads/main');
  if (main.object.sha !== env.GITHUB_SHA)
    throw Error('Release source must be exact main HEAD');
  const runs = await api(
    `actions/workflows/ci.yml/runs?event=push&head_sha=${env.GITHUB_SHA}&per_page=100`,
  );
  /** @type {Array<{event:string,head_sha:string,head_branch:string,run_number:number,id:number,status:string,conclusion:string}>} */
  const entries = runs.workflow_runs;
  const run = entries
    .filter(
      (r) =>
        r.head_sha === env.GITHUB_SHA &&
        r.head_branch === 'main' &&
        r.event === 'push',
    )
    .sort((a, b) => b.run_number - a.run_number)[0];
  if (!run || run.status !== 'completed' || run.conclusion !== 'success')
    throw Error('Successful final main CI required');
  const jobs = await api(`actions/runs/${run.id}/jobs?per_page=100`);
  if (
    jobs.total_count !== jobs.jobs.length ||
    jobs.jobs.some(
      (/** @type {{status:string,conclusion:string}} */ j) =>
        j.status !== 'completed' || j.conclusion !== 'success',
    )
  )
    throw Error('Incomplete or unsuccessful main CI');
  for (const name of ['test', 'container', 'codeql', 'dependency-maintenance'])
    if (
      !jobs.jobs.some(
        (/** @type {{name:string,conclusion:string}} */ j) =>
          j.name === name && j.conclusion === 'success',
      )
    )
      throw Error('Missing required successful CI job');
  return run.id;
}
export async function unused(env = process.env, request = fetch) {
  for (let page = 1; page <= 100; page++) {
    const r = await request(
      `https://api.github.com/users/TimberlAndRE-de/packages/container/grocyflow/versions?per_page=100&page=${page}`,
      {
        headers: {
          Authorization: `Bearer ${env.GH_TOKEN}`,
          Accept: 'application/vnd.github+json',
        },
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!r.ok) throw Error('Cannot verify immutable release tags');
    const versions = await r.json();
    if (
      !Array.isArray(versions) ||
      versions.some((v) => !Array.isArray(v?.metadata?.container?.tags))
    )
      throw Error('Invalid registry inventory');
    if (
      versions.some((v) =>
        v.metadata?.container?.tags?.some((/** @type {string} */ t) =>
          tags.includes(t),
        ),
      )
    )
      throw Error('Release image tag already exists; refusing overwrite');
    if (versions.length < 100) return;
  }
  throw Error('Incomplete registry inventory');
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (JSON.parse(await readFile('package.json', 'utf8')).version !== '1.0.1')
    throw Error('Wrong application version');
  if (process.argv[2] === 'source') await guard();
  else if (process.argv[2] === 'unused') await unused();
  else throw Error('Explicit source/unused action required');
}
