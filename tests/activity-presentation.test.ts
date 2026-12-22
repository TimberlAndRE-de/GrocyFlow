import { describe, expect, it } from 'vitest';
import {
  activityAvatar,
  activitySummary,
  activityValue,
} from '../src/lib/activity-presentation';
import type { ActivityEntry } from '../src/lib/activity-types';

const entry: ActivityEntry = {
  id: '1',
  source: 'event',
  action: 'inventory.consume',
  actorId: 'user-a',
  actorName: 'Nora Test',
  actorKind: 'user',
  occurredAt: '2026-12-22T12:00:00Z',
  changeCount: 1,
  changes: [
    {
      id: '2',
      objectType: 'inventory_movements',
      objectName: 'Reis',
      before: null,
      after: {
        delta: '-125.250000000000000001',
        unit: 'Gramm',
        location: 'Vorrat',
      },
    },
  ],
};
describe('household journal presentation', () => {
  it('keeps decimal precision and never invents stock from a movement', () => {
    const p = activitySummary(entry);
    expect(p.quantity).toBe('−125,250000000000000001 Gramm');
    expect(p.summary).toBe('Lagerort: Vorrat');
    expect(p.summary).not.toContain('Bestand');
  });
  it('marks incomplete movement previews instead of claiming a group total', () => {
    expect(activitySummary({ ...entry, changeCount: 7 }).summary).toContain(
      'Teilbewegung',
    );
  });
  it('labels recorded batch values explicitly as a batch, never total stock', () => {
    const p = activitySummary({
      ...entry,
      changeCount: 2,
      changes: [
        ...entry.changes,
        {
          id: '3',
          objectType: 'stock_batches',
          objectName: 'Reis',
          before: { remaining: '125.25' },
          after: { remaining: '0', unit: 'Gramm' },
        },
      ],
    });
    expect(p.summary).toBe('Chargenbestand: 125,25 → 0 Gramm');
  });
  it('identifies legacy uncertainty without claiming an original product name', () => {
    const p = activitySummary({
      ...entry,
      source: 'legacy',
      changes: [
        {
          ...entry.changes[0],
          objectName: 'Reis (Bezeichnung bei Historienübernahme)',
        },
      ],
    });
    expect(p.title).toBe('Reis');
    expect(p.summary).toContain('nicht erfasst');
  });
  it('keeps identity color stable across display name changes', () => {
    expect(activityAvatar(entry).color).toBe(
      activityAvatar({ ...entry, actorName: 'Neuer Anzeigename' }).color,
    );
    expect(activityAvatar(entry).initials).toBe('NT');
    expect(
      activityAvatar({ ...entry, actorKind: 'legacy', actorId: null }).initials,
    ).toBe('?');
  });
  it('translates enums and distinguishes unknown from a recorded false value', () => {
    expect(activityValue('free')).toBe('Freier Einkaufsartikel');
    expect(activityValue({ state: 'missing' })).toBe('Nicht erfasst');
    expect(activityValue(null)).toBe('Nicht erfasst');
    expect(activityValue(false)).toBe('Nein');
  });
});
