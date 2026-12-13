const zone = 'Europe/Berlin';
const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export function localStamp(at: number) {
  return formatter.format(new Date(at));
}
export function localDate(at: number) {
  return localStamp(at).slice(0, 10);
}
export function validateTime(time: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw Error('Invalid backup time');
  return time;
}
export function addDay(date: string, days: number) {
  return new Date(Date.parse(date + 'T12:00:00Z') + days * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function scheduledAt(date: string, time: string) {
  validateTime(time);
  // Validate both modern Berlin offsets; first match selects the first repeated
  // wall-clock time in autumn. Fall back for gaps or different timezone rules.
  const wall = Date.parse(date + 'T' + time + ':00Z');
  const matches = [wall - 2 * 3600000, wall - 3600000].filter(
    (at) => localStamp(at) === date + ' ' + time,
  );
  if (matches.length) return Math.min(...matches);
  const midnight = Date.parse(date + 'T00:00:00Z');
  for (
    let at = midnight - 3 * 3600000;
    at < midnight + 27 * 3600000;
    at += 60000
  ) {
    const stamp = localStamp(at);
    if (stamp.slice(0, 10) === date && stamp.slice(-5) >= time) return at;
  }
  throw Error('No local backup time');
}
export function nextBackup(now: number, time = '23:30') {
  const date = localDate(now),
    at = scheduledAt(date, time);
  return {
    date: at > now ? date : addDay(date, 1),
    at: at > now ? at : scheduledAt(addDay(date, 1), time),
  };
}
export function latestBackupDue(now: number, time = '23:30') {
  const date = localDate(now),
    at = scheduledAt(date, time);
  return {
    date: at <= now ? date : addDay(date, -1),
    at: at <= now ? at : scheduledAt(addDay(date, -1), time),
  };
}
export function dockhandDeadline(date: string, time = '23:30') {
  return scheduledAt(time < '00:30' ? date : addDay(date, 1), '00:30');
}
