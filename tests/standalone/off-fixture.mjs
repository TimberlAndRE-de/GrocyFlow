// Loaded ONLY by the disposable M4 test process. Never imported by application code.
import sharp from 'sharp';
if (
  process.env.GF_PG_DISPOSABLE !== '1' ||
  !process.env.GF_DATABASE_URL?.includes('@127.0.0.1:')
)
  throw Error('Synthetic fixture requires isolated loopback database');
const actual = globalThis.fetch;
const seen = new Set();
const image = await sharp({
  create: { width: 32, height: 32, channels: 3, background: '#2b8' },
})
  .png()
  .toBuffer();
/** @type {typeof fetch} */
const fixtureFetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith('https://world.openfoodfacts.org/api/v3.6/product/')) {
    const code = (url.split('/').at(-1) ?? '').split('.')[0];
    if (/^900000000000[0-4]$/.test(code) && seen.has(code)) {
      const status = [404, 429, 0, 500, 200][Number(code.at(-1))];
      if (status === 0)
        throw new DOMException('synthetic-private-timeout', 'TimeoutError');
      if (status !== 200)
        return new Response('synthetic-private-body', { status });
    }
    seen.add(code);
    const complete =
      ['0000000000031', '0000000000055'].includes(code) ||
      code.startsWith('9000000');
    const product = {
      code,
      product_name: 'Synthetic browser spaghetti',
      ...(complete
        ? {
            quantity: '500 g',
            categories_tags: ['en:spaghetti'],
            image_front_url:
              'https://images.openfoodfacts.org/images/products/synthetic.png',
          }
        : {}),
    };
    if (['0000000000123', '0000000000130'].includes(code)) {
      product.product_name = 'Synthetic ketchup';
      Object.assign(product, { quantity: '500 ml', categories_tags: [] });
    }
    if (['0000000000147', '0000000000154'].includes(code))
      Object.assign(product, {
        product_name: 'Synthetic v042 ketchup',
        quantity: '500 ml',
        categories_tags: [
          'en:plant-based-foods-and-beverages',
          ...Array.from({ length: 60 }, (_, i) => `en:ketchup-${i}`),
        ],
      });
    return new Response(JSON.stringify({ status: 'success', product }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (url === 'https://images.openfoodfacts.org/images/products/synthetic.png')
    return new Response(image, { headers: { 'Content-Type': 'image/png' } });
  return actual(input, init);
};
globalThis.fetch = fixtureFetch;
