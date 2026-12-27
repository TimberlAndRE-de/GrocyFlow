export type PersonalSettings = {
  theme: 'system' | 'light' | 'dark';
  sound: boolean;
  vibration: boolean;
  sort: 'name-asc' | 'name-desc' | 'date-asc' | 'date-desc';
  exhausted: boolean;
  shoppingCompleted: boolean;
  stockChanged: boolean;
  delivery: {
    emailOptIn: boolean;
    frequency: 'immediate' | 'daily' | 'weekly';
    time: string;
    timezone: string;
    weekday: number;
  };
};
export const personalDefaults = (
  timezone = 'Europe/Berlin',
): PersonalSettings => ({
  theme: 'system',
  sound: true,
  vibration: true,
  sort: 'name-asc',
  exhausted: false,
  shoppingCompleted: false,
  stockChanged: false,
  delivery: {
    emailOptIn: false,
    frequency: 'daily',
    time: '08:00',
    timezone,
    weekday: 1,
  },
});
export function validatePersonal(
  value: unknown,
): asserts value is PersonalSettings {
  if (!value || typeof value !== 'object') throw Error('Invalid settings');
  const v = value as PersonalSettings;
  if (
    !['system', 'light', 'dark'].includes(v.theme) ||
    !['name-asc', 'name-desc', 'date-asc', 'date-desc'].includes(v.sort) ||
    [
      'sound',
      'vibration',
      'exhausted',
      'shoppingCompleted',
      'stockChanged',
    ].some(
      (k) => typeof (v as unknown as Record<string, unknown>)[k] !== 'boolean',
    ) ||
    !v.delivery ||
    typeof v.delivery.emailOptIn !== 'boolean' ||
    !['immediate', 'daily', 'weekly'].includes(v.delivery.frequency) ||
    !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v.delivery.time) ||
    !Number.isInteger(v.delivery.weekday) ||
    v.delivery.weekday < 0 ||
    v.delivery.weekday > 6 ||
    typeof v.delivery.timezone !== 'string' ||
    v.delivery.timezone.length > 100 ||
    Object.keys(v.delivery).some(
      (k) =>
        !['emailOptIn', 'frequency', 'time', 'timezone', 'weekday'].includes(k),
    )
  )
    throw Error('Invalid settings');
  new Intl.DateTimeFormat('de', { timeZone: v.delivery.timezone }).format();
}
