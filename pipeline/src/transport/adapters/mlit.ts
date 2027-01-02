import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { kilometers } from '../../distance.ts';
import type { IndoorGraph, Named, Names, Station } from '../../formats.ts';
import { type Columns, localTo, namesOf, simplified } from '../../spelling.ts';
import { weekday } from '../calendar.ts';
import { detour, Sections, visit, Web } from '../geometry.ts';
import { sameName } from '../identity.ts';
import type { Draft } from '../import.ts';
import type {
  Calendar,
  Code,
  Exit,
  FareTable,
  Line,
  Link,
  Mode,
  Overview,
  Pattern,
  Place,
  Point,
  Rate,
  Timetable,
  Track,
  TrackCell,
  Trip,
} from '../model.ts';
import { kept, readJson, readManifest, readOperators } from '../store.ts';
import { shared } from '../validate.ts';
import { type AdapterContext, codesOf, type DrawnPlan, operatorOf, plansOf, Pool, reader } from './common.ts';

interface Titled extends Columns {
  id: string;
  name: string;
  local: string;
}
interface RailLine extends Titled {
  operator: string;
  mode: string;
  color: string;
  lengthKm: number;
  stations: string[];
}
interface RailStation extends Titled {
  operator: string;
  n02Codes: string[];
  prefecture: string;
  position: Point;
  modes: string[];
  city?: string;
  ridership?: number;
  ridershipYear?: number;
}
interface Hub extends Titled {
  prefecture: string;
  position: Point;
  stations: string[];
  note?: string;
  ridership?: number;
}
interface Service extends Titled {
  operator: string;
  operators?: string[];
  mode: string;
  color: string;
  code?: string;
  stops: string[];
  tiers?: (Titled & { stops: string[] })[];
}
interface Corridor extends Titled {
  operators: string[];
  services: string[];
  note: string;
}
interface Feed {
  id: string;
  operator: string;
  version: string;
  sha256: string;
  start?: string;
  end?: string;
  calendars: {
    id: string;
    label: string;
    local: string;
    days: number[];
    start?: string;
    end?: string;
    exceptions?: Record<string, number>;
  }[];
  stops: Record<
    string,
    { name: string; local: string; code?: string; station?: string; position: Point; road?: string }
  >;
  externalDestinations?: Record<string, { name: string; local: string; station?: string }>;
  routes: { id: string; name: string; local: string; odptRailway?: string; color?: string; service?: string }[];
  /** Arrival and departure at each stop, in minutes from the start. */
  profiles: [stop: string, arrival: number, departure: number][][];
  runs: [
    route: number,
    calendar: number,
    profile: number,
    start: number,
    kind: string,
    last: string,
    number?: string,
  ][];
}
interface FeedFares {
  feed: string;
  operator: string;
  issued: string;
  flat?: number[];
  keys: string[];
  stopZones?: Record<string, number>;
  pairs: Record<string, [to: number, ...prices: number[]][]>;
}
interface Door {
  position: Point;
  ref?: string;
  name?: string;
  local?: string;
  elevator?: boolean;
  wheelchair?: boolean;
}
interface Walk {
  from: string;
  to: string;
  metres: number;
  minutes: number;
  source: string;
  separateGates: boolean;
  stepFree?: boolean;
  indoor?: boolean;
}
interface Rail {
  id: number;
  mode: string;
  services: string[];
  path: Point[];
  name?: string;
  service?: string;
  usage?: string;
  gauge?: string;
  voltage?: string;
  electrified?: string;
  speed?: string;
  bridge?: boolean;
  tunnel?: boolean;
}
/** Names by hand, for what the sources name in Japanese only. */
interface HandNames {
  kinds: Record<string, Names>;
  stations: Record<string, Names>;
  hubs: Record<string, Names>;
  lines: Record<string, Names>;
  services: Record<string, Names>;
  routes: Record<string, Names>;
  calendars: Record<string, Names>;
}

const modesOf: Record<string, Mode> = { shinkansen: 'high-speed', subway: 'metro', agt: 'people-mover' };
const modeOf = (mode: string) => modesOf[mode] ?? (mode as Mode);
const products = ['ticket', 'ic', 'child-ticket', 'child-ic'];
/** Stations of one name this close are one place. */
const near = 1.2;
const same = 0.06;
/** A list this much longer than the shortest way is in no order that a train could follow. */
const astray = 1.15;
/** Freight lines and viaducts carry nobody, although the map has them as lines. */
const freight = /貨物|高架橋|トンネル[（(]/;
const sign = /^[\p{Lu}\d][\p{Lu}\p{Ll}\d;'-]{0,5}$/u;

export const bareName = (local: string) =>
  local
    .normalize('NFKC')
    .replace(/\(.*?\)/g, '')
    .replace(/(駅|停留場|停留所|電停|停車場)$/, '')
    .replace(/[ヶがガ]/g, 'ケ')
    .replace(/[の之]/g, 'ノ')
    .replace(/驒/g, '騨')
    .replace(/[\s・･]/g, '');
const words = (name: string) => name.replace(/ (station|stop|complex)$/i, '');

export function mlit(id: string, folder: string, known: AdapterContext): Draft {
  const read = reader(folder);
  const list = (part: string) =>
    existsSync(join(folder, part))
      ? readdirSync(join(folder, part))
          .map((file) => `${part}/${file.slice(0, -8)}`)
          .sort()
      : [];
  const manifest = readManifest(id);
  const operators = readOperators(id);
  const operator = operatorOf(operators, 'atlas');
  const legal = new Map(
    operators.map(({ id: brand, codes = [] }) => [brand, codes.find(({ scheme }) => scheme === 'n02')?.value ?? brand]),
  );
  const names = readJson<HandNames>(join(kept, id, 'names.json'));
  const holidays = readJson<{ to: string; dates: string[] }>(join(kept, id, 'holidays.json'));
  const directory = read<{ lines: RailLine[]; stations: RailStation[]; hubs: Hub[] }>('directory');
  const meta = read<Record<string, { kana?: string; codes?: string[] }>>('network/station-meta');
  const map = read<{ date: string; sha256: string; cells: TrackCell[] }>('network/network');
  const feeds = list('schedules')
    .filter((name) => !name.endsWith('/index'))
    .map((name) => read<Feed>(name));
  const proposals = new Map<string, string>();

  /** By hand where there is a name, and otherwise as the source has it, with what the signs there say. */
  const titled = (columns: Columns, hand?: Names): Named => ({
    names: {
      ...(hand ?? namesOf({ ...columns, zh: columns.zh && simplified(columns.zh), local: undefined }, 'jp')),
      ja: columns.local,
    },
    ...localTo('jp'),
  });

  const places: Place[] = [];
  const at = new Map<string, Place>();
  const add = (place: Place, proposal: string) => {
    places.push(place);
    at.set(place.id, place);
    proposals.set(place.id, proposal);
  };

  /* Stations of several operators under one name are parts of the station that the directory knows. */
  const signs = Map.groupBy(
    known.stations.filter(({ region, names: own }) => region === 'jp' && own.ja),
    ({ names: own }) => bareName(own.ja!),
  );
  const homes = new Map<string, Station>();
  const nearest = (entries: Station[] = [], from: Point, limit: number) =>
    entries
      .map((entry) => ({ entry, away: kilometers(entry.position, from) }))
      .filter(({ away }) => away < limit)
      .sort((a, b) => a.away - b.away)[0]?.entry;
  const settle = () => {
    for (const station of directory.stations) {
      const home = homes.get(station.id) ?? nearest(signs.get(bareName(station.local)), station.position, near);
      if (home) homes.set(station.id, home);
    }
  };
  settle();
  /* The directory writes some names in another way. A station at the very spot of an entry that no name matches is that entry. */
  const named = new Set(homes.values());
  const rest = known.stations.filter((entry) => entry.region === 'jp' && !named.has(entry));
  for (const station of directory.stations) {
    const home = homes.has(station.id) ? undefined : nearest(rest, station.position, same);
    if (home) signs.set(bareName(station.local), [...(signs.get(bareName(station.local)) ?? []), home]);
  }
  settle();
  const shares = Map.groupBy(
    directory.stations.filter(({ id: key }) => homes.has(key)),
    ({ id: key }) => homes.get(key)!,
  );
  const complexKey = (home: Station) => `directory:${home.id}`;
  for (const [home, parts] of shares) {
    if (parts.length < 2) continue;
    const { position, city } = home;
    const local =
      parts.map((part) => part.local).find((text) => bareName(text) === bareName(home.names.ja ?? '')) ??
      parts[0].local;
    add(
      {
        id: complexKey(home),
        kind: 'complex',
        ...titled({ local }, home.names),
        position,
        subdivision: parts[0].prefecture,
        ...(city ? { city } : {}),
        codes: codesOf('atlas', [home.id]),
      },
      `=${home.id}`,
    );
  }

  const codes = new Map<string, Code[]>();
  for (const feed of feeds)
    for (const [key, stop] of Object.entries(feed.stops))
      if (stop.station) {
        const own = codes.get(stop.station) ?? [];
        codes.set(stop.station, [
          ...own,
          feed.id === 'toei' ? { scheme: 'odpt', value: `Toei.${key}` } : { scheme: feed.id, value: key },
        ]);
      }
  for (const station of directory.stations) {
    const { id: key, local, position, prefecture, n02Codes, ridership, ridershipYear, modes, city } = station;
    const home = homes.get(key);
    const brand = operator(station.operator);
    const alone = home && shares.get(home)!.length < 2;
    const own = home?.names.ja && bareName(home.names.ja) === bareName(local) ? home.names.ja : local;
    const titles = titled(
      { ...station, local: own },
      home?.names ?? names.stations[`${legal.get(brand)}/${local.replace(/駅$/, '')}`],
    );
    add(
      {
        id: key,
        kind: modes.every((mode) => mode === 'tram') ? 'stop' : 'station',
        ...titles,
        ...(home && !alone ? { parent: complexKey(home) } : {}),
        position: alone ? home.position : position,
        subdivision: prefecture,
        ...((alone ? home.city : city) ? { city: (alone ? home.city : city)! } : {}),
        operators: [brand],
        codes: [...codesOf('n02', n02Codes), ...(codes.get(key) ?? [])],
        ...(ridership && ridershipYear ? { riders: { year: ridershipYear, daily: ridership } } : {}),
      },
      alone ? `=${home.id}` : `${words(titles.names.en!)} ${brand}`,
    );
  }

  const labels = Object.fromEntries(
    Object.entries(meta).flatMap(([key, { kana, codes: numbers = [] }]) =>
      at.has(key) && (kana || numbers.length)
        ? [
            [
              key,
              { ...(kana ? { reading: kana } : {}), ...(numbers.length ? { codes: codesOf('sign', numbers) } : {}) },
            ],
          ]
        : [],
    ),
  );

  /* Stations with other names that people change between belong to one complex as well. */
  const hubs = new Map<string, string>();
  for (const hub of directory.hubs) {
    const parts = hub.stations.map((key) => at.get(key)!);
    const tops = new Set(parts.map((place) => place.parent ?? place.id));
    const only = tops.size === 1 ? at.get([...tops][0])! : undefined;
    const years = directory.stations
      .filter(({ id: key }) => hub.stations.includes(key))
      .map(({ ridershipYear = 0 }) => ridershipYear);
    const more = {
      ...(hub.ridership ? { riders: { year: Math.max(...years), daily: hub.ridership } } : {}),
      ...(hub.note ? { note: hub.note } : {}),
    };
    if (only?.kind === 'complex') {
      Object.assign(only, more);
      only.codes!.push({ scheme: 'atlas', value: hub.id });
      hubs.set(hub.id, only.id);
      continue;
    }
    const titles = titled(hub, names.hubs[hub.id]);
    const city = parts.find((place) => place.city)?.city;
    for (const top of tops) {
      const place = at.get(top)!;
      if (place.parent) throw new Error(`${top} is part of ${place.parent} and of ${hub.id}`);
      place.parent = hub.id;
    }
    add(
      {
        id: hub.id,
        kind: 'complex',
        ...titles,
        position: hub.position,
        subdivision: hub.prefecture,
        ...(city ? { city } : {}),
        codes: codesOf('atlas', [hub.id]),
        ...more,
      },
      `${words(titles.names.en!)} complex`,
    );
    hubs.set(hub.id, hub.id);
  }

  const position = (key: string) => at.get(key)!.position!;
  const inOrder = (listed: string[]) => {
    if (listed.length < 4 || detour(listed.map(position)) <= astray) return listed;
    const calls = [...new Set(listed)];
    if (calls.length < 4 || detour(calls.map(position)) <= astray) return calls;
    const order = visit(calls.map(position)).map((i) => calls[i]);
    const back = order.indexOf(calls[0]) > order.indexOf(calls.at(-1)!);
    return back ? order.reverse() : order;
  };
  const lines: Line[] = directory.lines.map((line) => {
    const brand = operator(line.operator);
    const key = `${legal.get(brand)}/${line.local}`;
    const titles = titled(line, names.lines[key]);
    proposals.set(line.id, `${titles.names.en} infrastructure`);
    return {
      id: line.id,
      role: 'infrastructure',
      mode: modeOf(line.mode),
      ...titles,
      operators: [brand],
      color: line.color,
      codes: codesOf('n02', [key]),
      places: inOrder(line.stations),
      kilometers: line.lengthKm,
    };
  });
  const laid = [...lines];

  /* The map can put a call at the station of another operator that has the same name. */
  const byName = Map.groupBy(directory.stations, ({ local }) => bareName(local));
  const ownStation = (key: string, brands: string[]) => {
    const station = at.get(key)!;
    const own = [key, ...(byName.get(bareName(station.names.ja!)) ?? []).map((entry) => entry.id)]
      .map((id) => ({
        id,
        rank: brands.indexOf(at.get(id)!.operators![0]),
        away: kilometers(position(id), position(key)),
      }))
      .filter(({ rank, away }) => rank >= 0 && away < near)
      .sort((x, y) => x.rank - y.rank || x.away - y.away)[0];
    return own?.id ?? key;
  };
  const once = (calls: string[]) => calls.filter((call, i) => call !== calls[i - 1]);

  /* A high-speed train calls at the stations of its own lines, also where the map names the one next to it. */
  const fast = (line: Line) => line.mode === 'high-speed';
  const fastLines = laid.filter(fast);
  const fastPlaces = new Set(fastLines.flatMap(({ places }) => places!));
  const fastByName = Map.groupBy(fastPlaces, (key) => bareName(at.get(key)!.names.ja!));
  const fastStations = (key: string) =>
    (fastByName.get(bareName(at.get(key)!.names.ja!)) ?? []).filter(
      (other) => kilometers(position(key), position(other)) < near,
    );
  /** Two operators can have a high-speed station of one name. The line that has most of the other calls decides. */
  const fastCalls = (calls: string[]) => {
    const options = calls.map(fastStations);
    if (options.some((stations) => !stations.length)) return;
    if (calls.filter((key) => fastPlaces.has(key)).length * 2 <= calls.length) return;
    const shared = new Map(
      fastLines.map(({ places }) => {
        const on = new Set(places);
        return [places!, options.filter((stations) => stations.some((id) => on.has(id))).length];
      }),
    );
    const held = (id: string) => Math.max(...[...shared].map(([places, count]) => (places.includes(id) ? count : 0)));
    return options.map((stations) => stations.toSorted((x, y) => held(y) - held(x))[0]);
  };

  const services = read<Service[]>('network/services').filter(({ local }) => !freight.test(local));
  const patterns: Pattern[] = [];
  const serving = new Map<string, Line>();
  const callsOf = new Map<string, string[]>();
  for (const service of services) {
    const key = service.id.slice(service.id.lastIndexOf('-') + 1);
    const brands = [...new Set([service.operator, ...(service.operators ?? [])].map(operator))];
    const listed = once(service.stops.map((stop) => ownStation(stop, brands)));
    const hand = names.services[key];
    const titles = titled(
      { ...service, local: hand?.ja ?? service.local },
      hand && { ...titled(service).names, ...hand },
    );
    const rapid = fastCalls(listed);
    /* What has the name of a high-speed line stands for all its trains, so it calls at every station. */
    const whole = rapid && fastLines.filter((line) => line.names.ja === titles.names.ja);
    const calls =
      whole?.length === 1 && rapid!.every((call) => whole[0].places!.includes(call))
        ? whole[0].places!
        : inOrder(rapid ?? listed);
    const line: Line = {
      id: service.id,
      role: 'service',
      mode: rapid ? 'high-speed' : modeOf(service.mode),
      ...titles,
      /* The map names whoever has a station on the way. Only the first one and those with a call run it. */
      operators: brands.filter((brand, i) => !i || calls.some((call) => at.get(call)!.operators![0] === brand)),
      color: service.color,
      ...(service.code && sign.test(service.code) ? { sign: service.code.replaceAll(';', ' ') } : {}),
      codes: codesOf('osm', [key]),
    };
    proposals.set(line.id, titles.names.en!);
    lines.push(line);
    serving.set(line.id, line);
    callsOf.set(line.id, calls);
    if (calls.length > 1) patterns.push({ id: `${line.id}.1`, lines: [line.id], calls, both: true });
    const rank = new Map(calls.map((call, i) => [call, i]));
    for (const tier of service.tiers ?? []) {
      const named = once(tier.stops.map((stop) => ownStation(stop, brands)));
      const own = (rapid && fastCalls(named)) ?? named;
      const sorted = own.every((call) => rank.has(call))
        ? own.sort((a, b) => rank.get(a)! - rank.get(b)!)
        : inOrder(own);
      const kind = titled(tier);
      const same = patterns.find(({ lines: [on], calls: other }) => on === line.id && other.join() === sorted.join());
      if (same) Object.assign(same, kind);
      else
        patterns.push({
          id: `${line.id}.${patterns.filter(({ lines: [on] }) => on === line.id).length + 1}`,
          lines: [line.id],
          calls: sorted,
          both: true,
          ...kind,
        });
    }
  }

  const timetables: Timetable[] = [];
  const through = new Set<string>();
  for (const feed of feeds) {
    const brand = operator(feed.operator);
    const placeOf = (key: string) => {
      const stop = feed.stops[key];
      if (stop.station) return stop.station;
      const own = `${feed.id}:${key}`;
      if (!at.has(own)) {
        const titles = titled(stop, names.stations[own]);
        add(
          {
            id: own,
            kind: 'stop',
            ...titles,
            position: stop.position,
            operators: [brand],
            codes: codesOf(feed.id, [key]),
          },
          `${words(titles.names.en!)} ${brand}`,
        );
      }
      return own;
    };
    const calls = feed.profiles.map((profile) => profile.map(([stop]) => placeOf(stop)));
    /* A route without a line belongs to the shortest service that calls at all of its stops. */
    const routes = feed.routes.map((route, i) => {
      if (route.service && serving.has(route.service)) return route.service;
      const stops = new Set(feed.runs.filter(([on]) => on === i).flatMap(([, , profile]) => calls[profile]));
      const [fit] = [...serving.values()]
        .filter(({ operators: [by] }) => by === brand)
        .filter(
          ({ id: key }) => [...stops].filter((stop) => callsOf.get(key)!.includes(stop)).length >= stops.size * 0.9,
        )
        .sort((a, b) => callsOf.get(a.id)!.length - callsOf.get(b.id)!.length);
      if (fit) return fit.id;
      const title = route.local.replace(/[（(].*?[）)]$/, '');
      const key = `${feed.id}:${title}`;
      const hand = names.routes[key];
      const titles = titled({ name: route.name, local: hand?.ja ?? title }, hand);
      if (!lines.some((line) => line.id === key)) {
        lines.push({
          id: key,
          role: 'service',
          mode: modeOf(directory.stations.find(({ id: stop }) => stops.has(stop))?.modes[0] ?? 'rail'),
          ...titles,
          operators: [brand],
          ...(route.color ? { color: route.color } : {}),
          codes: codesOf('route', [key]),
        });
        proposals.set(key, titles.names.en!);
      }
      return key;
    });
    for (const [i, route] of feed.routes.entries()) {
      const line = lines.find((entry) => entry.id === routes[i])!;
      if (route.odptRailway) line.codes!.push({ scheme: 'odpt', value: `Toei.${route.odptRailway}` });
      through.add(line.id);
    }
    const from = feed.start ?? feed.version;
    const to = feed.end ?? holidays.to;
    const calendars = feed.calendars.map(
      ({ id: key, label, local, days, start = from, end = to, exceptions }): Calendar => {
        const week = days.map(Boolean);
        const dated = (kind: number) =>
          Object.entries(exceptions ?? {})
            .flatMap(([day, value]) => (value === kind ? [day] : []))
            .sort();
        const off = holidays.dates.filter((day) => day >= start && day <= end);
        const rest = week[6];
        const added = exceptions || feed.start ? dated(1) : rest ? off.filter((day) => !week[weekday(day)]) : [];
        const removed = exceptions || feed.start ? dated(2) : rest ? [] : off.filter((day) => week[weekday(day)]);
        const titles = names.calendars[`${feed.id}:${key}`] ?? names.calendars[label];
        return {
          names: { ...titles, ja: local },
          days: week,
          from: start,
          to: end,
          ...(added.length ? { added } : {}),
          ...(removed.length ? { removed } : {}),
        };
      },
    );
    const ownPatterns = new Map<string, Pattern>();
    const profiles = new Pool<number[]>();
    const runs = feed.runs.filter(
      ([, calendar]) => calendars[calendar].days.some(Boolean) || calendars[calendar].added,
    );
    const ran = [...new Set(runs.map(([, calendar]) => calendar))].sort((a, b) => a - b);
    const trips = runs.map(([route, calendar, profile, start, kind, last, number]): Trip => {
      const steps = feed.profiles[profile];
      const stops = calls[profile];
      const stays = stops.flatMap((stop, i) => (stop === stops[i + 1] ? [] : [i]));
      const bound = feed.externalDestinations?.[last]?.station;
      const key = JSON.stringify([routes[route], stays.map((i) => stops[i]), bound]);
      let pattern = ownPatterns.get(key);
      if (!pattern) {
        pattern = {
          id: `${feed.id}.${ownPatterns.size + 1}`,
          lines: [routes[route]],
          calls: stays.map((i) => stops[i]),
          ...(bound ? { bound } : {}),
        };
        ownPatterns.set(key, pattern);
      }
      const times = stays.flatMap((i) => {
        const first = stops[i - 1] === stops[i] ? i - 1 : i;
        return [steps[first][1] * 60, steps[i][2] * 60];
      });
      return [
        '',
        pattern.id,
        ran.indexOf(calendar),
        profiles.add(times),
        start * 60,
        number ? [number] : undefined,
        kind,
      ].filter((_, i, all) => i < 5 || all.slice(i).some((value) => value !== undefined)) as unknown as Trip;
    });
    const used = new Set(runs.map(([, , , , kind]) => kind));
    timetables.push({
      id: feed.id,
      source: feed.id,
      version: feed.version,
      digest: feed.sha256,
      from: ran.map((i) => calendars[i].from).sort()[0],
      to: ran
        .map((i) => calendars[i].to)
        .sort()
        .at(-1)!,
      calendars: ran.map((i) => calendars[i]),
      profiles: profiles.list,
      trips,
      patterns: [...ownPatterns.values()],
      kinds: Object.fromEntries([...used].map((kind) => [kind, names.kinds[kind]])),
    });
  }
  /* A vehicle that ran is better evidence of the calls than the map. */
  for (const key of through) {
    const all = timetables
      .flatMap((timetable) => timetable.patterns!)
      .filter(({ lines: [on] }) => on === key)
      .sort((a, b) => b.calls.length - a.calls.length);
    const [ran] = all;
    if (!ran) continue;
    const steps = new Set(all.flatMap(({ calls }) => calls.slice(1).map((call, i) => `${calls[i]} ${call}`)));
    const back = ran.calls.slice(1).some((call, i) => steps.has(`${call} ${ran.calls[i]}`));
    const listed = patterns.find(({ id: pattern }) => pattern === `${key}.1`);
    if (!listed)
      patterns.push({ id: `${key}.1`, lines: [key], calls: ran.calls, ...(back ? { both: true as const } : {}) });
    else if (ran.calls.length > listed.calls.length) listed.calls = ran.calls;
  }

  for (const line of lines) {
    if (line.role !== 'service') continue;
    const own = patterns.filter(({ lines: [on] }) => on === line.id);
    const over = laid.filter(
      (under) =>
        fast(under) === fast(line) &&
        under.operators.some((brand) => line.operators.includes(brand)) &&
        own.some(({ calls }) => shared(calls, under.places!) > 1),
    );
    if (over.length) line.over = over.map((under) => under.id);
  }
  for (const corridor of read<Corridor[]>('network/through')) {
    const { id: key, operators: by, note } = corridor;
    const joined = corridor.services.filter((service) => serving.has(service));
    proposals.set(`corridor:${key}`, `${key} corridor`);
    lines.push({
      id: `corridor:${key}`,
      role: 'corridor',
      mode: serving.get(joined[0])!.mode,
      ...titled(corridor),
      operators: [...new Set(by.map(operator))],
      codes: codesOf('atlas', [key]),
      over: joined,
      note,
    });
  }

  const shapes = Object.assign(
    {},
    ...list('network')
      .filter((name) => name.includes('service-shapes'))
      .map((name) => read(name)),
  ) as Record<string, Point[][]>;
  const sections = new Sections();
  const paths: Record<string, (number | null)[]> = {};
  const running = [...patterns, ...timetables.flatMap((timetable) => timetable.patterns!)];
  for (const [line, own] of Map.groupBy(running, ({ lines: [on] }) => on)) {
    const pieces = shapes[line];
    if (!pieces?.length) continue;
    const calls = [...new Set(own.flatMap((pattern) => pattern.calls))];
    const web = new Web(pieces, calls.map(position), 0.5);
    const index = new Map(calls.map((call, i) => [call, i]));
    const found = new Map<string, number | null>();
    for (const pattern of own) {
      const parts = pattern.calls.slice(1).map((to, i) => {
        const from = pattern.calls[i];
        const key = `${from}>${to}`;
        if (!found.has(key)) {
          const path = web.between(index.get(from)!, index.get(to)!);
          found.set(key, path ? sections.add({ from, to, lines: [line], path }) : null);
        }
        return found.get(key)!;
      });
      if (parts.some((part) => part !== null)) paths[pattern.id] = parts;
    }
  }

  const fares = list('fares').map((name): FareTable => {
    const table = read<FeedFares>(name);
    const stops = feeds.find((feed) => feed.id === table.feed)!.stops;
    const base = {
      id: table.feed,
      source: table.feed,
      currency: manifest.currency!,
      from: table.issued,
      operators: [operator(table.operator)],
    };
    if (table.flat) return { ...base, products: products.slice(0, table.flat.length), flat: table.flat };
    const zones: Record<string, string> = {};
    const zoneAt = new Map<number, string>();
    for (const [key, stop] of Object.entries(stops)) {
      const zone = table.stopZones ? table.stopZones[key] : table.keys.indexOf(key);
      if (zone === undefined || zone < 0) continue;
      const place = stop.station ?? `${table.feed}:${key}`;
      zones[place] ??= table.keys[zone];
      zoneAt.set(zone, zones[place]);
    }
    const rates = new Pool<Rate>();
    const pairs: Record<string, number> = {};
    for (const [from, rows] of Object.entries(table.pairs))
      for (const [to, ...prices] of rows) {
        const [a, b] = [zoneAt.get(Number(from)), zoneAt.get(to)];
        if (!a || !b) continue;
        const key = `${a}:${b}`;
        const before = pairs[key] === undefined ? undefined : rates.list[pairs[key]];
        if (!before || prices[0] < before[0]!) pairs[key] = rates.add(prices);
      }
    return { ...base, products: products.slice(0, rates.list[0].length), zones, pairs, rates: rates.list };
  });

  const exits = Object.entries(read<Record<string, Door[]>>('access/exits')).flatMap(([place, doors]) =>
    doors.map(({ position: point, ref, name, local, elevator, wheelchair }): Exit => ({
      place,
      position: point,
      ...(ref ? { ref } : {}),
      ...(name || local ? { names: namesOf({ name, local }, 'jp') } : {}),
      ...(wheelchair === undefined ? {} : { stepFree: wheelchair }),
      ...(elevator ? { lift: true } : {}),
    })),
  );
  const links = read<Walk[]>('access/walks').map(
    ({ from, to, metres, minutes, source, separateGates, stepFree, indoor }): Link => ({
      from,
      to,
      kind: 'transfer',
      metres,
      seconds: minutes * 60,
      paid: !separateGates,
      ...(stepFree === undefined ? {} : { stepFree }),
      ...(indoor ? { indoor } : {}),
      ...(source === 'osm' ? {} : { estimated: true as const }),
    }),
  );
  const perHub = <T>(part: string) =>
    Object.fromEntries(list(part).map((name) => [hubs.get(name.slice(name.lastIndexOf('/') + 1))!, read<T>(name)]));

  /* A name that more than one line has says nothing without its operator. */
  for (const group of Map.groupBy(lines, ({ id: key }) => sameName(proposals.get(key)!)).values())
    if (group.length > 1 || /^line \w+$/i.test(proposals.get(group[0].id)!))
      for (const line of group) proposals.set(line.id, `${proposals.get(line.id)} ${line.operators[0]}`);
  const overview = read<[service: string, color: string, mode: string, paths: Point[][]][]>('network/overview')
    .filter(([service]) => serving.has(service))
    .map(([service, color, mode, parts]) => [service, color, modeOf(mode), parts]) as Overview;
  const power = ({ voltage, electrified }: Rail) =>
    voltage ? `${voltage} V` : electrified === 'no' ? 'none' : undefined;
  return {
    manifest,
    operators,
    versions: {
      n02: { version: '2025-12-31' },
      s12: { version: '2025-03-31' },
      osm: { version: map.date, digest: map.sha256 },
      ...Object.fromEntries(feeds.map((feed) => [feed.id, { version: feed.version, digest: feed.sha256 }])),
    },
    places,
    labels,
    lines,
    patterns,
    timetables,
    paths: { sections: sections.list, patterns: paths },
    tracks: {
      cells: map.cells,
      read: (file) =>
        read<Rail[]>(`network/${file}`).map((rail): Track => {
          const volts = power(rail);
          return {
            id: rail.id,
            mode: modeOf(rail.mode),
            lines: rail.services.filter((service) => serving.has(service)),
            path: rail.path,
            ...(rail.name ? { name: rail.name } : {}),
            ...(rail.service ? { use: rail.service } : rail.usage ? { use: rail.usage } : {}),
            ...(rail.speed ? { speed: rail.speed } : {}),
            ...(rail.gauge ? { gauge: rail.gauge } : {}),
            ...(volts ? { power: volts } : {}),
            ...(rail.tunnel ? { tunnel: true as const } : {}),
            ...(rail.bridge ? { bridge: true as const } : {}),
          };
        }),
    },
    overview,
    links,
    exits,
    fares,
    plans: plansOf('jp', perHub<DrawnPlan>('access/indoor')),
    graphs: perHub<IndoorGraph>('access/walk'),
    proposals,
  };
}
