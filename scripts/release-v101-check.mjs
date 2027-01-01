import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { verifiedReferences } from './release-v101-evidence.mjs';

const image = 'ghcr.io/timberlandre-de/grocyflow:1.0.1';
/** @param {{role:string,image:string,platform:string,imageId:string,labels?:Record<string,string>}[]} evidence
 * @param {string} sha @param {string[] | undefined} [published] */
export function checkImages(evidence, sha, published) {
  const expected = published ?? [image, image + '-operator'];
  if (
    !/^[a-f0-9]{40}$/.test(sha) ||
    evidence.length !== 3 ||
    new Set(evidence.map((e) => e.imageId)).size !== 3
  )
    throw Error('Invalid image inventory');
  for (const [i, e] of evidence.entries()) {
    if (
      e.role !== ['app', 'operator', 'database'][i] ||
      e.platform !== 'linux/amd64' ||
      !/^sha256:[a-f0-9]{64}$/.test(e.imageId)
    )
      throw Error('Invalid image metadata');
    if (i === 2) {
      if (!/^postgres:18-trixie@sha256:[a-f0-9]{64}$/.test(e.image))
        throw Error('Expected official database digest');
    } else if (
      e.image !== expected[i] ||
      e.labels?.['org.opencontainers.image.source'] !==
        'https://github.com/TimberlAndRE-de/GrocyFlow' ||
      e.labels?.['org.opencontainers.image.revision'] !== sha ||
      e.labels?.['org.opencontainers.image.version'] !== '1.0.1'
    )
      throw Error('Unexpected image provenance');
  }
}

/** @param {{reverseRestoreVerified?:boolean,checks:number,restore?:{accepted:boolean,operatorElapsedMs:number}}} report */
export function checkRecovery(report) {
  if (
    report.reverseRestoreVerified !== true ||
    !Number.isInteger(report.checks) ||
    report.checks < 23 ||
    report.restore?.accepted !== false ||
    !Number.isFinite(report.restore.operatorElapsedMs) ||
    report.restore.operatorElapsedMs <= 0
  )
    throw Error('Missing complete recovery evidence');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const published =
    process.argv[2] === 'published'
      ? verifiedReferences(
          await readFile(process.env.RUNNER_TEMP + '/digests.txt', 'utf8'),
        )
      : undefined;
  checkImages(
    JSON.parse(await readFile('test-results/v060-image-evidence.json', 'utf8')),
    process.env.GITHUB_SHA ?? '',
    published,
  );
  if (process.argv[2] !== 'images')
    checkRecovery(
      JSON.parse(
        await readFile('test-results/standalone-m5-restore.json', 'utf8'),
      ),
    );
}
