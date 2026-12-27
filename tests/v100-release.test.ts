import { describe, it, expect } from 'vitest';
import { verifiedReferences } from '../scripts/release-v100-evidence.mjs';
import { guard } from '../scripts/release-v100-guard.mjs';
describe('v1.0.0 publication boundaries', () => {
  it('publishes exactly two owned artifacts and rejects a private database release tag', () => {
    const row = (tag: string) =>
      `ghcr.io/timberlandre-de/grocyflow:${tag} ghcr.io/timberlandre-de/grocyflow@sha256:${'b'.repeat(64)}`;
    expect(
      verifiedReferences([row('1.0.0-operator'), row('1.0.0')].join('\n')),
    ).toHaveLength(2);
    for (const rows of [
      [row('1.0.0')],
      [row('1.0.0'), row('1.0.0')],
      [row('1.0.0'), row('1.0.0-operator'), row('1.0.0-postgres')],
    ])
      expect(() => verifiedReferences(rows.join('\n'))).toThrow();
  });
  it('requires final main CI including dependency validation and refuses a newer failed run', async () => {
    const sha = 'a'.repeat(40),
      env = {
        GITHUB_REPOSITORY: 'TimberlAndRE-de/GrocyFlow',
        GITHUB_REF: 'refs/tags/v1.0.0',
        GITHUB_SHA: sha,
        GH_TOKEN: 'fixture',
      };
    let names = ['test', 'container', 'codeql', 'dependency-maintenance'];
    let conclusion = 'success';
    const request = async (input: unknown) =>
      new Response(
        JSON.stringify(
          String(input).includes('git/ref/')
            ? { object: { sha } }
            : String(input).includes('/jobs?')
              ? { jobs: names.map((name) => ({ name, conclusion: 'success' })) }
              : {
                  workflow_runs: [
                    {
                      head_sha: sha,
                      head_branch: 'main',
                      run_number: 2,
                      id: 2,
                      status: 'completed',
                      conclusion,
                    },
                    {
                      head_sha: sha,
                      head_branch: 'main',
                      run_number: 1,
                      id: 1,
                      status: 'completed',
                      conclusion: 'success',
                    },
                  ],
                },
        ),
      );
    await expect(guard(env, request)).resolves.toBe(2);
    names = ['test', 'container', 'codeql'];
    await expect(guard(env, request)).rejects.toThrow();
    names.push('dependency-maintenance');
    conclusion = 'failure';
    await expect(guard(env, request)).rejects.toThrow();
  });
});
