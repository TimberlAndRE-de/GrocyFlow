import { beforeEach, afterEach, it, expect, vi } from 'vitest';
const settings = vi.hoisted(() => ({
  LOG_LEVEL: 'debug',
  GROCYFLOW_PRODUCT_DIAGNOSTICS: 'false',
  GROCYFLOW_SHOPPING_LIST_ID: '',
  GROCYFLOW_METADATA_SECRET: '',
  GROCYFLOW_EXCLUSIVE_WRITER: 'false',
  GROCY_URL: 'http://grocy:80',
  GROCY_API_KEY: 'secret-key',
  GROCYFLOW_PASSWORD: 'secret-password',
  GROCYFLOW_SESSION_SECRET: 's'.repeat(32),
  GROCYFLOW_TIMEZONE: 'Europe/Berlin',
}));
vi.mock('$app/env/private', () => settings);
import {
  log,
  logLevel,
  productDiagnostic,
  withOperation,
  upstream,
  step,
  markStatus,
  routeTemplate,
} from '../src/lib/server/logging';
let lines: Record<string, unknown>[] = [];
beforeEach(() => {
  lines = [];
  settings.LOG_LEVEL = 'debug';
  settings.GROCYFLOW_PRODUCT_DIAGNOSTICS = 'false';
  for (const sink of ['log', 'error'] as const)
    vi.spyOn(console, sink).mockImplementation((line) => {
      lines.push(JSON.parse(line));
    });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}')),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('logs bounded optional failure identifiers without payloads or arbitrary classes', () => {
  log('warn', 'catalog.optional', {
    product_id: '123',
    barcode: '0000000000024',
    stage: 'image',
    failure_class: 'storage',
    payload: { secret: 'private' },
  } as never);
  expect(lines[0]).toMatchObject({
    product_id: '123',
    barcode: '0000000000024',
    stage: 'image',
    failure_class: 'storage',
  });
  expect(JSON.stringify(lines)).not.toContain('private');
  log('warn', 'catalog.optional', {
    product_id: '../secret',
    barcode: 'malicious',
    stage: 'raw-url',
    failure_class: 'private exception',
  } as never);
  expect(lines[1]).not.toHaveProperty('barcode');
  expect(lines[1]).not.toHaveProperty('stage');
  expect(lines[1]).not.toHaveProperty('failure_class');
});
it('correlates parallel calls, counts them and measures body completion', async () => {
  await withOperation('stock.refresh', async () => {
    await Promise.all([
      step('batch.load', () =>
        upstream('grocy', 'objects/stock?query[]=private', 'GET', (r) =>
          r('http://test'),
        ),
      ),
      upstream(
        'grocy',
        'stock/products/by-barcode/private-barcode',
        'GET',
        async (r) => {
          const response = await r('http://test');
          await response.json();
        },
      ),
    ]);
    markStatus(200);
  });
  const summary = lines.find((l) => l.event === 'operation.complete')!;
  expect(summary.api_calls).toBe(2);
  expect(summary.duration_ms).toBeGreaterThanOrEqual(0);
  expect(new Set(lines.map((l) => l.correlation_id)).size).toBe(1);
  expect(
    new Set(
      lines.filter((l) => l.event === 'api.request').map((l) => l.step_id),
    ).size,
  ).toBe(2);
  expect(JSON.stringify(lines)).not.toContain('private');
});
it('classifies timeout and never prints exceptions or arbitrary fields', async () => {
  vi.mocked(fetch).mockRejectedValue(
    new DOMException('secret-password', 'TimeoutError'),
  );
  await expect(
    withOperation('stock.add', () =>
      upstream('grocy', 'stock/products/1/add', 'POST', (r) =>
        r('http://private'),
      ),
    ),
  ).rejects.toThrow();
  log('error', 'request.failure', {
    route: 'http://private/secret',
    method: 'SECRET',
    step: 'private',
    ...({ password: 'secret-password' } as object),
  });
  expect(JSON.stringify(lines)).not.toMatch(
    /secret|private|password|http:\/\//,
  );
  expect(lines.some((l) => l.error_code === 'timeout')).toBe(true);
  expect(lines.at(-2)?.outcome).toBe('failure');
});
it('filters levels, defaults safely, and treats redirect as success', async () => {
  settings.LOG_LEVEL = 'invalid';
  expect(logLevel()).toBe('info');
  log('debug', 'api.request');
  expect(lines).toHaveLength(0);
  await expect(
    withOperation('auth.login', async () => {
      markStatus(303);
      throw new Error('redirect');
    }),
  ).rejects.toThrow();
  expect(lines[0].outcome).toBe('success');
  settings.LOG_LEVEL = 'error';
  log('warn', 'request.failure');
  expect(lines).toHaveLength(1);
});
it('does not let a broken log sink break a booking', async () => {
  vi.mocked(console.log).mockImplementation(() => {
    throw Error('sink');
  });
  await expect(withOperation('stock.add', async () => 42)).resolves.toBe(42);
});
it.each([
  'objects/stock?query[]=private',
  'stock/products/by-barcode/123456',
  'files/productpictures/aW1hZ2U=',
  'arbitrary/private',
])('sanitizes %s', (path) =>
  expect(routeTemplate(path)).not.toMatch(/private|123456|aW1hZ2U/),
);

it.each(['headers', 'body'])(
  'preserves timeout classification through Grocy error wrapping (%s)',
  async (scope) => {
    const { grocy } = await import('../src/lib/server/grocy');
    if (scope === 'headers')
      vi.mocked(fetch).mockRejectedValue(
        new DOMException('secret-transport-error', 'TimeoutError'),
      );
    else {
      const response = new Response('{}');
      response.json = () =>
        Promise.reject(new DOMException('secret-body-error', 'AbortError'));
      vi.mocked(fetch).mockResolvedValue(response);
    }
    await expect(
      withOperation('stock.add', () =>
        grocy('stock/products/1/add', 'POST', { private: 'secret-payload' }),
      ),
    ).rejects.toMatchObject({ ambiguous: true, timedOut: true });
    expect(lines.find((l) => l.event === 'api.request')).toMatchObject({
      outcome: 'failure',
      error_code: 'timeout',
    });
    expect(JSON.stringify(lines)).not.toContain('secret-');
  },
);

it('product diagnostics require separate opt-in and whitelist bounded fields', () => {
  productDiagnostic({ barcode: '4311501166369' });
  expect(lines).toHaveLength(0);
  settings.GROCYFLOW_PRODUCT_DIAGNOSTICS = 'true';
  productDiagnostic({
    barcode: '4311501166369',
    name: 'x'.repeat(1000),
    factor: 1,
    source: 'single-package',
    password: 'secret-password',
    authorization: 'secret-key',
    cookie: 'private',
    raw: { secret: 'hidden' },
  });
  expect(lines).toHaveLength(1);
  expect(lines[0].barcode).toBe('4311501166369');
  expect(String(lines[0].name).length).toBe(300);
  expect(JSON.stringify(lines)).not.toMatch(
    /secret-password|secret-key|private|hidden|authorization/,
  );
});
