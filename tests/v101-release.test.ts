import { describe, it, expect } from 'vitest';
import { publish } from '../scripts/publish-v101-release.mjs';
import { readFileSync } from 'node:fs';
import { guard, unused } from '../scripts/release-v101-guard.mjs';
import { verifiedReferences } from '../scripts/release-v101-evidence.mjs';
import { checkImages, checkRecovery } from '../scripts/release-v101-check.mjs';

const sha = 'a'.repeat(40);
const env = {
  GITHUB_SHA: sha,
  GITHUB_REF_PROTECTED: 'true',
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REPOSITORY: 'TimberlAndRE-de/GrocyFlow',
  GITHUB_REF: 'refs/tags/v1.0.1',
  GH_TOKEN: 'fixture',
};
const success = { status: 'completed', conclusion: 'success' };
function fixture() {
  const main = { object: { sha } },
    tag = { sha };
  const jobs = {
    total_count: 4,
    jobs: ['test', 'container', 'codeql', 'dependency-maintenance'].map(
      (name) => ({ name, ...success }),
    ),
  };
  const runs = {
    workflow_runs: [1, 2].map((id) => ({
      id,
      run_number: id,
      head_sha: sha,
      head_branch: 'main',
      event: 'push',
      ...success,
    })),
  };
  const request = async (input: unknown) => {
    const path = new URL(String(input)).pathname.split('/GrocyFlow/')[1];
    const data: Record<string, unknown> = {
      'commits/refs/tags/v1.0.1': tag,
      'git/ref/heads/main': main,
      'actions/workflows/ci.yml/runs': runs,
      'actions/runs/2/jobs': jobs,
    };
    if (!data[path]) return new Response(null, { status: 404 });
    return Response.json(data[path]);
  };
  return { main, tag, jobs, runs, request };
}
describe('v1.0.1 source and publication boundaries', () => {
  it('requires a protected tag at main HEAD and all checks from the newest main push', async () => {
    const f = fixture();
    await expect(guard(env, f.request)).resolves.toBe(2);
    for (const status of [200, 403, 500]) {
      await expect(
        guard(env, async (input) =>
          String(input).endsWith('/releases/tags/v1.0.1')
            ? new Response(null, { status })
            : f.request(input),
        ),
      ).rejects.toThrow(/unused GitHub release/);
    }
    for (const change of [
      { GITHUB_EVENT_NAME: 'pull_request' },
      { GITHUB_REPOSITORY: 'other/repo' },
      { GITHUB_REF: 'refs/tags/v1.0.0' },
      { GITHUB_REF: 'refs/heads/v1.0.1' },
      { GITHUB_REF_PROTECTED: 'false' },
      { GITHUB_REF_PROTECTED: undefined },
      { GITHUB_SHA: 'b'.repeat(40) },
      { GH_TOKEN: '' },
    ])
      await expect(guard({ ...env, ...change }, f.request)).rejects.toThrow();
    await expect(
      guard(env, async () => new Response(null, { status: 403 })),
    ).rejects.toThrow();
  });
  it('does not fall back to an older successful main run', async () => {
    const f = fixture();
    f.runs.workflow_runs[1].conclusion = 'failure';
    await expect(guard(env, f.request)).rejects.toThrow(/final main CI/);
  });
  it('rejects moved references, unrelated runs and incomplete CI', async () => {
    const changes: ((f: ReturnType<typeof fixture>) => void)[] = [
      (f) => {
        f.main.object.sha = 'moved';
      },
      (f) => {
        f.tag.sha = 'moved';
      },
      (f) => {
        f.runs.workflow_runs[0].head_sha = 'b'.repeat(40);
      },
      (f) => {
        f.runs.workflow_runs[0].event = 'pull_request';
      },
      (f) => {
        f.runs.workflow_runs[0].head_branch = 'develop';
      },
      (f) => {
        f.runs.workflow_runs[0].conclusion = 'failure';
      },
      (f) => {
        f.runs.workflow_runs[0].status = 'queued';
      },
      (f) => {
        f.runs.workflow_runs = [];
      },
      (f) => {
        f.jobs.jobs[2].name = 'other';
      },
      (f) => {
        f.jobs.jobs[0].conclusion = 'skipped';
      },
      (f) => {
        f.jobs.total_count = 5;
      },
    ];
    for (const change of changes) {
      const f = fixture();
      f.runs.workflow_runs = f.runs.workflow_runs.slice(-1);
      change(f);
      await expect(guard(env, f.request)).rejects.toThrow();
    }
  });
  it('checks both tags across pages and rejects malformed registry evidence', async () => {
    const version = (tag: string) => ({
      metadata: { container: { tags: [tag] } },
    });
    await expect(
      unused(env, async () => Response.json([version('1.0.0')])),
    ).resolves.toBeUndefined();
    for (const tag of ['1.0.1', '1.0.1-operator']) {
      let page = 0;
      await expect(
        unused(env, async () =>
          Response.json(
            ++page === 1 ? Array(100).fill(version('older')) : [version(tag)],
          ),
        ),
      ).rejects.toThrow(/overwrite/);
    }
    await expect(
      unused(env, async () => Response.json([{}])),
    ).rejects.toThrow();
    await expect(
      unused(env, async () => new Response(null, { status: 403 })),
    ).rejects.toThrow();
  });
});
const root = 'ghcr.io/timberlandre-de/grocyflow';
const app = root + ':1.0.1',
  operator = app + '-operator';
const d = (letter: string) => 'sha256:' + letter.repeat(64);
const row = (tag: string, letter: string) => tag + ' ' + root + '@' + d(letter);
describe('v1.0.1 evidence', () => {
  it('requires two distinct immutable references in the exact repository', () => {
    const a = row(app, 'a'),
      o = row(operator, 'b');
    expect(verifiedReferences([o, a].join('\n'))).toEqual([
      app + '@' + d('a'),
      operator + '@' + d('b'),
    ]);
    for (const rows of [
      [a],
      [a, a],
      [a, row(operator, 'a')],
      [a, o, row(app + '-postgres', 'c')],
      [a, o.replace('1.0.1', '1.0.0')],
      [a, o.slice(0, -1)],
      [a, o.replace('ghcr.io', 'other')],
    ])
      expect(() => verifiedReferences(rows.join('\n'))).toThrow();
  });
  it('checks both candidate and published image metadata', () => {
    const images = [app, operator, 'postgres:18-trixie@' + d('c')].map(
      (image, i) => ({
        image,
        role: ['app', 'operator', 'database'][i],
        imageId: d('abc'[i]),
        platform: 'linux/amd64',
        labels: {
          'org.opencontainers.image.revision': sha,
          'org.opencontainers.image.version': '1.0.1',
          'org.opencontainers.image.source':
            'https://github.com/TimberlAndRE-de/GrocyFlow',
        },
      }),
    );
    checkImages(images, sha);
    const refs = [app + '@' + d('1'), operator + '@' + d('2')];
    const published = images.map((v, i) => ({
      ...v,
      image: refs[i] ?? v.image,
    }));
    checkImages(published, sha, refs);
    expect(() => checkImages(published, sha, refs.slice().reverse())).toThrow();
    for (const bad of [
      { platform: 'linux/arm64' },
      { labels: {} },
      { image: operator },
      { role: 'database' },
      { imageId: images[1].imageId },
    ])
      expect(() =>
        checkImages([{ ...images[0], ...bad }, ...images.slice(1)], sha),
      ).toThrow();
    expect(() => checkImages(images, sha.slice(1))).toThrow();
  });
  it('requires a successful reverse restore and an unacknowledged fresh restore', () => {
    const evidence = {
      reverseRestoreVerified: true,
      checks: 24,
      restore: { accepted: false, operatorElapsedMs: 1 },
    };
    checkRecovery(evidence);
    for (const bad of [
      { checks: 0 },
      { reverseRestoreVerified: false },
      { restore: { accepted: true, operatorElapsedMs: 1 } },
    ])
      expect(() => checkRecovery({ ...evidence, ...bad })).toThrow();
  });
  it('builds the release only from verified evidence without contacting GitHub', async () => {
    const api = fixture();
    const db = 'postgres:18-trixie@' + d('c');
    const refs = [app + '@' + d('1'), operator + '@' + d('2'), db];
    const records = refs.map((image, i) => ({
      image,
      role: ['app', 'operator', 'database'][i],
      platform: 'linux/amd64',
      imageId: d('abc'[i]),
      labels: {
        'org.opencontainers.image.revision': sha,
        'org.opencontainers.image.source':
          'https://github.com/TimberlAndRE-de/GrocyFlow',
        'org.opencontainers.image.version': '1.0.1',
      },
    }));
    const files: Record<string, string> = {
      'fixture/digests.txt': [row(app, '1'), row(operator, '2')].join('\n'),
      'test-results/v060-image-evidence.json': JSON.stringify(records),
      'docker/images.json': JSON.stringify({ database: 'postgres:18-trixie' }),
      'test-results/standalone-m5-restore.json': JSON.stringify({
        reverseRestoreVerified: true,
        checks: 24,
        restore: { accepted: false, operatorElapsedMs: 1 },
      }),
      'docs/release-v1.0.1.md': readFileSync('docs/release-v1.0.1.md', 'utf8'),
    };
    const posts: string[] = [];
    const request: typeof fetch = async (input, init) => {
      if (init?.method !== 'POST') return api.request(input);
      expect(String(input)).toBe(
        'https://api.github.com/repos/TimberlAndRE-de/GrocyFlow/releases',
      );
      posts.push(String(init.body));
      return Response.json({ html_url: 'fixture' });
    };
    const run = () =>
      publish(
        {
          ...env,
          RUNNER_TEMP: 'fixture',
          GF_M5_DATABASE_IMAGE: db,
          GITHUB_RUN_ID: '333',
        },
        request,
        async (file) => files[file],
      );
    await expect(run()).resolves.toBe('fixture');
    const result = JSON.parse(posts[0]);
    expect(result).toMatchObject({
      tag_name: 'v1.0.1',
      target_commitish: sha,
      draft: false,
      prerelease: false,
    });
    for (const ref of refs) expect(result.body).toContain(ref);
    expect(result.body).toContain('/blob/v1.0.1/docs/deployment-v1.0.1.md');
    files['test-results/standalone-m5-restore.json'] = '{}';
    await expect(run()).rejects.toThrow(/recovery/);
    files['fixture/digests.txt'] = row(app, '1');
    await expect(run()).rejects.toThrow(/verification/);
    expect(posts).toHaveLength(1);
  });
  it('retains the exact tag trigger, two-image publication and post-push gates', () => {
    const workflow = readFileSync(
      '.github/workflows/release-v1.0.1.yml',
      'utf8',
    );
    expect(workflow).toContain('tags: [v1.0.1]');
    expect(workflow).not.toContain('workflow_dispatch');
    expect(workflow).not.toMatch(/^\s*environment:|vars\./m);
    expect(workflow.match(/release-v101-guard\.mjs source/g)).toHaveLength(3);
    expect(workflow).toMatch(
      /release-v101-guard\.mjs source\s+node scripts\/release-v101-guard\.mjs unused/,
    );
    expect(workflow).toContain('for tag in 1.0.1 1.0.1-operator; do');
    expect(workflow.match(/docker push /g)).toHaveLength(1);
    expect(
      workflow.match(/node scripts\/verify-security-summary.mjs/g),
    ).toHaveLength(3);
    expect(workflow.match(/npm run test:m5/g)).toHaveLength(2);
    expect(workflow.indexOf('release-v101-guard.mjs unused')).toBeLessThan(
      workflow.indexOf('docker push'),
    );
    expect(
      workflow.indexOf('release-v101-check.mjs published'),
    ).toBeGreaterThan(workflow.indexOf('docker push'));
    expect(
      workflow.trim().endsWith('node scripts/publish-v101-release.mjs'),
    ).toBe(true);
  });
});
