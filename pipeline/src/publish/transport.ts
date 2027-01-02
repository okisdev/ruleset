import type { Names } from '../formats.ts';
import { daySeconds } from '../transport/calendar.ts';
import { loadSubdivisions } from '../transport/load.ts';
import { frameOf } from '../transport/geometry.ts';
import {
  type Capability,
  type Code,
  type LiveKeys,
  liveKinds,
  type NamedOperator,
  type NetworkEntry,
  type Numbers,
  type PathCell,
  type Pattern,
  type Place,
  type Point,
  type Section,
  shardOf,
  type Timetable,
  type TimetableEntry,
  type TransportIndex,
  type Trip,
  tripKey,
  type Window,
} from '../transport/model.ts';
import type { ServedAirports } from '../subjects/airport-stations.ts';
import type { Stored } from '../transport/store.ts';
import { countsOf } from '../transport/validate.ts';

const root = 'catalog/transport';
const hour = 3600;
/** A file that the page waits for stays near this size before compression. */
const portion = 200_000;
const mostShards = 256;

/** Halves a list along its longer side until each part is small enough, so that neighbors share a file. */
export function parcels<T>(entries: T[], at: (entry: T) => Point, weight: (entry: T) => number, limit: number): T[][] {
  const total = entries.reduce((sum, entry) => sum + weight(entry), 0);
  if (total <= limit || entries.length < 2) return entries.length ? [entries] : [];
  const [west, south, east, north] = frameOf(entries.map(at));
  const side = east - west > north - south ? 0 : 1;
  const sorted = [...entries].sort((a, b) => at(a)[side] - at(b)[side]);
  let sum = 0;
  let middle = sorted.findIndex((entry) => (sum += weight(entry)) >= total / 2);
  middle = Math.min(Math.max(middle, 1), sorted.length - 1);
  return [sorted.slice(0, middle), sorted.slice(middle)].flatMap((part) => parcels(part, at, weight, limit));
}

/** The part of a timetable that some of its trips need, complete in itself. */
export function excerpt(
  timetable: Timetable,
  trips: Trip[],
  common: Set<string>,
  every: Map<string, Pattern>,
): Timetable {
  const { calendars, profiles, kinds, headways: _, windows: __, patterns: ___, ...rest } = timetable;
  const [days, steps] = [new Map<number, number>(), new Map<number, number>()];
  const index = (seen: Map<number, number>, at: number) => seen.get(at) ?? (seen.set(at, seen.size), seen.size - 1);
  const own = trips.map(([id, pattern, calendar, profile, ...more]): Trip => [
    id,
    pattern,
    index(days, calendar),
    index(steps, profile),
    ...more,
  ]);
  const used = new Set(trips.map(([, pattern]) => pattern));
  const named = new Set(trips.flatMap(([, , , , , , kind]) => (kind ? [kind] : [])));
  return {
    ...rest,
    calendars: [...days.keys()].map((at) => calendars[at]),
    profiles: [...steps.keys()].map((at) => profiles[at]),
    trips: own,
    patterns: [...used].filter((id) => !common.has(id)).map((id) => every.get(id)!),
    ...(kinds ? { kinds: Object.fromEntries(Object.entries(kinds).filter(([kind]) => named.has(kind))) } : {}),
  };
}

type Save = (file: string, value: unknown) => number;

function pathFiles({ paths }: Stored, save: Save) {
  const to = new Map<number, number>();
  if (!paths) return to;
  const numbered = paths.sections.map((section, number) => ({ section, number, size: JSON.stringify(section).length }));
  const middle = ({ section: { path } }: { section: Section }) => path[Math.floor(path.length / 2)];
  const cells: PathCell[] = [];
  for (const part of parcels(numbered, middle, ({ size }) => size, portion)) {
    save(
      `paths/${cells.length}`,
      part.map(({ section }) => section),
    );
    cells.push({ first: to.size, frame: frameOf(part.flatMap(({ section }) => section.path)) });
    for (const { number } of part) to.set(number, to.size);
  }
  save('paths', cells);
  return to;
}

function timetableFiles(
  timetable: Timetable,
  common: Set<string>,
  every: Map<string, Pattern>,
  positions: Map<string, Point | undefined>,
  save: Save,
): TimetableEntry {
  const { id, source, version, from, to, trips, profiles, headways, windows } = timetable;
  const folder = `timetables/${id}`;
  const callsOf = (trip: Trip) => every.get(trip[1])!.calls;
  const places = new Set([
    ...trips.flatMap(callsOf),
    ...[...Object.keys(headways ?? {}), ...Object.keys(windows ?? {})].flatMap((pattern) => every.get(pattern)!.calls),
  ]);
  const own = (timetable.patterns ?? [...every.values()]).filter(({ id: key }) => !common.has(key));
  const ran = new Set([
    ...trips.map(([, pattern]) => pattern),
    ...Object.keys(headways ?? {}),
    ...Object.keys(windows ?? {}),
  ]);
  const whole = { ...timetable, patterns: own.filter(({ id: key }) => ran.has(key)) };
  const size = JSON.stringify(whole).length;
  let last = 0;
  for (const [, , , profile, start] of trips) last = Math.max(last, start + profiles[profile].at(-1)!);
  for (const rows of Object.values(windows ?? {}))
    for (const [, , times] of rows) for (const time of times) last = Math.max(last, time ?? 0);
  const nights = Math.floor(last / daySeconds);
  const entry = {
    id,
    source,
    version,
    from,
    to,
    trips: trips.length,
    places: places.size,
    ...(places.size < positions.size / 2 ? { only: [...places].sort() } : {}),
    ...(nights ? { nights } : {}),
  };
  const spot = (place: string) => positions.get(place);
  const spots = (ids: Iterable<string>) => [...ids].map(spot).filter((point) => point !== undefined);

  const numbered = trips.filter(([, , , , , numbers]) => numbers?.length);
  if (numbered.length) {
    const book: Numbers = { places: [], numbers: {} };
    const at = new Map<string, number>();
    for (const trip of numbered) {
      const [first] = callsOf(trip);
      if (!at.has(first)) at.set(first, book.places.push(first) - 1);
      for (const number of trip[5]!) {
        const rows = (book.numbers[number] ??= []);
        const key = tripKey(trip);
        if (!rows.some(([, other]) => other === key)) rows.push([at.get(first)!, key]);
      }
    }
    save(`${folder}/numbers`, book);
  }
  const flags = numbered.length ? { numbered: true as const } : {};

  if (size <= portion * 2) {
    save(`${folder}/0`, whole);
    const frame = frameOf(spots(places));
    save(
      `${folder}/hours`,
      trips.length ? [{ file: `${folder}/0`, start: 0, end: last + 1, frame, trips: trips.length }] : [],
    );
    return { ...entry, ...flags, shards: 1 };
  }
  const frequency = headways || windows;
  if (frequency) {
    const posted = whole.patterns.filter(({ id: key }) => headways?.[key] || windows?.[key]);
    save(`${folder}/frequency`, { ...whole, profiles: [], trips: [], patterns: posted });
  }

  const calls = trips.reduce((sum, trip) => sum + callsOf(trip).length, 0);
  const copies = (calls / trips.length) * JSON.stringify(excerpt(timetable, trips, common, every)).length;
  const shards = Math.min(mostShards, 2 ** Math.ceil(Math.log2(Math.max(2, copies / portion))));
  const cut = Array.from({ length: shards }, (): Trip[] => []);
  for (const trip of trips)
    for (const shard of new Set(callsOf(trip).map((place) => shardOf(place, shards)))) cut[shard].push(trip);
  for (const [shard, part] of cut.entries()) save(`${folder}/${shard}`, excerpt(timetable, part, common, every));

  /* What moves on the map and what a journey can use is a matter of hours and not of one place. */
  const span = 2 * hour;
  const weighed = trips.flatMap((trip) => spots(callsOf(trip)));
  const sample = weighed.filter((_, i) => i % 50 === 0);
  const areas = parcels(
    sample,
    (point) => point,
    () => 1,
    sample.length / 4,
  ).map(frameOf);
  const areaOf = ([x, y]: Point) => {
    const away = areas.map(([w, s, e, n]) => Math.max(w - x, 0, x - e) + Math.max(s - y, 0, y - n));
    return away.indexOf(Math.min(...away));
  };
  const area = new Map([...places].flatMap((place) => (spot(place) ? [[place, areaOf(spot(place)!)] as const] : [])));
  const parts = new Map<string, Trip[]>();
  for (const trip of trips) {
    const [, , , profile, start] = trip;
    const steps = profiles[profile];
    const keys = new Set<string>();
    for (const [i, place] of callsOf(trip).entries()) {
      const where = area.get(place);
      if (where === undefined) continue;
      const since = start + steps[2 * Math.max(0, i - 1)];
      const until = start + steps[Math.min(steps.length - 1, 2 * i + 2)];
      for (let at = Math.floor(since / span); at <= Math.floor(until / span); at++) keys.add(`${at}-${where}`);
    }
    for (const key of keys) parts.set(key, [...(parts.get(key) ?? []), trip]);
  }
  const index: Window[] = [...parts].map(([key, part]) => {
    const start = Number(key.split('-')[0]) * span;
    const file = `${folder}/hours/${key}`;
    save(file, excerpt(timetable, part, common, every));
    const frame = frameOf(spots(new Set(part.flatMap(callsOf))));
    return { file, start, end: start + span, frame, trips: part.length };
  });
  save(
    `${folder}/hours`,
    index.sort((a, b) => a.start - b.start || a.file.localeCompare(b.file, 'en')),
  );
  return { ...entry, ...flags, shards, ...(frequency ? { frequency: true as const } : {}) };
}

/** What the directory knows about the places of a network. */
export interface Around {
  stations: ReadonlySet<string>;
  served: ServedAirports;
}
function networkFiles(
  network: Stored,
  brands: Map<string, Names>,
  { stations, served }: Around,
  files: Map<string, string>,
): NetworkEntry {
  const { manifest, versions, places, lines, timetables } = network;
  const {
    id,
    name,
    zh,
    zhHant,
    aliases,
    regions,
    timezone,
    language,
    currency,
    frame,
    signs,
    sources,
    layers,
    live = {},
  } = manifest;
  const { numbers, supplement, guides } = manifest;
  const save: Save = (file, value) => {
    const text = JSON.stringify(value);
    files.set(`${root}/${id}/${file}.json`, text);
    return text.length;
  };
  const sections = pathFiles(network, save);
  const laid = (pattern: Pattern): Pattern => {
    const path = network.paths?.patterns[pattern.id]?.map((at) => (at === null ? null : sections.get(at)!));
    return path ? { ...pattern, path } : pattern;
  };
  const shown = network.patterns.filter((pattern) => pattern.lines.length).map(laid);
  const common = new Set(shown.map((pattern) => pattern.id));
  const positions = new Map(places.map((place) => [place.id, place.position]));
  const airports = [...new Set(places.flatMap(({ id }) => served.get(id)?.airport ?? []))];
  const services = lines.filter(({ role }) => role !== 'infrastructure');
  const infrastructure = lines.filter(({ role }) => role === 'infrastructure');

  save(
    'places',
    places.map((place): Place => ({
      ...place,
      ...(stations.has(place.id) ? { listed: true } : {}),
      ...served.get(place.id),
    })),
  );
  if (network.labels) save('labels', network.labels);
  save(
    'operators',
    network.operators.map((operator): NamedOperator => ({ ...brands.get(operator.id)!, ...operator })),
  );
  if (services.length) save('services', services);
  if (infrastructure.length) save('infrastructure', infrastructure);
  if (shown.length) save('patterns', shown);
  for (const part of ['links', 'exits', 'overview', 'spots', 'facilities', 'status'] as const) {
    const value = network[part];
    if (value && Object.keys(value).length) save(part, value);
  }
  for (const fare of network.fares) save(`fares/${fare.id}`, fare);
  for (const [place, plan] of Object.entries(network.plans ?? {})) save(`plans/${place}`, plan);
  for (const [place, graph] of Object.entries(network.graphs ?? {})) save(`graphs/${place}`, graph);
  const { demand, tracks } = network;
  const demandShards = demand && 16;
  for (let shard = 0; demand && shard < demandShards!; shard++)
    save(`demand/${shard}`, {
      ...demand,
      places: Object.fromEntries(
        Object.entries(demand.places).filter(([place]) => shardOf(place, demandShards!) === shard),
      ),
    });
  if (tracks) {
    save('tracks', tracks.cells);
    for (const { file } of tracks.cells) save(`tracks/${file}`, tracks.read(file));
  }
  const entries = timetables.map((timetable) => {
    const every = new Map(
      [...network.patterns, ...(timetable.patterns ?? [])].map((pattern) => [pattern.id, laid(pattern)]),
    );
    return timetableFiles(timetable, common, every, positions, save);
  });

  const indoor = Object.keys(network.plans ?? {});
  const has: Partial<Record<Capability, unknown>> = {
    map: places.some((place) => place.position),
    tracks: tracks?.cells.length,
    timetable: timetables.length,
    plan: shown.length || timetables.length,
    fares: network.fares.length,
    exits: network.exits.length,
    walks: network.links.length,
    indoor: indoor.length,
    facilities: network.facilities,
    motion: sections.size && timetables.some(({ trips }) => trips.length),
    demand,
    riders: places.some((place) => place.riders),
    boards: live.boards,
    trains: live.trains,
    status: live.status?.format === 'file' ? network.status : live.status,
  };
  return {
    id,
    name,
    zh,
    zhHant,
    ...(aliases ? { aliases } : {}),
    regions,
    timezone,
    ...(language ? { language } : {}),
    ...(currency ? { currency } : {}),
    frame,
    ...(signs ? { signs } : {}),
    ...(numbers ? { numbers } : {}),
    ...(supplement ? { supplement } : {}),
    ...(guides ? { guides } : {}),
    modes: [...new Set((services.length ? services : infrastructure).map(({ mode }) => mode))],
    sources: sources.map((source) => ({
      ...source,
      ...(versions[source.id] ? { version: versions[source.id].version } : {}),
    })),
    layers,
    live,
    capabilities: Object.entries(has).flatMap(([capability, value]) => (value ? [capability as Capability] : [])),
    counts: countsOf(network),
    ...(airports.length ? { airports } : {}),
    timetables: entries,
    ...(demandShards ? { demandShards } : {}),
    ...(indoor.length ? { indoor } : {}),
    ...(network.fares.length ? { fares: network.fares.map((fare) => fare.id) } : {}),
  };
}

export function transportFiles(networks: Stored[], brands: (Names & { id: string })[], around: Around) {
  const files = new Map<string, string>();
  const named = new Map(brands.map(({ id, name, zh, zhHant }) => [id, { name, zh, zhHant }]));
  const entries = networks.map((network) => networkFiles(network, named, around, files));
  const used = new Set(networks.flatMap(({ places }) => places.flatMap(({ subdivision }) => subdivision ?? [])));
  const subdivisions = Object.fromEntries(Object.entries(loadSubdivisions()).filter(([id]) => used.has(id)));
  files.set(`${root}/index.json`, JSON.stringify({ networks: entries, subdivisions } satisfies TransportIndex));
  return files;
}

/** What the Worker may ask the live feeds for, so that an address of the page never reaches them as it is. */
export function liveKeys(networks: Stored[]): LiveKeys {
  const current = (scheme: string, entries: { codes?: Code[] }[]) =>
    [
      ...new Set(
        entries.flatMap(({ codes = [] }) =>
          codes.filter((code) => code.scheme === scheme && !code.to).map(({ value }) => value),
        ),
      ),
    ].sort();
  return Object.fromEntries(
    networks.flatMap(({ manifest: { id, live = {} }, places, lines, operators }) => {
      const asked = { boards: places, trains: lines, status: operators };
      const feeds = liveKinds.flatMap((kind) => {
        const feed = live[kind];
        if (!feed || feed.format === 'file') return [];
        const { format, scheme } = feed;
        return [[kind, { format, ...(scheme ? { keys: current(scheme, asked[kind]) } : {}) }]];
      });
      return feeds.length ? [[id, Object.fromEntries(feeds)]] : [];
    }),
  );
}

/** The networks that a station of the directory is part of. */
export function networksOf(networks: Stored[]) {
  const found = new Map<string, string[]>();
  for (const { manifest, places } of networks)
    for (const { id } of places) found.set(id, [...(found.get(id) ?? []), manifest.id]);
  return found;
}
