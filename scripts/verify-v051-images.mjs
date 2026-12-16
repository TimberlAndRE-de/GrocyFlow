import { execFileSync } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
export const minimum = '1:4.17.5-0+deb13u1';
/** @param {string} text */
export function parsePackages(text) {
  const rows = text
    .trim()
    .split('\n')
    .map((r) => r.split('\t'));
  if (
    rows.length !== 2 ||
    rows.some((r) => r.length !== 2) ||
    new Set(rows.map((r) => r[0])).size !== 2 ||
    !rows.every((r) => ['passwd', 'login.defs'].includes(r[0]))
  )
    throw Error('Missing security package evidence');
  return Object.fromEntries(rows);
}
/** @param {string[]} args */
function docker(args) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
/** @param {string} image @param {string} entry @param {string[]} args */
function run(image, entry, args) {
  return docker([
    'run',
    '--rm',
    '--network',
    'none',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--entrypoint',
    entry,
    image,
    ...args,
  ]);
}
/** @param {string[]} images @param {string|undefined} [expected] */
export async function verifyImages(
  images,
  expected = process.env.GF_EXPECT_BUILD_COMMIT,
) {
  if (
    images.length !== 3 ||
    new Set(images).size !== 3 ||
    images.some((i) => !/^[a-z0-9][a-z0-9./:_@-]+$/.test(i))
  )
    throw Error('Three distinct candidate references required');
  const version = JSON.parse(await readFile('package.json', 'utf8')).version;
  const evidence = [];
  for (const [index, image] of images.entries()) {
    const info = JSON.parse(docker(['image', 'inspect', image]))[0];
    if (info.Os !== 'linux' || info.Architecture !== 'amd64')
      throw Error('AMD64 Linux image required');
    if (
      expected &&
      (info.Config.Labels?.['org.opencontainers.image.revision'] !== expected ||
        info.Config.Labels?.['org.opencontainers.image.version'] !== version)
    )
      throw Error('Candidate build metadata mismatch');
    const packages = parsePackages(
      run(image, 'dpkg-query', [
        '-W',
        '-f=${Package}\t${Version}\n',
        'passwd',
        'login.defs',
      ]),
    );
    for (const installed of Object.values(packages))
      run(image, 'dpkg', ['--compare-versions', installed, 'ge', minimum]);
    const postgres = run(image, 'postgres', ['--version']);
    if (!/^postgres \(PostgreSQL\) 18\./.test(postgres))
      throw Error('PostgreSQL 18 required');
    const os = run(image, 'cat', ['/etc/os-release']);
    if (!/^ID=debian$/m.test(os)) throw Error('Debian source required');
    const buildManifestDigest =
      process.env[
        [
          'GF_APP_BUILD_DIGEST',
          'GF_OPERATOR_BUILD_DIGEST',
          'GF_DATABASE_BUILD_DIGEST',
        ][index]
      ] ?? null;
    if (
      buildManifestDigest &&
      !/^sha256:[a-f0-9]{64}$/.test(buildManifestDigest)
    )
      throw Error('Invalid candidate manifest digest');
    evidence.push({
      image,
      buildManifestDigest,
      imageId: info.Id,
      repositoryDigests: info.RepoDigests,
      platform: 'linux/amd64',
      postgres,
      os,
      debianVersion: run(image, 'cat', ['/etc/debian_version']),
      packages,
      sourceCommit:
        info.Config.Labels?.['org.opencontainers.image.revision'] ?? null,
      version:
        info.Config.Labels?.['org.opencontainers.image.version'] ?? version,
    });
  }
  return evidence;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const evidence = await verifyImages(process.argv.slice(2));
  await mkdir('test-results', { recursive: true });
  await writeFile(
    'test-results/v051-image-evidence.json',
    JSON.stringify(evidence, null, 2),
  );
  console.log(JSON.stringify(evidence, null, 2));
}
