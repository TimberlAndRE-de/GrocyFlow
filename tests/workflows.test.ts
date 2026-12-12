import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('$app/env/private', () => ({
  LOG_LEVEL: 'error',
  GROCYFLOW_TIMEZONE: 'Europe/Berlin',
  GROCYFLOW_SHOPPING_LIST_ID: '',
  GROCYFLOW_METADATA_SECRET: '',
  GROCYFLOW_EXCLUSIVE_WRITER: 'false',
  GROCY_URL: 'http://grocy:80',
  GROCY_API_KEY: 'private-key',
  GROCYFLOW_PASSWORD: 'password',
  GROCYFLOW_SESSION_SECRET: 's'.repeat(32),
}));
import {
  allowedImage,
  add,
  consume,
  createProduct,
  lookup,
  PartialCreationError,
  importImage,
} from '../src/lib/server/workflows';
import { GrocyError, grocy, unknownBarcode } from '../src/lib/server/grocy';
const details = {
  product: {
    id: '1',
    name: 'Mehl',
    location_id: '1',
    qu_id_stock: '2',
    qu_id_purchase: '1',
    qu_id_consume: '1',
  },
  stock_amount: 999,
  qu_conversion_factor_purchase_to_stock: 500,
};
const barcodes = [{ product_id: '1', barcode: '123', qu_id: '1', amount: 1 }];
let calls: { path: string; method: string; body: unknown; headers: Headers }[] =
  [];
let handler: (path: string, method: string, body: unknown) => unknown;
const absent = () =>
  new Response(
    JSON.stringify({ error_message: 'No product with barcode 123 found' }),
    { status: 400 },
  );
beforeEach(() => {
  calls = [];
  handler = (path) => {
    if (path === 'stock/products/by-barcode/123' || path === 'stock/products/1')
      return details;
    if (path === 'objects/product_barcodes') return barcodes;
    if (path === 'objects/quantity_unit_conversions') return [];
    if (path === 'objects/quantity_units')
      return [
        { id: '1', name: 'Packung' },
        { id: '2', name: 'Gramm' },
      ];
    if (path === 'objects/locations') return [{ id: '1', name: 'Küche' }];
    return {};
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = url.split('/api/')[1];
      const method = init.method || 'GET';
      const body =
        typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
      calls.push({ path, method, body, headers: new Headers(init.headers) });
      const result = handler(path, method, body);
      if (result instanceof Response) return result;
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
});
describe('API-Verträge', () => {
  it('verbraucht genau 500 Bestandseinheiten und überlässt Grocy FEFO', async () => {
    await consume('123');
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      path: 'stock/products/1/consume',
      body: { amount: 500, transaction_type: 'consume' },
    });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
  it('verhindert Verbrauch bei unzureichendem Bestand', async () => {
    const original = handler;
    handler = (path, ...rest) =>
      path === 'stock/products/by-barcode/123'
        ? { ...details, stock_amount: 499 }
        : original(path, ...rest);
    await expect(consume('123')).rejects.toThrow('Nicht genügend');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
  it('bucht zwei Packungen als 1000g und setzt fehlendes MHD explizit', async () => {
    await add({
      productId: '1',
      amount: 2,
      unit: '1',
      location: '1',
      expiry: '',
    });
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      amount: 1000,
      best_before_date: '2999-12-31',
      location_id: '1',
    });
  });
  it('sendet API-Schlüssel ausschließlich im Server-Header', async () => {
    await grocy('stock');
    expect(calls[0].headers.get('GROCY-API-KEY')).toBe('private-key');
  });
  it('wiederholt mehrdeutige Schreibfehler niemals', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('timeout')));
    await expect(
      grocy('stock/products/1/add', 'POST', { amount: 1 }),
    ).rejects.toMatchObject({ ambiguous: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('klassifiziert nicht pauschal jeden 400 als unbekannten Barcode', () => {
    expect(
      unknownBarcode(
        new GrocyError(400, '{"error_message":"Permission denied"}'),
      ),
    ).toBe(false);
    expect(
      unknownBarcode(
        new GrocyError(
          400,
          '{"error_message":"No product with barcode 123 found"}',
        ),
      ),
    ).toBe(true);
  });
  it.each([null, [], false, 17])(
    'keeps manual creation available for native optional lookup %j',
    async (found) => {
      handler = (path) =>
        path === 'stock/products/by-barcode/abc'
          ? new Response(
              JSON.stringify({
                error_message: 'No product with barcode abc found',
              }),
              { status: 400 },
            )
          : found;
      const result = await lookup('abc');
      expect(result.known).toBe(false);
      expect(result).toHaveProperty('suggestion', {});
      expect(calls.every((c) => c.method === 'GET')).toBe(true);
    },
  );
  it('fällt bei ausgefallener Suche auf manuelle Anlage zurück', async () => {
    handler = (path) =>
      path === 'stock/products/by-barcode/abc'
        ? new Response(
            JSON.stringify({
              error_message: 'No product with barcode abc found',
            }),
            { status: 400 },
          )
        : new Response('{}', { status: 500 });
    const result = await lookup('abc');
    expect(result.known).toBe(false);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
});
describe('Produktanlage und Teilfehler', () => {
  let testCode = 9000;
  const input = {
    name: 'Mehl',
    barcode: '123',
    unit: '2',
    purchaseUnit: '2',
    location: '1',
  };
  beforeEach(() => {
    input.barcode = String(testCode++);
  });
  function creation(failStage?: string) {
    const original = handler;
    handler = (path, method, body) => {
      if (path === `stock/products/by-barcode/${input.barcode}`)
        return absent();
      if (method === 'POST' && path === 'objects/products')
        return failStage === 'product'
          ? new Response('{}', { status: 500 })
          : { created_object_id: '42' };
      if (method === 'POST' && path === 'objects/product_barcodes')
        return failStage === 'barcode'
          ? new Response('{}', { status: 400 })
          : { created_object_id: '10' };
      return original(path, method, body);
    };
  }
  it('legt Produkt vor Barcode an und bucht noch keinen Bestand', async () => {
    creation();
    expect(await createProduct(input)).toMatchObject({ productId: '42' });
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(
      ['objects/products', 'objects/product_barcodes'],
    );
  });
  it('meldet bereits angelegte Produkt-ID bei Barcode-Fehler, ohne Rollback oder Wiederholung', async () => {
    creation('barcode');
    await expect(createProduct(input)).rejects.toMatchObject({
      productId: '42',
      stage: 'Barcode',
    });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2);
    await expect(createProduct(input)).rejects.toMatchObject({
      productId: '42',
      stage: 'Barcode',
    });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2);
  });
  it('behandelt unbekannten Erfolg der Produktanlage ohne Wiederholung', async () => {
    creation('product');
    await expect(createProduct(input)).rejects.toBeInstanceOf(
      PartialCreationError,
    );
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
  it('behält Produkt und Barcode bei Bildfehlern', async () => {
    creation();
    const result = await createProduct({
      ...input,
      imageUrl: 'http://127.0.0.1/private',
    });
    expect(result.warning).toContain('Bildimport fehlgeschlagen');
    expect(result.productId).toBe('42');
  });
  it('verhindert erneute Anlage inzwischen bekannter Barcodes', async () => {
    await expect(createProduct(input)).rejects.toThrow('inzwischen');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
  it('bricht bei fehlender automatisch angelegter Umrechnung vor Barcode-Anlage ab', async () => {
    creation();
    await expect(
      createProduct({ ...input, purchaseUnit: '1', factor: 500 }),
    ).rejects.toMatchObject({ productId: '42', stage: 'Mengenumrechnung' });
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(
      ['objects/products'],
    );
  });
  it('bestätigt den gespeicherten Faktor vor der Barcode-Anlage', async () => {
    creation();
    const original = handler;
    handler = (path, method, body) => {
      if (path === 'objects/quantity_unit_conversions' && method === 'GET')
        return [
          {
            id: '7',
            product_id: '42',
            from_qu_id: '1',
            to_qu_id: '2',
            factor: 1,
          },
        ];
      if (path === 'stock/products/42')
        return { ...details, product: { ...details.product, id: '42' } };
      return original(path, method, body);
    };
    await expect(
      createProduct({ ...input, purchaseUnit: '1', factor: 500 }),
    ).resolves.toMatchObject({ productId: '42' });
    expect(
      calls.find((c) => c.path === 'objects/quantity_unit_conversions/7'),
    ).toMatchObject({ method: 'PUT', body: { factor: 500 } });
  });
  it.each([0.0013333333333333, 0.0014])(
    'validates rounded creation factor %s before barcode binding',
    async (stored) => {
      creation();
      const original = handler;
      handler = (path, method, body) => {
        if (path === 'objects/quantity_unit_conversions' && method === 'GET')
          return [
            {
              id: '7',
              product_id: '42',
              from_qu_id: '1',
              to_qu_id: '2',
              factor: stored,
            },
          ];
        if (path === 'stock/products/42')
          return { ...details, qu_conversion_factor_purchase_to_stock: stored };
        return original(path, method, body);
      };
      const result = createProduct({
        ...input,
        purchaseUnit: '1',
        factor: 1 / 750,
      });
      if (stored === 0.0014) {
        await expect(result).rejects.toMatchObject({
          stage: 'Mengenumrechnung',
        });
        expect(
          calls.some(
            (c) => c.method === 'POST' && c.path === 'objects/product_barcodes',
          ),
        ).toBe(false);
      } else
        await expect(result).resolves.toMatchObject({
          productId: '42',
          master: { units: expect.any(Array), locations: expect.any(Array) },
        });
    },
  );
  it('blockiert parallele Produktanlagen für denselben Barcode', async () => {
    creation();
    const first = createProduct(input);
    await expect(createProduct(input)).rejects.toThrow('läuft bereits');
    await first;
    expect(calls.filter((c) => c.path === 'objects/products')).toHaveLength(1);
  });
});
describe('SSRF', () => {
  it.each([
    'http://images.openfoodfacts.org/a.jpg',
    'https://images.openfoodfacts.org.evil.test/a.jpg',
    'https://127.0.0.1/a.jpg',
    'https://images.openfoodfacts.org:444/a.jpg',
    'https://x@images.openfoodfacts.org/a.jpg',
    'file:///etc/passwd',
    'https://images.openfoodfacts.org/a.svg',
  ])('weist %s ab', (url) => expect(allowedImage(url)).toBe(false));
  it('erlaubt ausschließlich JPEG vom festen OFF-Host', () =>
    expect(
      allowedImage(
        'https://images.openfoodfacts.org/images/products/123/front_de.jpg',
      ),
    ).toBe(true));
  it('folgt keinen Weiterleitungen bei externen Bildern', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('redirect not allowed')),
    );
    await expect(
      importImage('1', 'https://images.openfoodfacts.org/a.jpg'),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledWith(
      'https://images.openfoodfacts.org/a.jpg',
      expect.objectContaining({ redirect: 'error' }),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('prüft Bildtyp und JPEG-Signatur vor dem Upload', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response('<svg/>', { headers: { 'Content-Type': 'image/jpeg' } }),
        ),
    );
    await expect(
      importImage('1', 'https://images.openfoodfacts.org/a.jpg'),
    ).rejects.toThrow('JPEG');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('lädt JPEG binär hoch und verknüpft den Dateinamen anschließend in Grocy', async () => {
    const fetches: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        fetches.push({ url, init });
        return fetches.length === 1
          ? new Response(new Uint8Array([255, 216, 255, 1, 255, 217]), {
              headers: { 'Content-Type': 'image/jpeg' },
            })
          : new Response(null, { status: 204 });
      }),
    );
    await importImage('42', 'https://images.openfoodfacts.org/a.jpg');
    expect(fetches).toHaveLength(3);
    expect(fetches[1].url).toContain(
      encodeURIComponent(Buffer.from('grocyflow-42.jpg').toString('base64')),
    );
    expect(fetches[1].init.body).toBeInstanceOf(Uint8Array);
    expect(JSON.parse(String(fetches[2].init.body))).toEqual({
      picture_file_name: 'grocyflow-42.jpg',
    });
    expect(new Headers(fetches[0].init.headers).has('GROCY-API-KEY')).toBe(
      false,
    );
  });
});

describe('bulk inventory', () => {
  it('loads all positive batches in one supported request, independent of product count', async () => {
    const { inventory } = await import('../src/lib/server/workflows');
    handler = (path) =>
      path === 'stock'
        ? Array.from({ length: 200 }, (_, i) => ({
            product_id: String(i),
            amount: 1,
            product: { ...details.product, id: String(i) },
          }))
        : path.startsWith('objects/stock?')
          ? [
              {
                id: '1',
                product_id: '1',
                amount: '2.5',
                location_id: '1',
                best_before_date: '2999-12-31',
              },
              {
                id: '2',
                product_id: '1',
                amount: '0',
                location_id: '1',
                best_before_date: null,
              },
            ]
          : [];
    const result = await inventory();
    expect(calls).toHaveLength(4);
    expect(
      calls.filter((c) => c.path.startsWith('objects/stock?')),
    ).toHaveLength(1);
    expect(result.batches).toHaveLength(1);
    expect(result.batches[0].amount).toBe(2.5);
    expect(calls.some((c) => c.path.endsWith('/entries'))).toBe(false);
  });
  it('keeps stock usable but reports unavailable batches without N+1 fallback', async () => {
    const { inventory } = await import('../src/lib/server/workflows');
    handler = (path) =>
      path === 'stock'
        ? [{ product_id: '1', amount: 1, product: details.product }]
        : path.startsWith('objects/stock?')
          ? new Response('{}', { status: 500 })
          : [];
    const result = await inventory();
    expect(result.stock).toHaveLength(1);
    expect(result.batches).toEqual([]);
    expect(result.batchError).toContain('Chargen');
    expect(calls).toHaveLength(4);
  });
});
