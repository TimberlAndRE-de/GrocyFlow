export class BackupStartRejected extends Error {
  readonly code = 'insufficient_backup_window';
  constructor() {
    super(
      'Datensicherung nicht gestartet: Das Zeitfenster vor Dockhand reicht einschließlich fünf Minuten Sicherheitspuffer nicht aus. Dockhand-Abschluss prüfen; keinen automatischen Wiederholungsversuch ausführen.',
    );
  }
}
export function backupBudget(now: number, maximum: number, deadline: number) {
  const budget = Math.min(maximum, deadline - now - 5 * 60000);
  if (budget <= 0) throw new BackupStartRejected();
  return budget;
}
const messages: Record<string, string> = {
  insufficient_backup_window: new BackupStartRejected().message,
  backup_failed:
    'Datensicherungsversuch fehlgeschlagen. Letzten verifizierten Satz erhalten und Operator-Protokoll prüfen; bei älterem Status ist ein tatsächlicher Start nicht nachgewiesen.',
  deadline_or_shutdown:
    'Begonnene Datensicherung wegen Frist oder Herunterfahren abgebrochen. Unvollständige Sätze nicht verwenden.',
  backup_worker_failed:
    'Backup-Prozess fehlgeschlagen. Operator-Protokoll und letzten verifizierten Satz prüfen.',
  missed_before_dockhand:
    'Datensicherung vor Dockhand nicht mehr möglich. Externen Abschluss und letzten verifizierten Satz prüfen.',
  interrupted_backup:
    'Eine begonnene Datensicherung wurde unterbrochen. Spuren erhalten und Operator-Protokoll prüfen.',
  missed_backup:
    'Geplante Datensicherung verpasst. Letzten verifizierten Satz und Zeitplanung prüfen.',
};
export function backupFailureCode(value: unknown) {
  return typeof value === 'string' && Object.hasOwn(messages, value)
    ? value
    : 'backup_failed';
}
export function backupFailureText(value: unknown) {
  return value ? messages[backupFailureCode(value)] : '';
}
