import * as env from '$app/env/private';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { latestBackupDue, dockhandDeadline } from '../backup-schedule';
export async function backupDiagnostics() {
  const enabled = env.GF_BACKUP_ENABLED === 'true',
    time = env.GF_BACKUP_TIME || '23:30';
  let state: Record<string, unknown> = {};
  try {
    const raw = await readFile(
      join(env.GF_BACKUP_ROOT || '/backups', 'status.json'),
      'utf8',
    );
    if (raw.length <= 65536) state = JSON.parse(raw);
  } catch {
    /* Missing status is reported explicitly. */
  }
  const due = latestBackupDue(Date.now(), time),
    missed =
      enabled &&
      Date.now() > dockhandDeadline(due.date, time) &&
      (!state.lastSuccessAt ||
        Date.parse(String(state.lastSuccessAt)) < due.at);
  const data: Record<string, unknown> = {
    enabled,
    time,
    timeZone: 'Europe/Berlin',
    dockhandTime: '00:30',
    missed,
    neverSucceeded: !state.lastSuccessAt,
  };
  for (const key of [
    'lastSuccessAt',
    'lastSuccessDurationMs',
    'lastAttemptAt',
    'lastDurationMs',
    'lastScheduledDate',
    'lastDeadline',
    'phase',
    'failure',
    'deadlineExceeded',
  ]) {
    const value = state[key];
    if (
      (typeof value === 'string' && value.length <= 100) ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      typeof value === 'boolean' ||
      value === null
    )
      data[key] = value;
  }
  data.deadlineExceeded = missed || state.deadlineExceeded === true;
  return data;
}
