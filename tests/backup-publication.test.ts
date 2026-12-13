import { describe, it, expect, vi } from 'vitest';
import { finishPublishedBackup } from '../ops/backup.mts';
import type { Manifest } from '../ops/shared.mts';
const manifest: Manifest = {
  version: 1,
  id: 'completed',
  schema: 4,
  purpose: 'nightly',
  createdAt: '2026-12-13T22:30:01Z',
  snapshotStartedAt: '2026-12-13T22:30:00Z',
  images: [],
  files: [],
};
describe('published recovery set is independent of housekeeping', () => {
  it('status failure cannot reject a completed recovery set', async () => {
    const retention = vi.fn(async () => {});
    const result = await finishPublishedBackup(
      { version: 1, host: 'db-m5', database: 'grocyflow' },
      '/nonexistent-fixture',
      manifest,
      12,
      {
        status: vi.fn(async () => {
          throw Error('disk full');
        }),
        retention,
      },
    );
    expect(result).toEqual({ published: true, warning: true });
    expect(retention).toHaveBeenCalled();
  });
  it('retention failure preserves the successful publication and recorded ID', async () => {
    const status = vi.fn(async () => {});
    const result = await finishPublishedBackup(
      { version: 1, host: 'db-m5', database: 'grocyflow' },
      '/nonexistent-fixture',
      manifest,
      12,
      {
        status,
        retention: vi.fn(async () => {
          throw Error('unlink failed');
        }),
      },
    );
    expect(result.published).toBe(true);
    expect(status).toHaveBeenCalledWith(
      '/nonexistent-fixture',
      expect.objectContaining({
        phase: 'success',
        lastSuccessId: 'completed',
        failure: null,
      }),
    );
  });
  it('maintenance sets never trigger nightly deletion', async () => {
    const retention = vi.fn(async () => {});
    await finishPublishedBackup(
      { version: 1, host: 'db-m5', database: 'grocyflow' },
      '/nonexistent-fixture',
      { ...manifest, purpose: 'maintenance' },
      12,
      { status: vi.fn(async () => {}), retention },
    );
    expect(retention).not.toHaveBeenCalled();
  });
});
