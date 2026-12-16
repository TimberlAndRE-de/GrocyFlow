import { describe, it, expect } from 'vitest';
import { cameraCrop } from '../src/lib/camera-crop';
import {
  expiredBatch,
  summarizeBatches,
  planningDay,
} from '../src/lib/server/stock-availability';
import { householdDay } from '../src/lib/household-day';
import { afterStock } from '../src/lib/server/shopping/domain';
import { Quantity as Q } from '../src/lib/standalone/quantity';
import {
  backupBudget,
  BackupStartRejected,
  backupFailureText,
} from '../src/lib/backup-window';
import {
  dockhandDeadline,
  localDate,
  localStamp,
} from '../src/lib/backup-schedule';
import type { Session } from '../src/lib/server/inventory/commands';
describe('visible cover camera region', () => {
  it.each([
    [1080, 1920, 360, 202.5],
    [1920, 1080, 960, 540],
    [640, 480, 320, 180],
    [720, 1280, 320, 180],
  ])(
    'maps %s×%s into the visible viewport %s×%s without stretching',
    (w, h, vw, vh) => {
      const r = cameraCrop(w, h, vw, vh)!;
      const scale = Math.max(vw / w, vh / h);
      expect(r.width * scale).toBeCloseTo(vw * 0.7);
      expect(r.height * scale).toBeCloseTo(vh * 0.4);
      expect(r.x + r.width / 2).toBeCloseTo(w / 2);
      expect(r.y + r.height / 2).toBeCloseTo(h / 2);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(w);
      expect(r.y + r.height).toBeLessThanOrEqual(h);
    },
  );
  it('refuses unavailable camera/layout dimensions', () => {
    expect(cameraCrop(0, 480, 300, 200)).toBeNull();
    expect(cameraCrop(640, NaN, 300, 200)).toBeNull();
  });
});
describe('one exact planning classification', () => {
  it.each(['best_before', 'use_by'])(
    'keeps today and future %s available, excludes yesterday',
    (kind) => {
      expect(expiredBatch('2026-12-15', kind, '2026-12-16')).toBe(true);
      expect(expiredBatch('2026-12-16', kind, '2026-12-16')).toBe(false);
      expect(expiredBatch('2026-12-17', kind, '2026-12-16')).toBe(false);
    },
  );
  it('keeps missing, unknown dates and sentinel available', () => {
    expect(expiredBatch(null, 'best_before', '2026-12-16')).toBe(false);
    expect(expiredBatch('2000-01-01', 'unknown', '2026-12-16')).toBe(false);
    expect(expiredBatch('2999-12-31', 'use_by', '2026-12-16')).toBe(false);
  });
  it('preserves physical zero and decimal sums exactly', () => {
    const totals = summarizeBatches(
      [
        {
          product_id: '1',
          remaining: '0.1',
          due_date: '2026-12-15',
          date_kind: 'best_before',
        },
        {
          product_id: '1',
          remaining: '0.2',
          due_date: '2026-12-16',
          date_kind: 'use_by',
        },
        {
          product_id: '1',
          remaining: '0',
          due_date: null,
          date_kind: 'unknown',
        },
      ],
      '2026-12-16',
    ).get('1')!;
    expect(totals.amount.toDecimal()).toBe('0.3');
    expect(totals.available.toDecimal()).toBe('0.2');
    expect(totals.expired.toDecimal()).toBe('0.1');
    expect(
      summarizeBatches(
        [
          {
            product_id: '2',
            remaining: '0',
            due_date: null,
            date_kind: 'unknown',
          },
        ],
        '2026-12-16',
      ).has('2'),
    ).toBe(false);
  });
  it('never subtracts expired consumption from availability or fulfills demand with expired purchases', () => {
    const state = {
      id: '1',
      name: 'Toastbrot',
      version: '1',
      unit: { id: '1', name: 'g', dimension: 'mass' as const },
      minimum: Q.decimal('500').toJSON(),
      physical: Q.decimal('500').toJSON(),
      available: Q.decimal('250').toJSON(),
      expired: Q.decimal('250').toJSON(),
      automatic: Q.decimal('250').toJSON(),
      status: 'ok' as const,
      incompatibleProducts: [],
    };
    const consumed = afterStock(state, Q.decimal('250'), true, new Q(0n));
    expect(Q.fromJSON(consumed.available!).toDecimal()).toBe('250');
    expect(Q.fromJSON(consumed.physical!).toDecimal()).toBe('250');
    expect(Q.fromJSON(consumed.expired!).toDecimal()).toBe('0');
    const bought = afterStock(state, Q.decimal('250'), false, new Q(0n));
    expect(Q.fromJSON(bought.automatic!).toDecimal()).toBe('250');
    expect(Q.fromJSON(bought.expired!).toDecimal()).toBe('500');
  });
  it.each([
    '2026-03-28T23:00:00Z',
    '2026-10-24T22:00:00Z',
    '2026-12-15T23:00:00Z',
  ])('uses local midnight across DST: %s', (stamp) => {
    const at = Date.parse(stamp);
    expect(householdDay(at, 'Europe/Berlin')).not.toBe(
      householdDay(at - 1, 'Europe/Berlin'),
    );
  });
  it('freezes the operation day after the first planning read', () => {
    let count = 0;
    const s = {
      getPlanningDay: () => (++count === 1 ? '2026-12-16' : '2026-12-17'),
    } as Session;
    expect(planningDay(s)).toBe('2026-12-16');
    expect(planningDay(s)).toBe('2026-12-16');
    expect(count).toBe(1);
  });
});
describe('Dockhand start rejection, never an unsafe retry', () => {
  const at = (time: string) => Date.parse('2026-12-15T' + time + 'Z');
  const deadline = at('23:30:00');
  it('allows only the remaining positive budget before local 00:25', () => {
    expect(backupBudget(at('23:24:59.999'), 45 * 60000, deadline)).toBe(1);
  });
  it.each(['23:25:00', '23:25:21', '23:29:59', '23:30:00', '23:31:00'])(
    'rejects %s against the existing deadline with a specific safe code',
    (time) => {
      try {
        backupBudget(at(time), 45 * 60000, deadline);
        throw Error('must reject');
      } catch (e) {
        expect(e).toBeInstanceOf(BackupStartRejected);
        expect((e as BackupStartRejected).code).toBe(
          'insufficient_backup_window',
        );
      }
    },
  );
  it('a fresh manual attempt after Dockhand completion uses the next deadline, not the failed old one', () => {
    const now = at('23:45:00');
    const next = dockhandDeadline(localDate(now), localStamp(now).slice(-5));
    expect(backupBudget(now, 45 * 60000, next)).toBe(45 * 60000);
  });
  it('never displays unknown exception payloads', () => {
    expect(backupFailureText('postgres://private-password')).not.toContain(
      'private-password',
    );
    expect(backupFailureText('insufficient_backup_window')).toContain(
      'nicht gestartet',
    );
    expect(backupFailureText('backup_failed')).toContain(
      'Start nicht nachgewiesen',
    );
  });
});
