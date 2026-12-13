import { describe, it, expect } from 'vitest';
import { guard, unused } from '../scripts/release-v041-guard.mjs';
const sha = 'a'.repeat(40),
  env = {
    GITHUB_REPOSITORY: 'TimberlAndRE-de/GrocyFlow',
    GITHUB_REF: 'refs/tags/v0.4.1',
    GITHUB_SHA: sha,
    GH_TOKEN: 'fixture-token',
  };
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
describe('official release gates', () => {
  it('requires exact main HEAD and successful final CI jobs', async () => {
    await guard(env, async (url) =>
      String(url).includes('git/ref')
        ? response({ object: { sha } })
        : String(url).includes('/jobs')
          ? response({
              jobs: ['test', 'container', 'codeql'].map((name) => ({
                name,
                conclusion: 'success',
              })),
            })
          : response({
              workflow_runs: [
                {
                  head_sha: sha,
                  head_branch: 'main',
                  run_number: 1,
                  id: 1,
                  status: 'completed',
                  conclusion: 'success',
                },
              ],
            }),
    );
  });
  it('rejects milestone/ref publication before requests', async () => {
    await expect(
      guard({ ...env, GITHUB_REF: 'refs/heads/release/v0.4.1' }, async () => {
        throw Error('must not fetch');
      }),
    ).rejects.toThrow('tag');
  });
  it('rejects a tag pointing away from main', async () => {
    await expect(
      guard(env, async () => response({ object: { sha: 'b'.repeat(40) } })),
    ).rejects.toThrow('main');
  });
  it('never overwrites the app release tag', async () => {
    for (const tag of ['0.4.1'])
      await expect(
        unused(env, async () =>
          response([{ metadata: { container: { tags: [tag] } } }]),
        ),
      ).rejects.toThrow('overwrite');
  });
  it('fails closed on unavailable package inventory', async () => {
    await expect(unused(env, async () => response({}, 403))).rejects.toThrow(
      'verify',
    );
  });
  it('leaves existing app, database and operator release tags untouched', async () => {
    await unused(env, async () =>
      response([
        {
          metadata: {
            container: { tags: ['0.4.0', '0.4.0-postgres', '0.4.0-operator'] },
          },
        },
      ]),
    );
  });
});
