import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const IMAGE = 'ghcr.io/timberlandre-de/grocyflow:0.3.0-rc.2';
/** @param {string | undefined} expectedDigest @param {typeof fetch} request */
export async function inspectPublicImage(expectedDigest, request = fetch) {
  const tokenResponse = await request(
    'https://ghcr.io/token?service=ghcr.io&scope=repository:timberlandre-de/grocyflow:pull',
    {
      credentials: 'omit',
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    },
  );
  if (!tokenResponse.ok)
    throw new Error(
      'Anonymer GHCR-Zugriff nicht möglich. Paket in GitHub → Packages → grocyflow → Package settings → Change visibility auf Public setzen.',
    );
  const { token } = await tokenResponse.json();
  if (typeof token !== 'string' || !token)
    throw new Error('Anonymes Registry-Token fehlt.');
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept:
      'application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json',
  };
  const response = await request(
    'https://ghcr.io/v2/timberlandre-de/grocyflow/manifests/0.3.0-rc.2',
    {
      headers,
      credentials: 'omit',
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    },
  );
  if (!response.ok)
    throw new Error(
      'Image anonym nicht abrufbar. GHCR-Paketsichtbarkeit Public prüfen.',
    );
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  if (
    (expectedDigest && expectedDigest !== digest) ||
    (response.headers.get('docker-content-digest') &&
      response.headers.get('docker-content-digest') !== digest)
  )
    throw new Error(
      'Registry-Digest stimmt nicht mit dem veröffentlichten Image überein.',
    );
  const manifest = JSON.parse(new TextDecoder().decode(bytes));
  if (
    manifest.manifests ||
    !/^sha256:[a-f0-9]{64}$/.test(manifest.config?.digest)
  )
    throw new Error('Ein einzelnes AMD64-Manifest wird erwartet.');
  const configResponse = await request(
    `https://ghcr.io/v2/timberlandre-de/grocyflow/blobs/${manifest.config.digest}`,
    {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'omit',
      signal: AbortSignal.timeout(30000),
    },
  );
  if (!configResponse.ok)
    throw new Error('Image-Konfiguration anonym nicht abrufbar.');
  const config = await configResponse.json();
  if (config.os !== 'linux' || config.architecture !== 'amd64')
    throw new Error('Unerwartete Image-Plattform.');
  return {
    image: IMAGE,
    digest,
    os: config.os,
    architecture: config.architecture,
    revision: config.config?.Labels?.['org.opencontainers.image.revision'],
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  inspectPublicImage(process.env.EXPECTED_DIGEST)
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
