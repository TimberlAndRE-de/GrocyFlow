import { describe, it, expect, vi } from 'vitest';
import {
  normalizeOff,
  OffClient,
  packageEvidence,
  boundedBody,
} from '../src/lib/server/catalog/off';
import { ImageStore } from '../src/lib/server/catalog/images';
describe('bounded image diagnostics', () => {
  it.each([
    [404, 'not_found'],
    [429, 'rate_limited'],
    [500, 'error'],
    [200, 'error'],
    [0, 'timeout'],
  ] as const)(
    'reports image failure %s without content',
    async (status, result) => {
      const report = vi.fn();
      const images = new ImageStore('.', async () => {
        if (!status) throw new DOMException('private', 'TimeoutError');
        return new Response('private', {
          status,
          headers: { 'content-type': 'image/png' },
        });
      });
      await expect(
        images.prepare(
          'https://images.openfoodfacts.org/images/products/synthetic.png',
          report,
        ),
      ).rejects.toThrow();
      expect(report.mock.calls).toEqual([[result, status || undefined]]);
    },
  );
});
const code = '0000000000017';
const raw = (product: Record<string, unknown>) =>
  JSON.stringify({ status: 'success', product: { code, ...product } });
describe('OFF diagnostic outcomes', () => {
  it.each([
    [200, 'found'],
    [404, 'not_found'],
    [429, 'rate_limited'],
    [500, 'error'],
    [0, 'timeout'],
  ] as const)('reports %s once', async (status, result) => {
    const report = vi.fn();
    const client = new OffClient(async () => {
      if (!status) throw new DOMException('private', 'TimeoutError');
      return new Response(raw({ product_name: 'Synthetic' }), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    });
    const request = client.lookup(code, report);
    if (status === 404) expect(await request).toBeNull();
    else if (status === 200) expect((await request)?.code).toBe(code);
    else await expect(request).rejects.toThrow();
    expect(report.mock.calls).toEqual([[result, status || undefined]]);
  });
});
describe('OFF exact package evidence', () => {
  it.each([
    ['237 ml', '237', 'ml'],
    ['3 x 200 ml', '600', 'ml'],
    ['1 kg', '1000', 'g'],
    ['0,125 l', '125', 'ml'],
  ])('%s is exact', (quantity, amount, unit) =>
    expect(packageEvidence({ quantity })).toMatchObject({ amount, unit }),
  );
  it.each([
    '500 g drained 300 g',
    '1 bottle',
    '100 ml / 100 g',
    '2 servings',
    '500',
  ])('requires clarification for %s', (quantity) =>
    expect(packageEvidence({ quantity }).amount).toBeUndefined(),
  );
  it('rejects conflicting numeric and text quantities', () =>
    expect(
      packageEvidence({
        quantity: '500 g',
        product_quantity: '600',
        product_quantity_unit: 'g',
      }).amount,
    ).toBeUndefined());
  it('does not read counters as scan counts', () => {
    const p = normalizeOff(
      code,
      raw({ product_name: 'Synthetic', quantity: '237 ml', scans_n: 999 }),
    );
    expect(p?.package.amount).toBe('237');
    expect(p).not.toHaveProperty('scans');
  });
  it('preserves leading zero barcode and exact numerical lexemes', () => {
    const result = normalizeOff(
      code,
      `{"status":"success","product":{"code":"${code}","product_quantity":0.12345678901234567890123456789,"product_quantity_unit":"g"}}`,
    );
    expect(result?.package.amount).toBe('0.12345678901234567890123456789');
    expect(result?.code).toBe(code);
  });
  it('refuses another product even with a successful status', () =>
    expect(() => normalizeOff(code, raw({ code: '9999999999999' }))).toThrow());
  it('distinguishes missing, unknown, absent and not applicable', () => {
    const p = normalizeOff(
      code,
      raw({
        brands: 'unknown',
        allergens: 'none',
        nutriscore_grade: 'not-applicable',
      }),
    )!.profile;
    expect(p.name.state).toBe('missing');
    expect(p.brands.state).toBe('unknown');
    expect(p.allergens.state).toBe('absent');
    expect(p.nutriscore.state).toBe('not_applicable');
  });
  it('optional metadata does not invalidate identity/package', () =>
    expect(
      normalizeOff(
        code,
        raw({
          product_name: 'Synthetic',
          quantity: '500 g',
          categories_tags: ['en:spaghetti'],
        }),
      )?.package.amount,
    ).toBe('500'));
  it('rejects malformed structure', () =>
    expect(() =>
      normalizeOff(code, '{"status":"success","product":[]}'),
    ).toThrow());
  it('enforces stream limits even without content-length', async () => {
    await expect(boundedBody(new Response('123456'), 5)).rejects.toThrow();
  });
  it('identifies client, pins version, prevents redirects and bounds reads to 15/minute', async () => {
    const request = vi.fn<typeof fetch>(
      async () =>
        new Response(raw({ quantity: '1 kg' }), {
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const client = new OffClient(request);
    for (let i = 0; i < 15; i++) await client.lookup(code);
    await expect(client.lookup(code)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(15);
    expect(String(request.mock.calls[0][0])).toContain('/api/v3.6/product/');
    expect(request.mock.calls[0][1]).toMatchObject({
      redirect: 'error',
      headers: { 'User-Agent': expect.stringContaining('GrocyFlow/') },
    });
  });
  it('does not issue requests for local/non-OFF codes', async () => {
    const request = vi.fn<typeof fetch>();
    expect(await new OffClient(request).lookup('synthetic-local')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
});
