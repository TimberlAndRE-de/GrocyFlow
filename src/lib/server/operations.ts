import { randomUUID } from 'node:crypto';
// Single Node process: claim before starting a write, retain uncertain outcomes, never replay.
export class OperationGuard {
  private records = new Map<
    string,
    { session: string; until: number; used: boolean }
  >();
  issue(session: string, now = Date.now()) {
    for (const [id, record] of this.records)
      if (record.until < now) this.records.delete(id);
    if (this.records.size >= 10000)
      throw new Error('Zu viele Vorgänge. Bitte später versuchen.');
    const id = randomUUID();
    this.records.set(id, { session, until: now + 30 * 60 * 1000, used: false });
    return id;
  }
  claim(id: string, session: string, now = Date.now()) {
    const r = this.records.get(id);
    if (!r || r.session !== session || r.used || r.until < now)
      throw new Error(
        'Vorgang bereits verarbeitet oder abgelaufen. Bestand prüfen und neu scannen.',
      );
    r.used = true;
  }
}
export const operations = new OperationGuard();
