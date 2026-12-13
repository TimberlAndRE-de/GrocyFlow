import { error, type RequestHandler } from '@sveltejs/kit';
import { standalone } from '#lib/server/standalone.js';
export const GET: RequestHandler = async ({ params, request }) => {
  if (!/^[a-f0-9]{64}$/.test(params.hash ?? '')) error(404);
  const s = standalone(),
    rows = await s.database.read(
      'SELECT i.sha256 FROM gf.product_images i JOIN gf.products p ON p.image_id=i.id WHERE i.sha256=$1 LIMIT 1',
      [params.hash],
    );
  if (!rows.length) error(404);
  const etag = `"${params.hash}"`,
    headers = {
      ETag: etag,
      'Cache-Control': 'private, no-cache',
      Vary: 'Cookie',
      'Content-Type': 'image/webp',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    };
  if (request.headers.get('if-none-match') === etag)
    return new Response(null, { status: 304, headers });
  try {
    return new Response(
      new Uint8Array(await s.catalog.images.read(params.hash!)),
      { headers },
    );
  } catch {
    error(404);
  }
};
