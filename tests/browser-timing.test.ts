import { it, expect, vi, afterEach } from 'vitest';
import {
  browserOperation,
  browserRequestTiming,
  browserFailed,
} from '../src/lib/browser-timing';
afterEach(() => vi.restoreAllMocks());
it('marks handled failed requests as failed browser operations without logging inputs', async () => {
  const output = vi.spyOn(console, 'debug').mockImplementation(() => {});
  await browserOperation('product.create', true, async () => {
    browserRequestTiming(
      'product.create',
      performance.now(),
      400,
      'private-secret-header',
      true,
      'failure',
    );
    return { handled: true };
  });
  const records = output.mock.calls.map((c) => JSON.parse(c[0]));
  expect(records.map((r) => r.outcome)).toEqual(['failure', 'failure']);
  expect(records.every((r) => r.measurement === 'browser')).toBe(true);
  expect(JSON.stringify(records)).not.toContain('private-secret');
});
it('marks local workflow validation failure and correlates valid server UUIDs', async () => {
  const output = vi.spyOn(console, 'debug').mockImplementation(() => {});
  const id = crypto.randomUUID();
  await browserOperation('product.create', true, async () => {
    browserRequestTiming(
      'barcode.lookup',
      performance.now(),
      200,
      id,
      true,
      'success',
    );
    browserFailed();
  });
  expect(JSON.parse(output.mock.calls.at(-1)![0])).toMatchObject({
    outcome: 'failure',
    correlation_ids: [id],
  });
});
it('disabled diagnostics and a broken console never change booking results', async () => {
  const output = vi.spyOn(console, 'debug').mockImplementation(() => {
    throw Error('sink');
  });
  await expect(
    browserOperation('stock.add', false, async () => 42),
  ).resolves.toBe(42);
  expect(output).not.toHaveBeenCalled();
  await expect(
    browserOperation('stock.add', true, async () => 42),
  ).resolves.toBe(42);
});
