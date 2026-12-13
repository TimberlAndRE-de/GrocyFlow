import { describe, it, expect } from 'vitest';
import {
  nextBackup,
  scheduledAt,
  dockhandDeadline,
  latestBackupDue,
  validateTime,
} from '../src/lib/backup-schedule';
describe('Berlin nightly backup coordination', () => {
  it('defaults to 23:30 Berlin in winter and 00:30 next-day Dockhand deadline', () => {
    const next = nextBackup(Date.parse('2026-12-13T20:00:00Z'));
    expect(new Date(next.at).toISOString()).toBe('2026-12-13T22:30:00.000Z');
    expect(new Date(dockhandDeadline(next.date)).toISOString()).toBe(
      '2026-12-13T23:30:00.000Z',
    );
  });
  it('uses summer offset automatically', () =>
    expect(
      new Date(nextBackup(Date.parse('2026-07-01T10:00:00Z')).at).toISOString(),
    ).toBe('2026-07-01T21:30:00.000Z'));
  it('preserves the owner-approved 25h autumn interval at exactly 23:30 local', () => {
    expect(
      scheduledAt('2026-10-25', '23:30') - scheduledAt('2026-10-24', '23:30'),
    ).toBe(25 * 3600000);
  });
  it('spring interval is 23h', () =>
    expect(
      scheduledAt('2026-03-29', '23:30') - scheduledAt('2026-03-28', '23:30'),
    ).toBe(23 * 3600000));
  it('supports configurable earlier backup time', () =>
    expect(
      new Date(
        nextBackup(Date.parse('2026-12-13T20:00:00Z'), '22:15').at,
      ).toISOString(),
    ).toBe('2026-12-13T21:15:00.000Z'));
  it('does not schedule the same past wall-clock event again', () =>
    expect(nextBackup(Date.parse('2026-12-13T22:31:00Z')).date).toBe(
      '2026-12-14',
    ));
  it('finds a missed event after midnight for deadline reporting', () =>
    expect(latestBackupDue(Date.parse('2026-12-14T00:00:00Z')).date).toBe(
      '2026-12-13',
    ));
  it('nonexistent configured spring time runs at first available later local minute', () =>
    expect(new Date(scheduledAt('2026-03-29', '02:30')).toISOString()).toBe(
      '2026-03-29T01:00:00.000Z',
    ));
  it.each(['24:00', '23:60', '1:30', '23:30:00', '../23:30'])(
    'rejects invalid time %s',
    (time) => expect(() => validateTime(time)).toThrow(),
  );
});
