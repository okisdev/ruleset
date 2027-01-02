import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Row, readTable } from '../../csv.ts';
import { kilometers } from '../../distance.ts';
import type { Named, Names } from '../../formats.ts';
import { localTo, namesOf } from '../../spelling.ts';
import { cut, Sections } from '../geometry.ts';
import type { Draft } from '../import.ts';
import type {
  Calendar,
  Exit,
  FareTable,
  Headway,
  Line,
  Link,
  Mode,
  Paths,
  Pattern,
  Place,
  Point,
  Timetable,
  Trip,
} from '../model.ts';
import { kept as ours, readJson, readManifest, readOperators } from '../store.ts';
import { type AdapterContext, codesOf, operatorOf, Pool } from './common.ts';

/** The basic route types. An extended one counts by its hundred. */
const basic: Record<string, Mode> = {
  0: 'tram',
  1: 'metro',
  2: 'rail',
  3: 'bus',
  4: 'ferry',
  5: 'tram',
  6: 'cable-car',
  7: 'funicular',
  11: 'bus',
  12: 'monorail',
};
const extended: Record<string, Mode> = {
  1: 'rail',
  2: 'bus',
  4: 'metro',
  7: 'bus',
  8: 'bus',
  9: 'tram',
  10: 'ferry',
  12: 'ferry',
  13: 'cable-car',
  14: 'funicular',
};
const special: Record<string, Mode> = { 101: 'high-speed', 102: 'intercity', 109: 'suburban', 405: 'monorail' };
const modeOf = (type: string): Mode => {
  const mode = special[type] ?? (type.length > 2 ? extended[type.slice(0, -2)] : basic[type]);
  if (!mode) throw new Error(`No mode for the route type ${type}`);
  return mode;
};
const street: ReadonlySet<Mode> = new Set(['bus', 'tram']);

const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const dayOf = (text: string) => text.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
const secondsOf = (text: string) => {
  const [hours, minutes, seconds] = text.trim().split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds;
};
/** Meters from a shape within which it can lead to a stop, in kilometers. */
const reach = 0.3;
const longestWalk = 3000;

/** The times of a trip. Calls without a time share out the way between those that have one. */
function timesOf(calls: Row[]) {
  const times = calls.map(({ arrival_time: arrives, departure_time: departs }) =>
    arrives || departs ? [secondsOf(arrives || departs), secondsOf(departs || arrives)] : undefined,
  );
  let before = 0;
  for (let at = 1; at < times.length; at++) {
    if (!times[at]) continue;
    const [start, end] = [times[before]![1], times[at]![0]];
    for (let gap = before + 1; gap < at; gap++) {
      const time = Math.round(start + ((end - start) * (gap - before)) / (at - before));
      times[gap] = [time, time];
    }
    before = at;
  }
  return times as [number, number][];
}

/** The price between two zones of the feed, in the smallest unit of its currency. */
function faresOf(
  id: string,
  source: string,
  attributes: Row[],
  rules: Row[],
  zoneOf: Map<string, string>,
  currency = 'USD',
): FareTable[] {
  const unit =
    10 ** new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits!;
  const prices = new Map(attributes.map((row) => [row.fare_id, Math.round(Number(row.price) * unit)]));
  const rates = new Pool<number[]>();
  const pairs: Record<string, number> = {};
  for (const { fare_id: fare, origin_id: from, destination_id: to, route_id: route } of rules) {
    const price = prices.get(fare);
    if (from && to && !route && price && !(`${from}:${to}` in pairs)) pairs[`${from}:${to}`] = rates.add([price]);
  }
  const used = new Set(Object.keys(pairs).flatMap((pair) => pair.split(':')));
  const zones = Object.fromEntries([...zoneOf].filter(([, zone]) => used.has(zone)));
  return rates.list.length ? [{ id, source, currency, products: ['ticket'], zones, pairs, rates: rates.list }] : [];
}

/** Reads a GTFS feed, whose text files are the extract. Names in other languages come from `names.json`. */
export function gtfs(id: string, folder: string, { kept = ours }: Partial<AdapterContext> = {}): Draft {
  const manifest = readManifest(id, kept);
  const operators = readOperators(id, kept);
  const operator = operatorOf(operators, 'gtfs-agency');
  const read = (name: string) => {
    const file = join(folder, `${name}.txt`);
    return existsSync(file) ? readTable(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : [];
  };
  const given = join(kept, id, 'names.json');
  const names = existsSync(given) ? readJson<Record<string, Names>>(given) : {};
  const [region] = manifest.regions;
  const titles = (key: string, name: string): Named => ({
    names: { ...namesOf({ name }, region), ...names[key] },
    ...localTo(region),
  });
  const proposals = new Map<string, string>();

  const stops = new Map(read('stops').map((stop) => [stop.stop_id, stop]));
  const homeOf = (key: string) => stops.get(key)?.parent_station || key;
  const routes = read('routes');
  const modes = new Map(routes.map((route) => [route.route_id, modeOf(route.route_type)]));
  const agencies = read('agency');
  const trips = read('trips').filter((trip) => modes.has(trip.route_id));
  const calls = new Map(
    [...Map.groupBy(read('stop_times'), (row) => row.trip_id)].map(([trip, rows]) => {
      const merged: Row[] = [];
      for (const row of rows.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence))) {
        const before = merged.at(-1);
        /* A train that reverses at a station calls at two of its platforms, which is one stop. */
        if (before && homeOf(before.stop_id) === homeOf(row.stop_id)) before.departure_time = row.departure_time;
        else merged.push({ ...row });
      }
      return [trip, merged] as const;
    }),
  );

  const patterns = new Map<string, { pattern: Pattern; shape: string; route: string }>();
  const ways = new Map<string, number>();
  const patternOf = new Map<string, string>();
  const ridden = new Map<string, Set<Mode>>();
  for (const trip of trips) {
    const rows = calls.get(trip.trip_id) ?? [];
    if (rows.length < 2) continue;
    const places = rows.map((row) => homeOf(row.stop_id));
    for (const place of places) {
      if (!ridden.has(place)) ridden.set(place, new Set());
      ridden.get(place)!.add(modes.get(trip.route_id)!);
    }
    const towards = trip.trip_headsign || rows[0].stop_headsign || '';
    const key = JSON.stringify([trip.route_id, trip.direction_id, trip.shape_id, towards, places]);
    let known = patterns.get(key);
    if (!known) {
      const number = (ways.get(trip.route_id) ?? 0) + 1;
      ways.set(trip.route_id, number);
      known = {
        pattern: {
          id: `${trip.route_id}.${number}`,
          lines: [trip.route_id],
          calls: places,
          ...(towards ? { towards } : {}),
        },
        shape: trip.shape_id,
        route: trip.route_id,
      };
      patterns.set(key, known);
    }
    patternOf.set(trip.trip_id, known.pattern.id);
  }

  const places = [...ridden].map(([key, used]): Place => {
    const stop = stops.get(key);
    if (!stop) throw new Error(`${id}: no stop is called ${key}`);
    proposals.set(key, stop.stop_name);
    return {
      id: key,
      kind: stop.location_type === '1' || [...used].some((mode) => !street.has(mode)) ? 'station' : 'stop',
      ...titles(key, stop.stop_name),
      position: [Number(stop.stop_lon), Number(stop.stop_lat)],
      codes: [...codesOf('gtfs-stop', [key]), ...(stop.stop_code ? codesOf('sign', [stop.stop_code]) : [])],
    };
  });
  const at = new Map(places.map((place) => [place.id, place.position!]));

  const lines = routes
    .filter(({ route_id: key }) => ways.has(key))
    .map((route): Line => {
      const { route_id: key, route_short_name: sign, route_long_name: long, route_color: color } = route;
      const name = long || sign;
      proposals.set(key, name);
      return {
        id: key,
        role: 'service',
        mode: modes.get(key)!,
        ...titles(key, name),
        operators: [operator(route.agency_id || agencies[0].agency_id || agencies[0].agency_name)],
        ...(sign ? { sign } : {}),
        ...(/^[0-9a-f]{6}$/i.test(color) ? { color: `#${color.toLowerCase()}` } : {}),
        codes: codesOf('gtfs-route', [key]),
      };
    });

  const dates = Map.groupBy(read('calendar_dates'), (row) => row.service_id);
  const weeks = new Map(read('calendar').map((row) => [row.service_id, row]));
  const services = [...new Set(trips.map((trip) => trip.service_id))].flatMap((service): [string, Calendar][] => {
    const week = weeks.get(service);
    const own = dates.get(service) ?? [];
    const dated = (kind: string) => own.flatMap((row) => (row.exception_type === kind ? [dayOf(row.date)] : [])).sort();
    const [added, removed] = [dated('1'), dated('2')];
    if (!week && !added.length) return [];
    return [
      [
        service,
        {
          days: weekdays.map((day) => week?.[day] === '1'),
          from: week ? dayOf(week.start_date) : added[0],
          to: week ? dayOf(week.end_date) : added.at(-1)!,
          ...(added.length ? { added } : {}),
          ...(removed.length ? { removed } : {}),
        },
      ],
    ];
  });
  const calendars = new Map(services.map(([service], index) => [service, index]));
  const spans = services.flatMap(([, { from, to, added = [] }]) => [from, to, ...added]).sort();

  const profiles = new Pool<number[]>();
  const rows: Trip[] = [];
  const headways: Record<string, Headway[]> = {};
  const bands = Map.groupBy(read('frequencies'), (row) => row.trip_id);
  for (const trip of trips) {
    const pattern = patternOf.get(trip.trip_id);
    const calendar = calendars.get(trip.service_id);
    if (!pattern || calendar === undefined) continue;
    const posted = bands.get(trip.trip_id);
    if (posted) {
      headways[pattern] = [
        ...(headways[pattern] ?? []),
        ...posted.map(({ start_time: start, end_time: end, headway_secs: every }): Headway => [
          calendar,
          secondsOf(start),
          secondsOf(end),
          Number(every),
        ]),
      ];
      continue;
    }
    const times = timesOf(calls.get(trip.trip_id)!);
    const start = times[0][1];
    const profile = profiles.add(times.flat().map((time, index) => (index ? time - start : 0)));
    rows.push(
      trip.trip_short_name
        ? ['', pattern, calendar, profile, start, [trip.trip_short_name]]
        : ['', pattern, calendar, profile, start],
    );
  }

  const sections = new Sections();
  const shapes = new Map(
    [...Map.groupBy(read('shapes'), (row) => row.shape_id)].map(([shape, points]) => [
      shape,
      points
        .sort((a, b) => Number(a.shape_pt_sequence) - Number(b.shape_pt_sequence))
        .map((point): Point => [Number(point.shape_pt_lon), Number(point.shape_pt_lat)]),
    ]),
  );
  const paths: Paths['patterns'] = {};
  for (const { pattern, shape, route } of patterns.values()) {
    const line = shapes.get(shape);
    if (!line) continue;
    const parts = cut(
      line,
      pattern.calls.map((call) => at.get(call)!),
      reach,
    );
    if (parts.some(Boolean))
      paths[pattern.id] = parts.map(
        (path, i) => path && sections.add({ from: pattern.calls[i], to: pattern.calls[i + 1], lines: [route], path }),
      );
  }

  const joined = new Set<string>();
  const links = read('transfers').flatMap((row): Link[] => {
    const [from, to] = [homeOf(row.from_stop_id), homeOf(row.to_stop_id)];
    const [a, b] = [at.get(from), at.get(to)];
    const way = [from, to].sort().join(' ');
    if (from === to || !a || !b || row.transfer_type === '3' || joined.has(way)) return [];
    const metres = Math.round(1000 * kilometers(a, b));
    if (metres > longestWalk) return [];
    joined.add(way);
    const seconds = Number(row.min_transfer_time);
    return [{ from, to, kind: 'transfer', metres, ...(seconds ? { seconds } : {}), estimated: true }];
  });
  const exits = [...stops.values()].flatMap((stop): Exit[] =>
    stop.location_type === '2' && at.has(stop.parent_station)
      ? [
          {
            place: stop.parent_station,
            ref: stop.stop_code || stop.stop_name,
            position: [Number(stop.stop_lon), Number(stop.stop_lat)],
            ...(stop.wheelchair_boarding === '1' ? { stepFree: true } : {}),
          },
        ]
      : [],
  );

  const zones = new Map<string, string>();
  for (const { stop_id: key, zone_id: zone } of stops.values())
    if (zone && at.has(homeOf(key))) zones.set(homeOf(key), zone);

  const source = manifest.sources[0].id;
  const version = read('feed_info')[0]?.feed_version || spans[0];
  const timetable: Timetable = {
    id: 'regular',
    source,
    version,
    from: spans[0],
    to: spans.at(-1)!,
    calendars: services.map(([, calendar]) => calendar),
    profiles: profiles.list,
    trips: rows,
    ...(Object.keys(headways).length ? { headways } : {}),
  };
  return {
    manifest,
    operators,
    versions: Object.fromEntries(manifest.sources.map((entry) => [entry.id, { version }])),
    places,
    lines,
    patterns: [...patterns.values()].map(({ pattern }) => pattern),
    timetables: [timetable],
    ...(sections.list.length ? { paths: { sections: sections.list, patterns: paths } } : {}),
    links,
    exits,
    fares: faresOf('regular', source, read('fare_attributes'), read('fare_rules'), zones, manifest.currency),
    proposals,
  };
}
