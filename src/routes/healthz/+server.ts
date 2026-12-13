import { json } from '@sveltejs/kit';
import { readiness } from '#lib/server/standalone.js';
import { backupDiagnostics } from '#lib/server/backup-diagnostics.js';
export async function GET() {
  let ready = false;
  try {
    ready = await readiness();
  } catch {
    /* No internal details in health responses. */
  }
  const backup = await backupDiagnostics().catch(() => ({
    enabled: true,
    neverSucceeded: true,
    missed: true,
    failure: 'status_unavailable',
    deadlineExceeded: false,
  }));
  const backupReady =
    !backup.enabled ||
    (!backup.neverSucceeded &&
      !backup.missed &&
      !backup.failure &&
      !backup.deadlineExceeded);
  ready = ready && backupReady;
  return json(
    { ready, backupReady },
    { status: ready ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
