import { describe, it, expect } from 'vitest';
import {
  officialReference,
  serverVersion,
} from '../scripts/verify-v060-images.mjs';
import {
  compareProof,
  validateDatabaseCollation,
  type Proof,
} from '../ops/cluster-proof.mts';
import { verifiedReferences } from '../scripts/release-v060-evidence.mjs';
import { guard } from '../scripts/release-v060-guard.mjs';
describe('PG18 infrastructure acceptance boundaries', () => {
  it('distinguishes untracked initdb system templates from real database collation mismatches', () => {
    expect(() =>
      validateDatabaseCollation({
        datname: 'template0',
        datcollversion: null,
        actual: '2.41',
      }),
    ).not.toThrow();
    expect(() =>
      validateDatabaseCollation({
        datname: 'grocyflow',
        datcollversion: '2.41',
        actual: '2.41',
      }),
    ).not.toThrow();
    for (const db of [
      { datname: 'grocyflow', datcollversion: '2.40', actual: '2.41' },
      { datname: 'grocyflow', datcollversion: null, actual: '2.41' },
      { datname: 'template1', datcollversion: '2.40', actual: '2.41' },
      { datname: 'template1', datcollversion: null, actual: '2.41' },
      { datname: 'postgres', datcollversion: null, actual: '2.41' },
      { datname: 'template0', datcollversion: '2.40', actual: '2.41' },
    ])
      expect(() => validateDatabaseCollation(db)).toThrow();
  });
  it('publishes exactly two owned artifacts and rejects a private database release tag', () => {
    const row = (tag: string) =>
      `ghcr.io/timberlandre-de/grocyflow:${tag} ghcr.io/timberlandre-de/grocyflow@sha256:${'b'.repeat(64)}`;
    expect(
      verifiedReferences([row('0.6.0-operator'), row('0.6.0')].join('\n')),
    ).toHaveLength(2);
    for (const rows of [
      [row('0.6.0')],
      [row('0.6.0'), row('0.6.0')],
      [row('0.6.0'), row('0.6.0-operator'), row('0.6.0-postgres')],
    ])
      expect(() => verifiedReferences(rows.join('\n'))).toThrow();
  });
  it('requires final main CI including dependency validation and refuses a newer failed run', async () => {
    const sha = 'a'.repeat(40),
      env = {
        GITHUB_REPOSITORY: 'TimberlAndRE-de/GrocyFlow',
        GITHUB_REF: 'refs/tags/v0.6.0',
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
    await expect(guard(env, request)).resolves.toBeUndefined();
    names = ['test', 'container', 'codeql'];
    await expect(guard(env, request)).rejects.toThrow();
    names.push('dependency-maintenance');
    conclusion = 'failure';
    await expect(guard(env, request)).rejects.toThrow();
  });
  it('accepts the official moving tag and recorded digest, rejecting other distributions and majors', () => {
    expect(officialReference('postgres:18-trixie')).toBe('postgres:18-trixie');
    expect(
      officialReference('postgres:18-trixie@sha256:' + 'a'.repeat(64)),
    ).toContain('@sha256:');
    for (const ref of [
      'postgres:latest',
      'postgres:19-trixie@sha256:' + 'a'.repeat(64),
      'postgres:18-alpine@sha256:' + 'a'.repeat(64),
    ])
      expect(() => officialReference(ref)).toThrow();
    expect(serverVersion('postgres (PostgreSQL) 18.7 (Debian)')).toBe(180007);
    expect(serverVersion('pg_dump (PostgreSQL) 18.8')).toBe(180008);
    for (const version of [
      'postgres (PostgreSQL) 18.6',
      'postgres (PostgreSQL) 19.1',
      'unknown',
    ])
      expect(() => serverVersion(version)).toThrow();
  });
  it('allows only a nondecreasing PG18 minor with identical complete state', () => {
    const before = {
      version: 180007,
      cluster: { system_identifier: 'fixture' },
      roles: 'hash',
      memberships: 'hash',
      databases: [],
      contents: {},
      files: {},
    } as unknown as Proof;
    expect(() =>
      compareProof(before, { ...before, version: 180008 }),
    ).not.toThrow();
    for (const change of [
      { version: 180006 },
      { version: 190000 },
      { cluster: { system_identifier: 'different' } },
      { roles: 'different' },
      { memberships: 'different' },
      { contents: { missing: 'table' } },
      { files: { changed: 'image' } },
    ])
      expect(() =>
        compareProof(before, { ...before, ...change } as Proof),
      ).toThrow();
  });
});
