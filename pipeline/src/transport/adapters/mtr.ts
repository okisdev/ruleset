import type { IndoorGraph } from '../../formats.ts';
import { calledIn, type Columns, localTo } from '../../spelling.ts';
import { Sections } from '../geometry.ts';
import type { Draft } from '../import.ts';
import type { Code, Facilities, FareTable, Headway, Line, Pattern, Place, Point } from '../model.ts';
import { readManifest, readOperators } from '../store.ts';
import {
  type AdapterContext,
  calendarOf,
  type CityPattern,
  type CityPoint,
  codesOf,
  type DrawnPlan,
  exitsOf,
  type GtfsCalendar,
  operatorOf,
  plansOf,
  reader,
  walks,
} from './common.ts';

type Equipped = Facilities['places'][string][number];
type Group = 'rail' | 'airport' | 'light';
interface Release {
  version: string;
  facilities: { categories: Record<string, [string, string]>; stations: Record<string, [string, string, string][]> };
  sources: Record<string, string>;
  fares?: Record<Group, { pairs: Record<string, number>; rates: (number | null)[][] }>;
  timetable?: { calendars: GtfsCalendar[]; frequencies: Record<string, number[][]> };
}
interface Surface {
  points: Record<string, CityPoint>;
  patterns: CityPattern[];
  calendars: GtfsCalendar[];
  frequencies: Record<string, number[][]>;
}

const products = [
  'adult-card',
  'adult-ticket',
  'child-card',
  'child-ticket',
  'student-card',
  'senior-card',
  'senior-ticket',
  'disability-card',
  'senior-60-card',
];
const airport = 'AEL';
const groupOf = (line: string): Group => (line === airport ? 'airport' : /^\d/.test(line) ? 'light' : 'rail');
/** The Airport Express carries nobody between two stations of the city. */
const airside = new Set(['hk-air', 'hk-awe']);
/** The high speed station stands in the table of the national railway as well. */
const border = 'hk-wek';

export function mtr(id: string, folder: string, known: AdapterContext): Draft {
  const read = reader(folder);
  const manifest = readManifest(id);
  const operators = readOperators(id);
  const operator = operatorOf(operators, 'operator-name');
  const release = read<Release>('release');
  const surface = read<Surface>('surface');
  const points = { ...read<Record<string, CityPoint>>('points'), ...surface.points };
  const patterns = [...read<CityPattern[]>('patterns'), ...surface.patterns];
  const proposals = new Map<string, string>();
  const tram = (key: string) => key.startsWith('td-');
  const light = (key: string) => /^hk-\d/.test(key);

  const served = Map.groupBy(
    patterns.flatMap(({ line, stops }) => stops.map((stop) => ({ line, stop }))),
    ({ stop }) => stop,
  );
  const boards = (key: string, code: string, tolled: string[]) =>
    light(key)
      ? [`LR-${code}`]
      : [...new Set([...(served.get(key) ?? []).map(({ line }) => line), ...tolled])].map((line) => `${line}-${code}`);
  const hill = new Set(patterns.filter(({ mode }) => mode === 'funicular').flatMap(({ stops }) => stops));
  const places = Object.entries(points).map(([key, point]): Place => {
    const { name, zh, zhHant, codes, fareIds = {}, arrivalCode, aliases = [], position, special } = point;
    proposals.set(
      key,
      !tram(key) ? `=${key}` : hill.has(key) ? `peak tram ${name.replace(/ station$/i, '')}` : `tram ${name}`,
    );
    const fares = new Map(Object.entries(fareIds).map(([line, value]) => [`mtr-fare-${groupOf(line)}:${value}`, 0]));
    const words = aliases.filter((text) => text !== name && text !== zh && text !== zhHant);
    return {
      id: key,
      kind: tram(key) ? 'stop' : 'station',
      ...calledIn('hk', { name, zh, zhHant }),
      position,
      ...(special ? { occasional: true as const } : {}),
      ...(words.length ? { aliases: words } : {}),
      codes: [
        ...codesOf(tram(key) ? 'td-stop' : light(key) ? 'mtr-light-rail' : 'mtr-station', codes),
        ...(arrivalCode ? codesOf('mtr-board', boards(key, arrivalCode, Object.keys(fareIds))) : []),
        ...[...fares.keys()].map((text): Code => {
          const [scheme, value] = text.split(':');
          return { scheme, value };
        }),
      ],
    };
  });
  const links = walks(read('links'));
  if (links.some(({ from, to }) => from === border || to === border)) {
    const station = known.stations.find((entry) => entry.id === border);
    if (!station) throw new Error(`The directory has no station ${border}`);
    proposals.set(border, `=${border}`);
    places.push({
      id: border,
      kind: 'station',
      names: station.names,
      ...localTo('hk'),
      position: station.position,
      ...(station.city ? { city: station.city } : {}),
      codes: codesOf('cr-telegraph', ['XJA']),
      border: true,
    });
  }

  const lines = [...Map.groupBy(patterns, ({ line }) => line)].map(([key, [pattern]]): Line => {
    const surfaced = surface.patterns.includes(pattern);
    const { mode, color } = pattern;
    const own = mode === 'light-rail' || surfaced;
    const names: Columns =
      mode === 'funicular'
        ? { name: 'Peak Tram', zh: '山顶缆车', zhHant: '山頂纜車' }
        : surfaced
          ? {
              name: `Tram, ${pattern.name.replace(' → ', ' to ')}`,
              zh: `电车 ${pattern.zh}`,
              zhHant: `電車 ${pattern.zhHant}`,
            }
          : { name: pattern.name, zh: pattern.zh, zhHant: pattern.zhHant };
    proposals.set(
      key,
      mode === 'light-rail'
        ? `light rail ${key}`
        : surfaced && mode !== 'funicular'
          ? `tram route ${key}`
          : names.name!,
    );
    return {
      id: key,
      role: 'service',
      mode,
      ...calledIn('hk', names),
      operators: [operator(pattern.operator)],
      color,
      ...(own && !surfaced ? { sign: key } : own ? {} : { sign: key }),
      codes: codesOf(surfaced ? 'td-route' : own ? 'mtr-route' : 'mtr-line', [key]),
    };
  });

  const services = patterns.map(({ id: key, line, stops, direction }): Pattern => {
    const closed: [number, number][] = [];
    if (line === airport)
      for (let from = 0; from < stops.length; from++)
        for (let to = from + 1; to < stops.length; to++)
          if (!airside.has(stops[from]) && !airside.has(stops[to])) closed.push([from, to]);
    return { id: key, lines: [line], calls: stops, towards: direction, ...(closed.length ? { closed } : {}) };
  });

  const sections = new Sections();
  const rail = read<Record<string, Point[]>>('rail');
  const paths = Object.fromEntries(
    patterns.flatMap(({ id: key, line, stops }) => {
      const parts = stops.slice(1).map((to, i) => {
        const path = rail[[line, stops[i], to].join('/')];
        return path ? sections.add({ from: stops[i], to, lines: [line], path }) : null;
      });
      return parts.some((part) => part !== null) ? [[key, parts]] : [];
    }),
  );

  const table = release.timetable ?? surface;
  const day = release.version;
  const calendars = table.calendars.map(calendarOf);
  const headways = Object.fromEntries(
    Object.entries(table.frequencies).map(([key, rows]) => [
      key,
      rows.map(([calendar, start, end, seconds]): Headway => [calendar, start * 60, end * 60, seconds]),
    ]),
  );
  const prices = release.fares ?? read<NonNullable<Release['fares']>>('fares');
  const fares = (['rail', 'light', 'airport'] as const).map((group): FareTable => {
    const zones = Object.fromEntries(
      Object.entries(points).flatMap(([key, { fareIds = {} }]) => {
        const zone = Object.entries(fareIds).find(([line]) => groupOf(line) === group)?.[1];
        return zone ? [[key, zone]] : [];
      }),
    );
    const own = lines.filter(({ id: key, operators: [by] }) => by === 'mtr' && groupOf(key) === group);
    return {
      id: group,
      source: 'mtr',
      currency: manifest.currency!,
      products,
      lines: own.map(({ id: key }) => key),
      zones,
      pairs: prices[group].pairs,
      rates: prices[group].rates,
    };
  });
  const single = Object.fromEntries(
    surface.patterns.flatMap(({ line, baseFare }) => (baseFare ? [[line, [baseFare]]] : [])),
  );
  fares.push({ id: 'tram', source: 'td', currency: manifest.currency!, products: ['adult-card'], boarding: single });

  const byFare = new Map(
    Object.entries(points).flatMap(([key, { fareIds = {} }]) => Object.values(fareIds).map((value) => [value, key])),
  );
  const trains = new Map(
    Object.entries(points)
      .filter(([key]) => !light(key))
      .flatMap(([key, { fareIds = {} }]) => Object.values(fareIds).map((value) => [value, key])),
  );
  const facilities = Object.fromEntries(
    Object.entries(release.facilities.stations).flatMap(([key, rows]) => {
      const place = trains.get(key) ?? byFare.get(key);
      return place ? [[place, rows.map(([kind, en, chinese]): Equipped => [kind, { en, 'zh-Hant': chinese }])]] : [];
    }),
  );
  return {
    manifest,
    operators,
    versions: { mtr: { version: day }, td: { version: day } },
    places,
    lines,
    patterns: services,
    timetables: [
      {
        id: 'trams',
        source: 'td',
        version: day,
        from: calendars.map(({ from }) => from).sort()[0],
        to: calendars
          .map(({ to }) => to)
          .sort()
          .at(-1)!,
        calendars,
        profiles: [],
        trips: [],
        headways,
      },
    ],
    paths: { sections: sections.list, patterns: paths },
    links,
    exits: exitsOf(read('exits')),
    fares,
    plans: plansOf('hk', read<Record<string, DrawnPlan>>('indoor')),
    graphs: read<Record<string, IndoorGraph>>('pedestrian'),
    facilities: {
      kinds: Object.fromEntries(
        Object.entries(release.facilities.categories).map(([kind, [en, chinese]]) => [
          kind,
          { en, 'zh-Hant': chinese },
        ]),
      ),
      places: facilities,
    },
    proposals,
  };
}
