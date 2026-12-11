import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { assertTagUnused, validateSource } from '../scripts/release-guard.mjs';
import { inspectPublicImage } from '../scripts/inspect-public-image.mjs';

const sha = 'a'.repeat(40);
const env = {
  GITHUB_REPOSITORY: 'TimberlAndRE-de/GrocyFlow',
  GITHUB_REF: 'refs/tags/test-image/0.2.0-rc.1',
  GITHUB_SHA: sha,
  GITHUB_EVENT_NAME: 'push',
  GH_TOKEN: 'test-token',
};
const pr = {
  state: 'open',
  draft: true,
  merged: false,
  base: { ref: 'develop' },
  head: { ref: 'feat/v0.1.0', sha, repo: { full_name: env.GITHUB_REPOSITORY } },
};
const run = {
  id: 123,
  run_number: 3,
  status: 'completed',
  conclusion: 'success',
  head_sha: sha,
  event: 'pull_request',
};
const jobs = ['test', 'container', 'codeql'].map((name) => ({
  name,
  status: 'completed',
  conclusion: 'success',
}));
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
function successfulSource() {
  return vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json(pr))
    .mockResolvedValueOnce(json({ workflow_runs: [run] }))
    .mockResolvedValueOnce(json({ jobs }));
}

describe('RC-Publishing-Gates', () => {
  it('erlaubt nur den exakten PR-Head mit allen erfolgreichen CI-Jobs', async () => {
    const request = successfulSource();
    expect(await validateSource(env, request)).toMatchObject({ sha });
    expect(request).toHaveBeenCalledTimes(3);
  });
  it.each([
    'refs/heads/main',
    'refs/heads/develop',
    'refs/tags/v0.1.0',
    'refs/tags/test-image/other',
  ])('weist Quelle %s ab', async (ref) => {
    const request = successfulSource();
    await expect(
      validateSource({ ...env, GITHUB_REF: ref }, request),
    ).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  it('verweigert fremde Repositories vor jedem Zugriff', async () => {
    const request = successfulSource();
    await expect(
      validateSource({ ...env, GITHUB_REPOSITORY: 'other/repo' }, request),
    ).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  it('erlaubt keinen inzwischen geänderten PR-Head', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({ ...pr, head: { ...pr.head, sha: 'b'.repeat(40) } }),
      );
    await expect(validateSource(env, request)).rejects.toThrow('überein');
  });
  it('verweigert einen geschlossenen oder gemergten PR', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ ...pr, state: 'closed', merged: true }));
    await expect(validateSource(env, request)).rejects.toThrow();
  });
  it('verwendet keinen älteren grünen Lauf statt eines neueren Fehlers', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(pr))
      .mockResolvedValueOnce(
        json({
          workflow_runs: [
            run,
            { ...run, run_number: 4, conclusion: 'failure' },
          ],
        }),
      );
    await expect(validateSource(env, request)).rejects.toThrow('neueste');
  });
  it('verweigert fehlendes CodeQL trotz grünem Gesamtlauf', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(pr))
      .mockResolvedValueOnce(json({ workflow_runs: [run] }))
      .mockResolvedValueOnce(json({ jobs: jobs.slice(0, 2) }));
    await expect(validateSource(env, request)).rejects.toThrow('codeql');
  });
  it('verweigert laufende Tests und unbekannte CI-Statusantworten', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(pr))
      .mockResolvedValueOnce(
        json({
          workflow_runs: [{ ...run, status: 'in_progress', conclusion: null }],
        }),
      );
    await expect(validateSource(env, request)).rejects.toThrow();
  });
  it('hält Token aus URLs heraus und folgt keinen API-Redirects', async () => {
    const request = successfulSource();
    await validateSource(env, request);
    for (const [url, init] of request.mock.calls) {
      expect(String(url)).not.toContain('test-token');
      expect(init?.redirect).toBe('error');
    }
  });
  it('behandelt ein noch nicht vorhandenes Paket als freien Tag', async () => {
    await expect(
      assertTagUnused(
        env,
        vi.fn<typeof fetch>().mockResolvedValue(json({}, 404)),
      ),
    ).resolves.toBeUndefined();
  });
  it('überschreibt einen vorhandenen RC-Tag niemals', async () => {
    await expect(
      assertTagUnused(
        env,
        vi
          .fn<typeof fetch>()
          .mockResolvedValue(
            json([{ metadata: { container: { tags: ['0.2.0-rc.1'] } } }]),
          ),
      ),
    ).rejects.toThrow('nicht überschrieben');
  });
  it('stoppt bei fehlenden GHCR-Leserechten', async () => {
    await expect(
      assertTagUnused(
        env,
        vi.fn<typeof fetch>().mockResolvedValue(json({}, 403)),
      ),
    ).rejects.toThrow('gestoppt');
  });
  it('prüft auch weitere Paketversionen', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json(
          Array.from({ length: 100 }, () => ({
            metadata: { container: { tags: ['other'] } },
          })),
        ),
      )
      .mockResolvedValueOnce(
        json([{ metadata: { container: { tags: ['0.2.0-rc.1'] } } }]),
      );
    await expect(assertTagUnused(env, request)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe('Anonyme GHCR-Verifikation', () => {
  const manifest = JSON.stringify({
    schemaVersion: 2,
    config: { digest: `sha256:${'b'.repeat(64)}` },
  });
  const digest = `sha256:${createHash('sha256').update(manifest).digest('hex')}`;
  function registry(arch = 'amd64') {
    return vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ token: 'anonymous-token' }))
      .mockResolvedValueOnce(
        new Response(manifest, {
          headers: { 'docker-content-digest': digest },
        }),
      )
      .mockResolvedValueOnce(
        json({
          os: 'linux',
          architecture: arch,
          config: { Labels: { 'org.opencontainers.image.revision': sha } },
        }),
      );
  }
  it('prüft Digest, Plattform und Revision ohne Benutzeranmeldung', async () => {
    const request = registry();
    expect(await inspectPublicImage(digest, request)).toMatchObject({
      digest,
      os: 'linux',
      architecture: 'amd64',
      revision: sha,
    });
    expect(request.mock.calls[0][1]?.headers).toBeUndefined();
    for (const [, init] of request.mock.calls)
      expect(init?.credentials).toBe('omit');
    expect(
      new Headers(request.mock.calls[1][1]?.headers).get('Authorization'),
    ).toBe('Bearer anonymous-token');
  });
  it('erkennt private Pakete statt öffentliche Lesbarkeit zu behaupten', async () => {
    await expect(
      inspectPublicImage(
        undefined,
        vi.fn<typeof fetch>().mockResolvedValue(json({}, 403)),
      ),
    ).rejects.toThrow('Public');
  });
  it('weist einen abweichenden Registry-Digest ab', async () => {
    await expect(
      inspectPublicImage(`sha256:${'c'.repeat(64)}`, registry()),
    ).rejects.toThrow('Digest');
  });
  it('weist ARM-Images ab', async () => {
    await expect(inspectPublicImage(digest, registry('arm64'))).rejects.toThrow(
      'Plattform',
    );
  });
  it('weist Mehrplattform-Manifeste ab', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ token: 'anonymous-token' }))
      .mockResolvedValueOnce(
        json({ manifests: [{ platform: { architecture: 'arm64' } }] }),
      );
    await expect(inspectPublicImage(undefined, request)).rejects.toThrow(
      'AMD64',
    );
  });
});

it('accepts the distinct unpublished-RC retry trigger with the same exact-head CI gate', async () => {
  const request = successfulSource();
  expect(
    await validateSource(
      { ...env, GITHUB_REF: 'refs/tags/test-image/0.2.0-rc.1-build.2' },
      request,
    ),
  ).toMatchObject({ sha });
  expect(request).toHaveBeenCalledTimes(3);
});
