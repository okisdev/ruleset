import type { Calendar } from './model.ts';

export const daySeconds = 86_400;
/** Monday is 0. */
export const weekday = (day: string) => (new Date(day).getUTCDay() + 6) % 7;

export function runsOn({ days, from, to, added, removed }: Calendar, day: string) {
  if (removed?.includes(day)) return false;
  return Boolean(added?.includes(day)) || (from <= day && day <= to && days[weekday(day)]);
}
