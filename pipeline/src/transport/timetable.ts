import { serviceDay } from '../service-day.ts';
import { daySeconds, runsOn } from './calendar.ts';
import { type Headway, type Pattern, type Timetable, type TimetableEntry, type Trip, tripKey } from './model.ts';

/** A timetable, or the part of one that a file has, with the patterns it refers to. */
export class Book {
  readonly table: Timetable;
  readonly pattern: (id: string) => Pattern | undefined;
  private readonly lists: Map<string, Trip[]>;
  private readonly ran = new Map<string, boolean[]>();
  /** How many midnights its longest trip passes. */
  readonly nights: number;

  constructor(table: Timetable, common: (id: string) => Pattern | undefined = () => undefined) {
    const own = new Map((table.patterns ?? []).map((pattern) => [pattern.id, pattern]));
    this.table = table;
    this.pattern = (id) => own.get(id) ?? common(id);
    this.lists = Map.groupBy(table.trips, ([, pattern]) => pattern);
    const last = table.trips.reduce(
      (most, [, , , profile, start]) => Math.max(most, start + table.profiles[profile].at(-1)!),
      0,
    );
    this.nights = Math.floor(last / daySeconds);
  }
  /** Which of the calendars run on a day. */
  active(day: string) {
    let list = this.ran.get(day);
    if (!list) {
      list = this.table.calendars.map((calendar) => runsOn(calendar, day));
      this.ran.set(day, list);
    }
    return list;
  }
  patterns = () => [...this.lists.keys()].flatMap((id) => this.pattern(id) ?? []);
  tripsOf = (pattern: string) => this.lists.get(pattern) ?? [];
  /** Arrivals and departures of a trip in seconds of its service day. */
  times = ([, , , profile, start]: Trip) => this.table.profiles[profile].map((time) => start + time);
}

/** The days before and after a date whose trips can still or already run within some seconds of it. */
export const offsetsFor = (nights: number, until: number) =>
  Array.from({ length: nights + 1 + Math.max(0, Math.ceil(until / daySeconds) - 1) }, (_, i) => i - nights);

/** The timetables to open for some places on a date. A trip of an earlier day is in the edition of that day. */
export function entriesFor(entries: TimetableEntry[], date: string, places?: Iterable<string>, until = daySeconds) {
  const asked = places && [...places];
  return entries.filter(
    ({ from, to, only, nights = 0 }) =>
      offsetsFor(nights, until).some((offset) => {
        const day = serviceDay(date, offset);
        return from <= day && day <= to;
      }) &&
      (!only || !asked || asked.some((place) => only.includes(place))),
  );
}

/** One call of one trip. Times are seconds from midnight of the date that was asked for. */
export interface Call {
  book: Book;
  trip: Trip;
  key: string;
  pattern: Pattern;
  index: number;
  /** The date on which the trip began. */
  day: string;
  arrives?: number;
  departs?: number;
}
export const callTime = ({ arrives, departs }: Call) => departs ?? arrives!;

/** Every call at some places from one second of a date until another one, which can lie on the next date. */
export function callsAt(book: Book, places: Set<string>, date: string, since = 0, until = daySeconds): Call[] {
  const { from, to, profiles } = book.table;
  const found: Call[] = [];
  for (const pattern of book.patterns()) {
    const at = pattern.calls.flatMap((call, index) => (places.has(call) ? [index] : []));
    if (!at.length) continue;
    for (const offset of offsetsFor(book.nights, until)) {
      const day = serviceDay(date, offset);
      if (day < from || day > to) continue;
      const active = book.active(day);
      for (const trip of book.tripsOf(pattern.id)) {
        if (!active[trip[2]]) continue;
        const begins = trip[4] + offset * daySeconds;
        const steps = profiles[trip[3]];
        for (const index of at) {
          const arrives = index ? begins + steps[2 * index] : undefined;
          const departs = index < pattern.calls.length - 1 ? begins + steps[2 * index + 1] : undefined;
          if ([arrives, departs].some((time) => time !== undefined && time >= since && time < until))
            found.push({ book, trip, key: tripKey(trip), pattern, index, day, arrives, departs });
        }
      }
    }
  }
  return found.sort((a, b) => callTime(a) - callTime(b));
}
/** Two files can hold the same trip. */
export function distinct(calls: Call[]) {
  const seen = new Set<string>();
  return calls.filter(({ key, day, pattern, index, trip }) => {
    const id = [key, day, pattern.id, index, trip[4]].join(' ');
    return !seen.has(id) && seen.add(id);
  });
}

/** The trips that a key stands for, those of the service day first. */
export function tripsCalled(book: Book, key: string, day?: string) {
  const named = book.table.trips.filter((trip) => tripKey(trip) === key);
  const runs = (trip: Trip) => day !== undefined && inForce(book, day) && book.active(day)[trip[2]];
  return named.sort((a, b) => Number(runs(b)) - Number(runs(a)));
}
export const inForce = ({ table: { from, to } }: Book, day: string) => from <= day && day <= to;
export const tripRuns = (book: Book, trip: Trip, day: string) => inForce(book, day) && book.active(day)[trip[2]];

/** The next day on which one of some trips runs, counted in steps of one day, within the dates of the timetable. */
export function otherDay(book: Book, trips: Trip[], day: string, step: 1 | -1) {
  const { from, to } = book.table;
  for (let at = serviceDay(day, step); at >= from && at <= to; at = serviceDay(at, step))
    if (trips.some((trip) => book.active(at)[trip[2]])) return at;
}

/** The first and last departure at a call on a service day, in seconds of that day. */
export function hoursAt(
  book: Book,
  pattern: string,
  index: number,
  day: string,
): { first: number; last: number } | undefined {
  if (!inForce(book, day)) return;
  const active = book.active(day);
  const rows = (book.table.windows?.[pattern] ?? []).filter(([calendar]) => active[calendar]);
  const calls = book.pattern(pattern)?.calls.length ?? 0;
  const side = index === calls - 1 ? 0 : 1;
  const times = [
    ...rows.flatMap(([, first, last]) => [first[index], last[index]]),
    ...book
      .tripsOf(pattern)
      .filter((trip) => active[trip[2]])
      .map((trip) => trip[4] + book.table.profiles[trip[3]][2 * index + side]),
  ].filter((time) => typeof time === 'number');
  return times.length ? { first: Math.min(...times), last: Math.max(...times) } : undefined;
}
/** When the first and the last vehicle leaves some places on a service day, by line and next call: `line next`. */
export function hoursFrom(books: Book[], places: ReadonlySet<string>, day: string) {
  const found = new Map<string, { first: number; last: number }>();
  for (const book of books)
    for (const id of new Set([
      ...book.patterns().map((pattern) => pattern.id),
      ...Object.keys(book.table.windows ?? {}),
    ])) {
      const { calls, lines } = book.pattern(id)!;
      for (const [index, call] of calls.slice(0, -1).entries()) {
        const hours = places.has(call) ? hoursAt(book, id, index, day) : undefined;
        if (!hours) continue;
        for (const line of lines) {
          const key = `${line} ${calls[index + 1]}`;
          const { first, last } = found.get(key) ?? hours;
          found.set(key, { first: Math.min(first, hours.first), last: Math.max(last, hours.last) });
        }
      }
    }
  return found;
}
/** The posted intervals of a service day in the order of the day. */
export function intervalsOn(book: Book, pattern: string, day: string): Headway[] {
  if (!inForce(book, day)) return [];
  const active = book.active(day);
  return (book.table.headways?.[pattern] ?? []).filter(([calendar]) => active[calendar]).sort((a, b) => a[1] - b[1]);
}
