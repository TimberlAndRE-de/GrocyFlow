export function householdDay(now: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function untilNextDay(now: number, timeZone: string): number {
  const day = householdDay(now, timeZone);
  let lo = now,
    hi = now + 36 * 3600000;
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if (householdDay(mid, timeZone) === day) lo = mid;
    else hi = mid;
  }
  return Math.max(1000, hi - now + 100);
}
