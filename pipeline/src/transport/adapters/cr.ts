import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Converter } from 'opencc-js';
import { kilometers } from '../../distance.ts';
import type { Names, Station } from '../../formats.ts';
import { calledIn, type Columns, localTo, simplified } from '../../spelling.ts';
import { serviceDay } from '../../service-day.ts';
import { nearestCity } from '../../stations.ts';
import { Sections, visit } from '../geometry.ts';
import type { Draft } from '../import.ts';
import type {
  Line,
  Mode,
  Paths,
  Pattern,
  Place,
  Point,
  Spot,
  SpotKind,
  Timetable,
  Track,
  TrackCell,
} from '../model.ts';
import { kept, readJson, readManifest, readOperators, readPacked } from '../store.ts';
import { type AdapterContext, calendarFor, codesOf, Pool, reader } from './common.ts';

interface Feed {
  version: string;
  digest: string;
  coordinatesDigest: string;
  start: string;
  end: string;
  stops: { code: string; name: string; pinyin?: string; position?: Point }[];
  days: Record<string, string[]>;
  trips: {
    id: string;
    numbers: string[];
    service: string;
    stops: [code: string, arrival: number, departure: number][];
  }[];
}
interface Infrastructure {
  date: string;
  lines: (Columns & { id: string; kind: string; ref?: string; stops: string[]; distance: number })[];
  cells: TrackCell[];
}
interface SourceTrack {
  id: number;
  name?: string;
  kind: string;
  lines: string[];
  service?: string;
  usage?: string;
  speed?: string;
  electrified?: string;
  path: Point[];
}
interface Book {
  segments: { from: string; to: string; lines: string[]; path: Point[]; confidence: string }[];
  trips: Record<string, (number | null)[]>;
}

const traditional = Converter({ from: 'cn', to: 'hk' });
const modeOf = (kind: string): Mode =>
  kind === 'high-speed' || kind === 'intercity' || kind === 'suburban' ? kind : 'rail';

const depot = /动车所|动车运用所|车辆段|机务段|动车段/;

/** The letter in front of a train number. */
const kinds: Record<string, Names> = {
  G: { en: 'High speed', 'zh-Hans': '高铁', 'zh-Hant': '高鐵' },
  D: { en: 'Electric multiple unit', 'zh-Hans': '动车', 'zh-Hant': '動車' },
  C: { en: 'Intercity', 'zh-Hans': '城际', 'zh-Hant': '城際' },
  Z: { en: 'Nonstop express', 'zh-Hans': '直达特快', 'zh-Hant': '直達特快' },
  T: { en: 'Express', 'zh-Hans': '特快', 'zh-Hant': '特快' },
  K: { en: 'Fast', 'zh-Hans': '快速', 'zh-Hant': '快速' },
  Y: { en: 'Tourist', 'zh-Hans': '旅游', 'zh-Hant': '旅遊' },
  S: { en: 'Suburban', 'zh-Hans': '市郊', 'zh-Hant': '市郊' },
  L: { en: 'Extra', 'zh-Hans': '临客', 'zh-Hant': '臨客' },
  N: { en: 'Ordinary', 'zh-Hans': '普通', 'zh-Hant': '普通' },
};
const kindOf = (number: string) => (number[0] in kinds ? number[0] : 'N');

/** The map puts the names of some places in several scripts next to each other. */
const readable = (text: string) =>
  text
    .replace(/[\p{Script=Arabic}\p{Script=Mongolian}\p{Script=Tibetan}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function cr(id: string, folder: string, { stations, cities }: AdapterContext): Draft {
  const manifest = readManifest(id);
  const aliases = readJson<Record<string, string>>(join(kept, id, 'aliases.json'));
  const keyOf = (code: string) => aliases[code] ?? code;
  const proposals = new Map<string, string>();
  const feeds = readdirSync(join(folder, 'editions'))
    .sort()
    .map((file) => readPacked<Feed>(join(folder, 'editions', file)));

  const own = new Map<string, Station>();
  for (const station of stations)
    if (station.region === 'cn' && station.type === 'railway' && station.code) own.set(station.code, station);
  const abroad = readJson<Record<string, string>>(join(kept, id, 'stations.json'));
  for (const [code, key] of Object.entries(abroad)) {
    const station = stations.find((entry) => entry.id === key);
    if (!station) throw new Error(`${id}: the directory has no station ${key}`);
    own.set(code, station);
  }
  for (const feed of feeds)
    for (const [key, entries] of Map.groupBy(feed.stops, ({ code }) => keyOf(code)))
      if (new Set(entries.map(({ name }) => name)).size > 1)
        throw new Error(
          `${id}: ${key} has two names in ${feed.version}: ${entries.map(({ name }) => name).join(', ')}`,
        );
  const inside = cities.filter(({ region }) => region === 'cn');
  const stops = Map.groupBy(
    feeds.toReversed().flatMap((feed) => feed.stops),
    ({ code }) => keyOf(code),
  );
  const places = [...stops].map(([key, entries]): Place => {
    const stop = entries.find(({ code }) => code === key) ?? entries[0];
    const listed = own.get(key);
    const apart = (other: Point) => stop.position && kilometers(other, stop.position) > 1;
    const former = [...new Set(entries.map(({ name }) => name))].filter((name) => name !== stop.name);
    const known = listed?.names['zh-Hans'];
    if (known && known.replace(/站$/, '') !== stop.name && !former.includes(known.replace(/站$/, '')))
      throw new Error(`${id}: ${key} is ${known} in the directory and ${stop.name} in the timetable`);
    if (entries.some((entry) => entry.position && apart(entry.position)))
      throw new Error(`${id}: ${key} is in two places`);
    const position = listed && apart(listed.position) ? undefined : (listed?.position ?? stop.position);
    const city = listed?.city ?? (position && nearestCity(inside, position));
    const zh = known ?? `${stop.name}站`;
    const english = listed?.names.en ?? `${stop.pinyin} Railway Station`;
    proposals.set(key, `=${listed?.id ?? `cn-${key.toLowerCase()}`}`);
    return {
      id: key,
      kind: 'station',
      names: {
        ...listed?.names,
        en: english.replace(/ railway station$/i, ' Railway Station'),
        'zh-Hans': zh,
        'zh-Hant': listed?.names['zh-Hant'] ?? traditional(zh),
      },
      ...localTo(listed?.region ?? 'cn'),
      ...(position ? { position } : {}),
      ...(city ? { city } : {}),
      ...(former.length ? { aliases: former.map((name) => `${name}站`) } : {}),
      codes: codesOf(
        'cr-telegraph',
        [...new Set([key, ...entries.map(({ code }) => code)])].filter((code) => /^[A-Z]{3}$/.test(code)),
      ),
    };
  });
  const keyAt = new Map([...stops.keys()].map((key) => [`cn-${key.toLowerCase()}`, key]));

  const read = reader(join(folder, 'network'));
  const { lines: sources, cells, date } = read<Infrastructure>('network');
  const positions = new Map(places.map(({ id: key, position }) => [key, position]));
  const lines = sources.map(({ id: key, kind, ref, stops: served, distance, ...columns }): Line => {
    const known = served.flatMap((stop) => keyAt.get(stop) ?? []).filter((stop) => positions.get(stop));
    const order = visit(known.map((stop) => positions.get(stop)!));
    proposals.set(key, columns.name!);
    return {
      id: key,
      role: 'infrastructure',
      mode: modeOf(kind),
      ...calledIn('cn', { ...columns, zh: simplified(columns.zh!) }),
      operators: [],
      ...(ref ? { sign: ref } : {}),
      codes: codesOf('osm', [key]),
      ...(known.length ? { places: order.map((at) => known[at]) } : {}),
      kilometers: distance,
    };
  });

  const sections = new Sections();
  const patterns = new Map<string, Pattern>();
  const paths: Paths['patterns'] = {};
  const timetables = feeds.map((feed, at): Timetable => {
    const from = manifest.begins?.[feed.version] ?? feed.version;
    const next = feeds[at + 1];
    const last = next ? serviceDay(manifest.begins?.[next.version] ?? next.version, -1) : feed.end;
    const to = last < feed.end ? last : feed.end;
    if (from > to || from < feed.start) throw new Error(`${id}: the releases overlap at ${feed.version}`);
    const book = join(folder, 'paths', feed.version);
    const tracks = new Map<string, (number | null)[]>();
    for (const file of existsSync(book) ? readdirSync(book) : []) {
      if (!file.startsWith('paths-')) continue;
      const { segments, trips } = readPacked<Book>(join(book, file));
      const numbered = segments.map(({ from: start, to: end, lines: on, path, confidence }) =>
        sections.add({
          from: keyOf(start),
          to: keyOf(end),
          lines: on,
          path,
          ...(confidence === 'inferred' ? { inferred: true } : {}),
        }),
      );
      for (const [trip, parts] of Object.entries(trips))
        tracks.set(
          trip,
          parts.map((part) => (part === null ? null : numbered[part])),
        );
    }
    const services = new Map<string, number>();
    const calendars: Timetable['calendars'] = [];
    for (const [service, dates] of Object.entries(feed.days)) {
      const held = dates.filter((day) => day >= from && day <= to);
      if (held.length) services.set(service, calendars.push(calendarFor(held)) - 1);
    }
    const profiles = new Pool<number[]>();
    const trips: Timetable['trips'] = [];
    for (const { id: trip, numbers, service, stops: calls } of feed.trips) {
      const calendar = services.get(service);
      if (calendar === undefined) continue;
      const parts = tracks.get(trip);
      const list = calls.map(([code]) => keyOf(code));
      const key = `${list.join(' ')}|${parts?.join(' ') ?? ''}`;
      let pattern = patterns.get(key);
      if (!pattern) {
        pattern = { id: `p${patterns.size}`, lines: [], calls: list };
        patterns.set(key, pattern);
        if (parts?.some((part) => part !== null)) paths[pattern.id] = parts;
      }
      const start = calls[0][1] * 60;
      const profile = profiles.add(
        calls.flatMap(([, arrival, departure]) => [arrival * 60 - start, departure * 60 - start]),
      );
      trips.push([trip, pattern.id, calendar, profile, start, numbers, kindOf(numbers[0])]);
    }
    return {
      id: feed.version,
      source: 'cr',
      version: feed.version,
      digest: feed.digest,
      from,
      to,
      calendars,
      profiles: profiles.list,
      trips,
      kinds,
    };
  });

  const modes = new Map(lines.map((line) => [line.id, line.mode]));
  return {
    manifest,
    operators: readOperators(id),
    versions: {
      cr: { version: feeds.at(-1)!.version, digest: feeds.at(-1)!.digest },
      positions: { version: feeds.at(-1)!.version, digest: feeds.at(-1)!.coordinatesDigest },
      osm: { version: date },
    },
    places,
    lines,
    patterns: [...patterns.values()],
    timetables,
    paths: { sections: sections.list, patterns: paths },
    tracks: {
      cells: cells.map((cell) => ({ ...cell, file: cell.file.replace('tracks-', '') })),
      read: (file) =>
        read<SourceTrack[]>(`tracks-${file}`).map(
          ({ id: way, name, kind, lines: on, service, usage, speed, electrified, path }): Track => ({
            id: way,
            mode: modeOf(kind),
            lines: on,
            path,
            ...(name ? { name } : {}),
            ...((service ?? usage) ? { use: service ?? usage } : {}),
            ...(speed ? { speed } : {}),
            ...(electrified ? { power: electrified } : {}),
          }),
        ),
    },
    spots: read<(Columns & { id: number; type: SpotKind; code: string; position: Point })[]>('locations').map(
      ({ type, code, name, zh, zhHant, local: _, ...spot }): Spot => ({
        ...spot,
        ...calledIn('cn', { name: readable(name!), zh: readable(zh!), zhHant: readable(zhHant!) }),
        kind: type !== 'junction' && type !== 'halt' && depot.test(zh!) ? 'depot' : type,
        ...(code ? { code } : {}),
      }),
    ),
    overview: read<[string, Point[][]][]>('overview').map(([line, parts]) => [line, null, modes.get(line)!, parts]),
    links: [],
    exits: [],
    fares: [],
    proposals,
  };
}
