import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readStatus, updateStatus } from './backup-status.mts';
import { reconcilePublished } from './backup.mts';
import { readConfig } from './shared.mts';
import {
  nextBackup,
  latestBackupDue,
  dockhandDeadline,
  validateTime,
} from '../src/lib/backup-schedule.ts';
const root = process.env.GF_BACKUP_ROOT || '/backups',
  time = validateTime(process.env.GF_BACKUP_TIME || '23:30');
let stopped = false,
  timer: ReturnType<typeof setTimeout>,
  running: ReturnType<typeof spawn> | undefined;
export function stopScheduler() {
  stopped = true;
  clearTimeout(timer);
  running?.kill('SIGTERM');
}
export async function startScheduler() {
  await reconcilePublished(
    await readConfig(
      process.env.GF_BACKUP_CONFIG_FILE || '/run/secrets/backup.json',
    ),
    root,
  );
  const schedule = () => {
    if (stopped) return;
    const next = nextBackup(Date.now(), time);
    timer = setTimeout(
      () => {
        void attempt(next.date).catch(() =>
          console.error('{"event":"backup.scheduler_failure"}'),
        );
      },
      Math.max(1, next.at - Date.now()),
    );
  };
  const attempt = async (date: string) => {
    if (stopped) return;
    const status = await readStatus(root);
    if (status.lastScheduledDate === date) {
      schedule();
      return;
    }
    const deadline = dockhandDeadline(date, time),
      budget = Number(process.env.GF_BACKUP_MAX_MINUTES || 45) * 60000;
    if (!Number.isFinite(budget) || budget < 60000 || budget > 55 * 60000)
      throw Error('Backup budget must be 1–55 minutes');
    const allowed = Math.min(budget, deadline - Date.now() - 5 * 60000);
    if (allowed <= 0) {
      await updateStatus(root, {
        lastScheduledDate: date,
        lastAttemptAt: new Date().toISOString(),
        phase: 'rejected',
        attemptStarted: false,
        failure: 'insufficient_backup_window',
        lastDeadline: new Date(deadline).toISOString(),
        deadlineExceeded: true,
      });
      console.error(
        JSON.stringify({ event: 'backup.missed', deadlineExceeded: true }),
      );
      schedule();
      return;
    }
    running = spawn(process.execPath, ['ops/backup-worker.mts'], {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: {
        PATH: process.env.PATH,
        GF_BACKUP_CONFIG_FILE:
          process.env.GF_BACKUP_CONFIG_FILE || '/run/secrets/backup.json',
        GF_BACKUP_ROOT: root,
        GF_IMAGE_DIR: process.env.GF_IMAGE_DIR || '/data/images',
        GF_BACKUP_SCHEDULED_DATE: date,
        GF_BACKUP_DEADLINE: new Date(deadline).toISOString(),
        GF_BACKUP_MAX_MINUTES: String(budget / 60000),
      },
    });
    const child = running;
    const workerStarted = performance.now();
    let force: ReturnType<typeof setTimeout> | undefined;
    const timeout = setTimeout(() => {
      console.error('{"event":"backup.timeout"}');
      child.kill('SIGTERM');
      force = setTimeout(() => child.kill('SIGKILL'), 5000);
    }, allowed);
    try {
      const [code] = await once(child, 'exit');
      if (code !== 0 && code !== 2 && code !== 3) {
        await updateStatus(root, {
          phase: 'failed',
          lastScheduledDate: date,
          lastDeadline: new Date(deadline).toISOString(),
          failure: 'backup_worker_failed',
          lastDurationMs: performance.now() - workerStarted,
          deadlineExceeded: Date.now() > deadline,
        });
        console.error(
          JSON.stringify({
            event: 'backup.failure',
            deadlineExceeded: Date.now() > deadline,
          }),
        );
      }
    } finally {
      clearTimeout(timeout);
      clearTimeout(force);
      running = undefined;
      schedule();
    }
  };
  const last = await readStatus(root),
    due = latestBackupDue(Date.now(), time);
  if (last.phase === 'running') {
    await updateStatus(root, {
      phase: 'failed',
      failure: 'interrupted_backup',
    });
    console.error('{"event":"backup.interrupted"}');
  }
  if (
    last.lastScheduledDate !== due.date &&
    Date.now() < dockhandDeadline(due.date, time)
  )
    await attempt(due.date);
  else {
    if (
      !last.lastSuccessAt ||
      (Date.now() > dockhandDeadline(due.date, time) &&
        (!last.lastSuccessAt || Date.parse(last.lastSuccessAt) < due.at))
    ) {
      console.error(
        JSON.stringify({
          event: 'backup.missed',
          lastSuccessAt: last.lastSuccessAt ?? null,
        }),
      );
      await updateStatus(root, {
        phase: 'failed',
        failure: 'missed_backup',
        deadlineExceeded: true,
      });
    }
    schedule();
  }
}
