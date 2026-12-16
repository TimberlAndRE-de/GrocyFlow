import { describe, it, expect } from 'vitest';
import { guard, unused } from '../scripts/release-v051-guard.mjs';
import { verifiedReferences } from '../scripts/release-v051-evidence.mjs';
import { readFileSync } from 'node:fs';
import { parsePackages } from '../scripts/verify-v051-images.mjs';
const sha = 'a'.repeat(40),
  env = {
    GITHUB_REPOSITORY: 'TimberlAndRE-de/GrocyFlow',
    GITHUB_REF: 'refs/tags/v0.5.1',
    GITHUB_SHA: sha,
    GH_TOKEN: 'fixture-token',
  };
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
describe('official release gates', () => {
  it('requires both real security package records without duplicates or unknown keys', () => {
    expect(
      parsePackages(
        'passwd\t1:4.17.5-0+deb13u1\nlogin.defs\t1:4.17.5-0+deb13u1\n',
      ),
    ).toEqual({
      passwd: '1:4.17.5-0+deb13u1',
      'login.defs': '1:4.17.5-0+deb13u1',
    });
    for (const bad of [
      '',
      'passwd\t1\npasswd\t2',
      'passwd\t1',
      'passwd\t1\nother\t2',
      'passwd\t1\textra\nlogin.defs\t2',
    ])
      expect(() => parsePackages(bad)).toThrow('evidence');
  });
  it('orders digest evidence by image role independent of record order and refuses missing database evidence', () => {
    const row = (tag: string) =>
      `ghcr.io/timberlandre-de/grocyflow:${tag} ghcr.io/timberlandre-de/grocyflow@sha256:${'b'.repeat(64)}`;
    expect(
      verifiedReferences(
        ['0.5.1-postgres', '0.5.1', '0.5.1-operator'].map(row).join('\n'),
      )[2],
    ).toContain(':0.5.1-postgres@');
    expect(() =>
      verifiedReferences(['0.5.1', '0.5.1-operator'].map(row).join('\n')),
    ).toThrow('verification');
  });
  it('checks installed package versions in finished images independently of build cache and retains fail-closed CVE policy', () => {
    const file = readFileSync('Dockerfile', 'utf8');
    const verifier = readFileSync('scripts/verify-v051-images.mjs', 'utf8');
    expect(file).toContain("ge '1:4.17.5-0+deb13u1'");
    expect(verifier).toContain("'--compare-versions'");
    const workflow = readFileSync(
      '.github/workflows/release-v0.5.1.yml',
      'utf8',
    );
    expect(workflow).toContain('--target database');
    expect(workflow).toContain('Resolve verified digest references');
    expect(workflow).toContain('"$GF_M5_DATABASE_IMAGE"');
    expect(workflow.match(/exit-code: '1'/g)).toHaveLength(3);
    expect(workflow).not.toContain('trivyignore');
  });
  it('accepts only all three distinct app/operator/PostgreSQL digest records', () => {
    const row = (tag: string) =>
      `ghcr.io/timberlandre-de/grocyflow:${tag} ghcr.io/timberlandre-de/grocyflow@sha256:${'a'.repeat(64)}`;
    expect(
      verifiedReferences(
        row('0.5.1') +
          '\n' +
          row('0.5.1-operator') +
          '\n' +
          row('0.5.1-postgres'),
      ),
    ).toHaveLength(3);
    for (const bad of [
      row('0.5.1'),
      row('0.5.1') + '\n' + row('0.5.1'),
      row('0.5.1') + '\n' + row('0.4.0-postgres'),
      row('0.5.1') + '\n' + row('latest'),
      'invalid',
    ])
      expect(() => verifiedReferences(bad)).toThrow('verification');
  });
  it('builds exact source, tests/scans candidates and publishes only three tags without rebuilding', () => {
    const workflow = readFileSync(
      '.github/workflows/release-v0.5.1.yml',
      'utf8',
    );
    expect(workflow).toContain('--build-arg GF_BUILD_COMMIT="$GITHUB_SHA"');
    expect(workflow).toContain(
      'for tag in 0.5.1 0.5.1-operator 0.5.1-postgres; do',
    );
    expect(workflow).toContain('GF_M5_LEGACY_OPERATOR_IMAGE:');
    expect(workflow).toContain('GF_EXPECT_BUILD_COMMIT:');
    const publishing = workflow.slice(workflow.indexOf('\n  publish:'));
    expect(publishing).not.toContain('docker build');
    expect(publishing).not.toMatch(/docker (?:push|tag).*latest/);
    expect(workflow).toContain(
      '0.4.0-postgres@sha256:5da6bd3805d2ab9be6a08519df19b1dd862c0a8c2a1d6823a8db35e3055553b6',
    );
  });
  it('refuses pending latest main CI even if a previous run succeeded', async () => {
    await expect(
      guard(env, async (url) =>
        String(url).includes('git/ref')
          ? response({ object: { sha } })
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
                {
                  head_sha: sha,
                  head_branch: 'main',
                  run_number: 2,
                  id: 2,
                  status: 'in_progress',
                  conclusion: null,
                },
              ],
            }),
      ),
    ).rejects.toThrow('final main CI');
  });
  it('checks later registry pages for an existing operator tag', async () => {
    let pages = 0;
    await expect(
      unused(env, async () => {
        pages++;
        return response(
          pages === 1
            ? Array.from({ length: 100 }, () => ({
                metadata: { container: { tags: ['old'] } },
              }))
            : [{ metadata: { container: { tags: ['0.5.1-operator'] } } }],
        );
      }),
    ).rejects.toThrow('overwrite');
    expect(pages).toBe(2);
  });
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
      guard({ ...env, GITHUB_REF: 'refs/heads/release/v0.5.1' }, async () => {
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
    for (const tag of ['0.5.1', '0.5.1-operator', '0.5.1-postgres'])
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
