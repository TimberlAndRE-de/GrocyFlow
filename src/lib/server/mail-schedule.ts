import { Temporal } from '@js-temporal/polyfill';

export type MailSchedule = {
  frequency: 'immediate' | 'daily' | 'weekly';
  time: string;
  timezone: string;
  weekday: number;
};
export function validateMailSchedule(value: MailSchedule): void {
  if (
    !['immediate', 'daily', 'weekly'].includes(value.frequency) ||
    !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value.time) ||
    typeof value.timezone !== 'string' ||
    /^[+-]/.test(value.timezone) ||
    value.timezone.length > 100 ||
    !Number.isInteger(value.weekday) ||
    value.weekday < 0 ||
    value.weekday > 6
  )
    throw Error('invalid_mail_schedule');
  Temporal.Now.zonedDateTimeISO(value.timezone);
}
export function nextMailSlot(
  value: MailSchedule,
  after: number,
): { instant: string; slot: string } {
  validateMailSchedule(value);
  if (!Number.isSafeInteger(after)) throw Error('invalid_mail_time');
  const current = Temporal.Instant.fromEpochMilliseconds(
    after,
  ).toZonedDateTimeISO(value.timezone);
  if (value.frequency === 'immediate') {
    const minute = Math.floor(after / 60000) + 1;
    return {
      instant: Temporal.Instant.fromEpochMilliseconds(
        minute * 60000,
      ).toString(),
      slot: 'immediate:' + minute,
    };
  }
  let date = current.toPlainDate();
  const time = Temporal.PlainTime.from(value.time);
  for (let i = 0; i < 9; i++, date = date.add({ days: 1 })) {
    if (value.frequency === 'weekly' && date.dayOfWeek % 7 !== value.weekday)
      continue;
    const candidate = date
      .toPlainDateTime(time)
      .toZonedDateTime(value.timezone, { disambiguation: 'compatible' });
    if (candidate.epochMilliseconds > after)
      return {
        instant: candidate.toInstant().toString(),
        slot:
          value.frequency +
          ':' +
          value.timezone +
          ':' +
          date.toString() +
          ':' +
          value.time,
      };
  }
  throw Error('mail_schedule_unreachable');
}
