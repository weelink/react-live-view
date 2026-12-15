export const timeZones = [
  {
    label: 'Amsterdam',
    value: 'Europe/Amsterdam',
  },
  {
    label: 'New York',
    value: 'America/New_York',
  },
  {
    label: 'Tokyo',
    value: 'Asia/Tokyo',
  },
] as const;

export type TimeZone = (typeof timeZones)[number]['value'];

export const DEFAULT_TIME_ZONE: TimeZone = 'Europe/Amsterdam';

export const isTimeZone = (value: string): value is TimeZone => timeZones.some((timeZone) => timeZone.value === value);
