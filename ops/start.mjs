import { readFile } from 'node:fs/promises';
let stopBackup = () => {};
process.once('SIGTERM', () => stopBackup());
process.once('SIGINT', () => stopBackup());
const file = process.env.GF_RUNTIME_CONFIG_FILE;
if (file) {
  const allowed = [
    'GF_DATABASE_URL',
    'GF_IMAGE_DIR',
    'GROCYFLOW_PASSWORD',
    'GROCYFLOW_SESSION_SECRET',
  ];
  const config = JSON.parse(await readFile(file, 'utf8'));
  if (
    !config ||
    typeof config !== 'object' ||
    Array.isArray(config) ||
    Object.keys(config).some((k) => !allowed.includes(k)) ||
    allowed.some((k) => typeof config[k] !== 'string' || !config[k])
  )
    throw Error('Invalid runtime secret configuration');
  for (const key of allowed) process.env[key] = config[key];
}
await import('../build/index.js');
if (process.env.GF_BACKUP_ENABLED === 'true') {
  const scheduler = await import('./scheduler.mts');
  stopBackup = () => scheduler.stopScheduler();
  void scheduler
    .startScheduler()
    .catch(() => console.error('{"event":"backup.scheduler_failure"}'));
}
