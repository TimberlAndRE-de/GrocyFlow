import { describe, it, expect } from 'vitest';
import {
  blocks,
  scanArgs,
  summary,
  evaluate,
  informational,
  levels,
} from '../scripts/security-policy.mjs';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const app = 'grocyflow:ci',
  pg = 'postgres:18-trixie';
function sample(status: number, classes: string[], secret = false) {
  return {
    status,
    stdout: JSON.stringify({
      ArtifactName: app,
      Results: [
        {
          Target: app,
          Vulnerabilities: classes.map((Severity) => ({ Severity })),
          Secrets: secret
            ? [
                {
                  Severity: 'HIGH',
                  Match: 'private-value',
                  Code: { Lines: ['private-value'] },
                },
              ]
            : [],
        },
      ],
    }),
  };
}
describe('Trivy policy', () => {
  it.each(['gate', 'sbom', 'all'])('unique flags for %s', (kind) => {
    const args = scanArgs(app, kind);
    const names = args
      .filter((x: string) => x.startsWith('--'))
      .map((x: string) => x.split('=')[0]);
    expect(new Set(names).size).toBe(names.length);
    expect(args).toEqual([
      'image',
      '--severity',
      kind === 'gate' ? 'HIGH,CRITICAL' : levels.join(','),
      '--ignore-unfixed=' + (kind === 'gate'),
      '--exit-code',
      kind === 'gate' ? '42' : '0',
      '--scanners',
      kind === 'sbom' ? 'vuln' : 'vuln,secret',
      '--format',
      kind === 'sbom' ? 'cyclonedx' : 'json',
      app,
    ]);
  });
  it('keeps low and unfixed findings visible without blocking', () => {
    const full = evaluate('all', sample(0, levels));
    expect(full.counts).toEqual([1, 1, 1, 1, 1]);
    expect(blocks(app, 'all', full)).toBe(false);
    expect(blocks(app, 'gate', evaluate('gate', sample(0, [])))).toBe(false);
  });
  it.each([['HIGH'], ['CRITICAL'], ['HIGH', 'CRITICAL']])(
    'blocks fixed %s',
    (...values) => {
      const r = evaluate('gate', sample(42, values));
      expect(r.outcome).toBe('findings');
      expect(blocks(app, 'gate', r)).toBe(true);
      expect(blocks(pg, 'gate', r)).toBe(false);
    },
  );
  it('blocks secrets without printing the match', () => {
    const r = evaluate('gate', sample(42, [], true));
    expect(blocks(app, 'gate', r)).toBe(true);
    expect(
      JSON.stringify(r) + summary(app, 'approved', 'gate', r),
    ).not.toContain('private-value');
  });
  it('keeps technical failures distinct from findings', () => {
    for (const r of [
      { status: null, signal: 'SIGTERM' },
      { status: null, error: Error('private-value') },
      { status: 1 },
      { status: 42, stdout: '{' },
      sample(42, []),
      sample(0, ['HIGH']),
      sample(42, ['LOW']),
    ]) {
      const result = evaluate('gate', r);
      expect(result.outcome).toBe('error');
      expect(blocks(app, 'gate', result)).toBe(true);
      expect(blocks(pg, 'gate', result)).toBe(false);
      expect(summary(app, 'candidates', 'gate', result)).not.toContain(
        'private-value',
      );
    }
    for (const kind of ['all', 'sbom'])
      expect(
        blocks(app, kind, evaluate(kind, { status: 0, stdout: '{}' })),
      ).toBe(true);
  });
  it('keeps both rollback targets blocking and limits upstream scope', () => {
    const inventory = JSON.parse(
      readFileSync('docker/approved-images.json', 'utf8'),
    ).images;
    for (const tag of [':0.6.0', ':0.6.0-operator']) {
      const ref = inventory.find((i: string) => i.endsWith(tag));
      expect(ref).toBeTruthy();
      expect(informational(ref)).toBe(false);
    }
    expect(informational('private/' + pg)).toBe(false);
    expect(informational(pg + '@sha256:' + 'a'.repeat(64))).toBe(true);
  });
});

describe('security CLI', () => {
  it('fails closed without Trivy, continues to the last image and writes evidence', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'grocyflow-scanner-'));
    try {
      const script = resolve('scripts/security-v060.mjs');
      const file = join(cwd, 'summary.md');
      const run = (...images: string[]) =>
        spawnSync(process.execPath, [script, 'candidates', ...images], {
          cwd,
          encoding: 'utf8',
          env: {
            PATH: cwd,
            GITHUB_STEP_SUMMARY: file,
            SystemRoot: process.env.SystemRoot,
          },
        });
      expect(run().status).toBe(1);
      expect(run('--help').status).toBe(1);
      expect(run(pg).status).toBe(0);
      expect(run(app, pg, 'grocyflow:0.6.0-operator').status).toBe(1);
      const result = readFileSync(file, 'utf8');
      expect(result).toContain('version unavailable');
      expect(result).toContain('BLOCK error');
      expect(result).toContain('grocyflow:0.6.0-operator');
      for (const i of [0, 1, 2])
        for (const kind of ['all', 'gate', 'sbom']) {
          const row = JSON.parse(
            readFileSync(
              join(
                cwd,
                'test-results/security',
                i + '-' + kind + '-status.json',
              ),
              'utf8',
            ),
          );
          expect(row.outcome).toBe('error');
          expect(row.policy).toBe(
            i === 1 ? 'informational-upstream' : 'blocking-owned',
          );
        }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }, 20000);
  it('keeps secrets of every severity blocking in the full scan', () => {
    const r = sample(0, [], true);
    r.stdout = r.stdout.replace('HIGH', 'LOW');
    expect(blocks(app, 'all', evaluate('all', r))).toBe(true);
  });
});
