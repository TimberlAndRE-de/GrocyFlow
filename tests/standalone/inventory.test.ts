import { describe, it, expect, vi } from 'vitest';
vi.mock('$app/env/private', () => ({ LOG_LEVEL: 'debug' }));
import {
  normalizeCommand,
  prepareDraft,
  requestHash,
} from '../../src/lib/server/inventory/contract';
import { inventoryTiming } from '../../src/lib/server/inventory/services';
const base = {
  protocol: 1,
  commandId: '00000000-0000-4000-8000-000000000001',
  epoch: '00000000-0000-4000-8000-000000000002',
  action: 'inventory.consume',
  payload: {
    target: { kind: 'product', productId: '1', amount: '0.5000', unitId: '1' },
  },
};
describe('M2 command boundary', () => {
  it('normalizes exact values and object key ordering before hashing', () => {
    const one = normalizeCommand(base),
      two = normalizeCommand({
        payload: {
          target: {
            unitId: '1',
            amount: '0.5',
            productId: '1',
            kind: 'product',
          },
        },
        epoch: base.epoch,
        commandId: base.commandId,
        action: base.action,
        protocol: 1,
      });
    expect(requestHash(one)).toBe(requestHash(two));
    expect(
      requestHash(
        normalizeCommand({
          ...base,
          commandId: '00000000-0000-4000-8000-000000000003',
        }),
      ),
    ).not.toBe(requestHash(one));
  });
  it.each([
    NaN,
    Infinity,
    -1,
    0.5,
    'NaN',
    '-1',
    '1e3',
    '0',
    '0.0000000000000000000000000000001',
  ])('rejects invalid amount %s', (amount) => {
    expect(() =>
      normalizeCommand({
        ...base,
        payload: { target: { ...base.payload.target, amount } },
      }),
    ).toThrow();
  });
  it('rejects unsupported protocol, IDs, extra fields and nonconfirmed evidence', () => {
    for (const value of [
      { ...base, protocol: 2 },
      { ...base, commandId: 'not-a-uuid' },
      { ...base, password: 'secret' },
      {
        ...base,
        payload: { target: { ...base.payload.target, productId: '01' } },
      },
    ])
      expect(() => normalizeCommand(value)).toThrow();
    expect(() =>
      prepareDraft({
        name: 'Draft',
        stockUnitId: '1',
        packageUnitId: '1',
        locationId: '1',
        packageAmount: '750',
        ownerConfirmed: false,
      }),
    ).toThrow();
  });
  it('logs only allowlisted timing fields and static phases', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      inventoryTiming({
        phase: 'command',
        durationMs: 2,
        outcome: 'success',
        sqlRoundTrips: 21,
        durableCommits: 1,
        ...{
          barcode: 'private-code',
          password: 'credential',
          name: 'household product',
        },
      });
      const line = String(spy.mock.calls[0][0]);
      expect(line).not.toContain('private-code');
      expect(line).not.toContain('credential');
      expect(line).not.toContain('household product');
      expect(JSON.parse(line)).toMatchObject({
        event: 'database.timing',
        step: 'database.command',
        sql_round_trips: 21,
        durable_commits: 1,
      });
    } finally {
      spy.mockRestore();
    }
  });
});
