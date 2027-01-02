import { join } from 'node:path';
import type { IndoorFeature, PageCity, Station, StationPlan } from '../../formats.ts';
import { type Columns, namesOf } from '../../spelling.ts';
import type { Draft } from '../import.ts';
import { serviceDay } from '../../service-day.ts';
import { weekday } from '../calendar.ts';
import type { Calendar, Code, Exit, Link, Mode, Operator, Point } from '../model.ts';
import { readPacked } from '../store.ts';

export interface AdapterContext {
  /** The stations of the directory. */
  stations: Station[];
  cities: PageCity[];
  /** The folder of the hand-kept files, when it is not `data/transport/`. */
  kept?: string;
}
/** Reads the extracts of one source and hands over a network under the keys of that source. */
export type Adapter = (id: string, folder: string, known: AdapterContext) => Draft;

/** What the extracts of `pipeline/extract/` hold for a city. Times are in minutes and keys belong to the source. */
export interface CityPoint extends Columns {
  name: string;
  road?: string;
  codes: string[];
  station?: string;
  special?: boolean;
  arrivalCode?: string;
  fareIds?: Record<string, string>;
  aliases?: string[];
  position: Point;
}
export interface CityPattern extends Columns {
  id: string;
  line: string;
  name: string;
  mode: Mode;
  operator: string;
  color: string;
  stops: string[];
  distance?: number[];
  direction: string;
  category?: string;
  frequency?: string[];
  baseFare?: number;
}
/** Sunday first, with 1 for an added and 2 for a removed date, as GTFS has them. */
export interface GtfsCalendar {
  days: number[];
  start: string;
  end: string;
  exceptions?: Record<string, number>;
}

export const reader =
  (folder: string) =>
  <T>(name: string) =>
    readPacked<T>(join(folder, `${name}.json.gz`));

export function calendarOf({ days, start, end, exceptions = {} }: GtfsCalendar): Calendar {
  const dated = (kind: number) =>
    Object.entries(exceptions)
      .flatMap(([day, value]) => (value === kind ? [day] : []))
      .sort();
  const [added, removed] = [dated(1), dated(2)];
  return {
    days: [...days.slice(1), days[0]].map(Boolean),
    from: start,
    to: end,
    ...(added.length ? { added } : {}),
    ...(removed.length ? { removed } : {}),
  };
}

/** The week that fits a list of dates best, with the dates that differ from it. */
export function calendarFor(dates: string[]): Calendar {
  const listed = new Set(dates);
  const [from, to] = [dates[0], dates.at(-1)!];
  const span: string[] = [];
  for (let day = from; day <= to; day = serviceDay(day, 1)) span.push(day);
  const ran = Array.from({ length: 7 }, () => 0);
  for (const day of span) ran[weekday(day)] += listed.has(day) ? 1 : -1;
  const days = ran.map((count) => count > 0);
  const added = span.filter((day) => listed.has(day) && !days[weekday(day)]);
  const removed = span.filter((day) => !listed.has(day) && days[weekday(day)]);
  return { days, from, to, ...(added.length ? { added } : {}), ...(removed.length ? { removed } : {}) };
}

export const codesOf = (scheme: string, values: string[]): Code[] => values.map((value) => ({ scheme, value }));
export function operatorOf(operators: Operator[], scheme: string) {
  const byCode = new Map(
    operators.flatMap(({ id, codes = [] }) =>
      codes.filter((code) => code.scheme === scheme).map(({ value }) => [value, id] as const),
    ),
  );
  return (value: string) => {
    const id = byCode.get(value);
    if (!id) throw new Error(`No operator is called ${value}`);
    return id;
  };
}

type WalkRow = [from: string, to: string, metres: number, exit?: string, entry?: string];
/** A way that is as long in both directions is one link. */
export function walks(rows: WalkRow[]): Link[] {
  const back = new Map(rows.map((row) => [`${row[0]} ${row[1]}`, row]));
  return rows.flatMap(([from, to, metres, exit, entry]) => {
    const other = back.get(`${to} ${from}`);
    const same = other?.[2] === metres && other[3] === entry && other[4] === exit;
    if (same && from > to) return [];
    return {
      from,
      to,
      kind: 'walk' as const,
      metres,
      ...(same ? {} : { oneWay: true as const }),
      ...(exit ? { exit } : {}),
      ...(entry ? { entry } : {}),
    };
  });
}
export const exitsOf = (rows: [place: string, ref: string, position: Point][]): Exit[] =>
  rows.map(([place, ref, position]) => ({ place, ref, position }));

/** A floor plan as the extract has it, with a column for each name. */
type Drawn<T> = Omit<T, 'names'> & Columns;
export interface DrawnPlan extends Omit<StationPlan, 'floors'> {
  floors: Drawn<Omit<StationPlan['floors'][number], 'facilities'> & { facilities: Drawn<IndoorFeature>[] }>[];
}
export const plansOf = (region: string, plans: Record<string, DrawnPlan>): Record<string, StationPlan> => {
  const named = <T extends Columns>({ name, zh, zhHant, local, ...rest }: T) => ({
    names: namesOf({ name, zh, zhHant, local }, region),
    ...rest,
  });
  return Object.fromEntries(
    Object.entries(plans).map(([id, plan]) => [
      id,
      {
        ...plan,
        floors: plan.floors.map(({ facilities, ...floor }) => ({
          ...named(floor),
          facilities: facilities.map((facility) => named(facility)),
        })),
      },
    ]),
  );
};

/** Gives every distinct list its number. */
export class Pool<T> {
  readonly list: T[] = [];
  private readonly seen = new Map<string, number>();
  add(value: T) {
    const key = JSON.stringify(value);
    let at = this.seen.get(key);
    if (at === undefined) {
      at = this.list.push(value) - 1;
      this.seen.set(key, at);
    }
    return at;
  }
}
