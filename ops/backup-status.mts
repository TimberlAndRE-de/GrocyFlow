import { readFile, mkdir, rename, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { durable, syncDirectory } from './shared.mts';
export type BackupStatus = {
  lastSuccessAt?: string;
  lastSuccessId?: string;
  lastDurationMs?: number;
  lastSuccessDurationMs?: number;
  lastAttemptAt?: string;
  lastScheduledDate?: string;
  lastDeadline?: string;
  phase?: 'running' | 'success' | 'failed' | 'rejected';
  attemptStarted?: boolean;
  lastStartedAt?: string;
  failure?: string | null;
  deadlineExceeded?: boolean;
};
export async function readStatus(root: string): Promise<BackupStatus> {
  try {
    return JSON.parse(await readFile(join(root, 'status.json'), 'utf8'));
  } catch {
    return {};
  }
}
export async function updateStatus(
  root: string,
  change: Partial<BackupStatus>,
) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const lock = join(root, '.status-lock');
  let locked = false;
  for (let i = 0; i < 20; i++) {
    try {
      await mkdir(lock);
      locked = true;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  if (!locked) throw Error('Backup status locked');
  const temp = join(root, '.status-' + randomUUID());
  try {
    await durable(
      temp,
      JSON.stringify({ ...(await readStatus(root)), ...change }),
    );
    await rename(temp, join(root, 'status.json'));
    await syncDirectory(root);
  } finally {
    await unlink(temp).catch(() => {});
    await rmdir(lock);
  }
}
