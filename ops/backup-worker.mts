import { readConfig, backupAbort } from './shared.mts';
import { backup, BackupBusy } from './backup.mts';
import { BackupStartRejected } from '../src/lib/backup-window.ts';
const c = await readConfig(
  process.env.GF_BACKUP_CONFIG_FILE || '/run/secrets/backup.json',
);
process.once('SIGTERM', () => backupAbort.abort());
try {
  const result = await backup(
    c,
    process.env.GF_BACKUP_ROOT || '/backups',
    process.env.GF_IMAGE_DIR || '/data/images',
    {
      scheduledDate: process.env.GF_BACKUP_SCHEDULED_DATE,
      deadline: process.env.GF_BACKUP_DEADLINE,
    },
  );
  console.log(
    JSON.stringify({ event: 'backup.complete', completed: true, result }),
  );
} catch (e) {
  if (e instanceof BackupBusy) {
    console.error('{"event":"backup.overlap"}');
    process.exitCode = 2;
  } else if (e instanceof BackupStartRejected) {
    console.error(
      JSON.stringify({
        event: 'backup.rejected',
        code: e.code,
        message: e.message,
        attemptStarted: false,
      }),
    );
    process.exitCode = 3;
  } else {
    console.error(
      JSON.stringify({ event: 'backup.failure', completed: false }),
    );
    process.exitCode = 1;
  }
}
