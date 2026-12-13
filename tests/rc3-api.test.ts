import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('$app/env/private', () => ({
  LOG_LEVEL: 'silent',
  GROCYFLOW_TIMEZONE: 'Europe/Berlin',
  GROCY_URL: 'http://grocy:80',
  GROCY_API_KEY: 'synthetic',
  GROCYFLOW_PASSWORD: 'synthetic',
  GROCYFLOW_SESSION_SECRET: 's'.repeat(32),
  GROCYFLOW_METADATA_SECRET: 'm'.repeat(32),
  GROCYFLOW_SHOPPING_LIST_ID: '1',
  GROCYFLOW_EXCLUSIVE_WRITER: 'true',
}));
import { rawGrocy, GrocyError } from '../src/lib/server/grocy';
afterEach(() => vi.unstubAllGlobals());
describe('read verification distinguishes transient IO from contradictory body', () => {
  it('classifies a network read failure without treating it as a write', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('synthetic network')),
    );
    await expect(
      rawGrocy('objects/quantity_unit_conversions_resolved'),
    ).rejects.toMatchObject({
      failureKind: 'transport',
      ambiguous: false,
      timedOut: false,
    });
  });
  it('keeps malformed HTTP200 JSON distinct from transient transport failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not json', { status: 200 })),
    );
    await expect(
      rawGrocy('objects/quantity_unit_conversions_resolved'),
    ).rejects.toMatchObject({
      failureKind: 'body',
      ambiguous: false,
      timedOut: false,
    });
  });
  it('classifies an upstream HTTP502 read separately', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 502 })),
    );
    await expect(
      rawGrocy('objects/quantity_unit_conversions_resolved'),
    ).rejects.toMatchObject({
      failureKind: 'http',
      status: 502,
      ambiguous: false,
    });
  });
  it('preserves the accepted response-body timeout logging classification', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new DOMException('synthetic body timeout', 'TimeoutError');
        },
      })),
    );
    try {
      await rawGrocy('stock/products/1/add', 'POST', { amount: 1 });
      throw Error('must reject');
    } catch (e) {
      expect(e).toBeInstanceOf(GrocyError);
      expect(e).toMatchObject({
        failureKind: 'body',
        timedOut: true,
        ambiguous: true,
      });
    }
  });
});
