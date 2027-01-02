import { join } from 'node:path';
import type { Names } from '../../formats.ts';
import { calledIn, namesOf } from '../../spelling.ts';
import { cut, Sections } from '../geometry.ts';
import type { Draft } from '../import.ts';
import type { Calendar, FareTable, Headway, Line, Paths, Place, Hours, Point, Trip } from '../model.ts';
import { kept, readJson, readManifest, readOperators } from '../store.ts';
import {
  calendarOf,
  type CityPattern,
  type CityPoint,
  codesOf,
  exitsOf,
  type GtfsCalendar,
  operatorOf,
  Pool,
  reader,
  walks,
} from './common.ts';

interface CityNetwork {
  version: string;
  start: string;
  end: string;
  points: Record<string, CityPoint>;
  patterns: CityPattern[];
}
interface CityTimes {
  holidays: string[];
  /** The first and last departure on weekdays, Saturdays and Sundays. Minus one means that none is known. */
  windows: Record<string, number[][]>;
  calendars: GtfsCalendar[];
  scheduled: Record<string, { profiles: number[][]; runs: [start: number, profile: number, calendar: number][] }>;
}

/** The hours that the intervals of Bus Services stand for. */
const bands = [0, 9.5, 17, 20, 30].map((hour) => hour * 3600);

export function lta(id: string, folder: string): Draft {
  const read = reader(folder);
  const manifest = readManifest(id);
  const operators = readOperators(id);
  const operator = operatorOf(operators, 'lta-operator');
  const names = readJson<Record<string, Names>>(join(kept, id, 'names.json'));
  const network = read<CityNetwork>('network');
  const times = read<CityTimes>('times');
  const proposals = new Map<string, string>();

  const places = Object.entries(network.points).map(([key, point]): Place => {
    const { name, zh, zhHant, road, codes, position } = point;
    proposals.set(key, road ? `=sg-stop-${key}` : `=${key}`);
    return {
      id: key,
      kind: road ? 'stop' : 'station',
      ...calledIn('sg', { name, zh, zhHant }),
      position,
      ...(road ? { road } : {}),
      codes: codesOf(road ? 'lta-stop' : 'sign', codes),
    };
  });

  const lines = [...Map.groupBy(network.patterns, ({ line }) => line)].map(([key, patterns]): Line => {
    const [{ mode, name, color }] = patterns;
    const bus = mode === 'bus';
    proposals.set(key, bus ? `=sg-bus-${key.toLowerCase()}` : name);
    return {
      id: key,
      role: 'service',
      mode,
      names: bus
        ? { en: `Bus ${key}`, 'zh-Hans': `${key}路巴士`, 'zh-Hant': `${key}路巴士` }
        : { en: name, ...names[key] },
      operators: [...new Set(patterns.map((pattern) => operator(pattern.operator)))],
      sign: key,
      ...(bus ? {} : { color }),
      codes: codesOf('lta-service', [key]),
    };
  });

  const span = { from: network.start, to: network.end };
  const holidays = times.holidays.filter((day) => day >= network.start && day <= network.end);
  const calendars = times.calendars.map(calendarOf);
  const on = (...days: number[]) => Array.from({ length: 7 }, (_, day) => days.includes(day));
  const calendar = (value: Calendar) => calendars.push(value) - 1;
  const kinds = [
    calendar({ days: on(0, 1, 2, 3, 4), ...span, removed: holidays }),
    calendar({ days: on(5), ...span, removed: holidays }),
    calendar({ days: on(6), ...span, added: holidays }),
  ];
  const daily = calendar({ days: on(0, 1, 2, 3, 4, 5, 6), ...span });

  const profiles = new Pool<number[]>();
  const trips: Trip[] = [];
  const headways: Record<string, Headway[]> = {};
  const windows: Record<string, Hours[]> = {};
  for (const { id: pattern, mode, frequency = [] } of network.patterns) {
    const scheduled = times.scheduled[pattern];
    for (const [start, profile, kind] of scheduled?.runs ?? [])
      trips.push(['', pattern, kind, profiles.add(scheduled.profiles[profile]), start]);
    if (mode !== 'bus') continue;
    windows[pattern] = kinds.map((kind, at) => {
      const hours = (side: number) =>
        times.windows[pattern].map((row) =>
          row[at * 2 + side] < 0 || row[at * 2] < 0 ? null : row[at * 2 + side] * 60,
        );
      return [kind, hours(0), hours(1)];
    });
    const rows = frequency.flatMap((text, band): Headway[] => {
      const [least, most = least] = text.split('-').map((value) => (value ? Number(value) * 60 : 0));
      return least > 0
        ? [[daily, bands[band], bands[band + 1], least, ...(most > least ? [most] : [])] as Headway]
        : [];
    });
    if (rows.length) headways[pattern] = rows;
  }

  const sections = new Sections();
  const rail = read<Record<string, Point[]>>('rail');
  const shapes = read<Record<string, Point[]>>('shapes');
  const paths: Paths['patterns'] = {};
  for (const { id: pattern, line, mode, stops, distance } of network.patterns) {
    const parts =
      mode === 'bus'
        ? shapes[pattern] &&
          cut(
            shapes[pattern],
            stops.map((stop) => network.points[stop].position),
            0.25,
            distance,
          )
        : stops.slice(1).map((to, i) => rail[[line, stops[i], to].join('/')] ?? null);
    if (parts?.some(Boolean))
      paths[pattern] = parts.map(
        (path, i) => path && sections.add({ from: stops[i], to: stops[i + 1], lines: [line], path }),
      );
  }

  const volume = read<{ month: string; counts: Record<string, number[]> }>('volume');
  return {
    manifest,
    operators,
    versions: { lta: { version: network.version }, osm: { version: network.version } },
    places,
    lines,
    patterns: network.patterns.map(({ id: pattern, line, name, direction, stops, distance, category }) => ({
      id: pattern,
      lines: [line],
      calls: stops,
      towards: direction,
      ...(category ? { kind: category.toLowerCase().replace('_', '-') } : {}),
      ...(distance ? { distance } : {}),
      ...(name === line || /^\d/.test(line) ? {} : { names: namesOf({ name }, 'sg') }),
    })),
    timetables: [
      {
        id: 'regular',
        source: 'lta',
        version: network.version,
        ...span,
        calendars,
        profiles: profiles.list,
        trips,
        headways,
        windows,
      },
    ],
    paths: { sections: sections.list, patterns: paths },
    links: walks(read<{ links: Parameters<typeof walks>[0] }>('walk').links),
    exits: exitsOf(read('exits')),
    fares: readJson<FareTable[]>(join(kept, id, 'fares.json')),
    demand: { month: volume.month, places: volume.counts },
    proposals,
  };
}
