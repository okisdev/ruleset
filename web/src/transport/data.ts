import type { IndoorGraph, StationPlan } from 'atlas-pipeline/formats';
import { daySeconds } from 'atlas-pipeline/transport/calendar';
import {
  type Demand,
  type Exit,
  type Facilities,
  type FareTable,
  type Frame,
  type Labels,
  type Line,
  type Link,
  type NamedOperator,
  type NetworkEntry,
  type Numbers,
  type Overview,
  type PathCell,
  type Pattern,
  type Place,
  type Section,
  type Spot,
  type Timetable,
  type TimetableEntry,
  type Track,
  type TrackCell,
  type TransportIndex,
  type TransportName,
  type Trip,
  type Window,
  shardOf,
} from 'atlas-pipeline/transport/model';
import { Net } from 'atlas-pipeline/transport/net';
import { Book, entriesFor, inForce, offsetsFor, tripRuns, tripsCalled } from 'atlas-pipeline/transport/timetable';
import { catalog } from '../catalog.ts';

const root = 'catalog/transport/';
const most = 80;
const kept = new Map<string, Promise<unknown>>();
const recent = new Map<string, Promise<unknown>>();

/** Keeps what an address led to. A failure is not kept, and the parts of a timetable or a map leave in turn. */
function once<T>(store: Map<string, Promise<unknown>>, key: string, load: () => Promise<T>): Promise<T> {
  const known = store.get(key) as Promise<T> | undefined;
  const value = known ?? load();
  if (!known) value.catch(() => store.get(key) === value && store.delete(key));
  store.delete(key);
  store.set(key, value);
  if (store === recent && store.size > most) store.delete(store.keys().next().value!);
  return value;
}
/** A new deployment cuts its files anew, so one that is missing drops the index and the network that led to it. */
async function read<T>(network: string, path: string): Promise<T> {
  try {
    return await catalog<T>(location.origin, `${root}${network}/${path}.json`);
  } catch (error) {
    for (const store of [kept, recent])
      for (const key of store.keys())
        if (key === 'index' || `${key}/`.replace('book ', '').startsWith(`${network}/`)) store.delete(key);
    throw error;
  }
}
const base = <T>(network: string, path: string) => once(kept, `${network}/${path}`, () => read<T>(network, path));
const part = <T>(network: string, path: string) => once(recent, `${network}/${path}`, () => read<T>(network, path));

/** Runs at most three loads at a time and keeps the order. */
export async function inTurn<T, R>(items: readonly T[], load: (item: T) => Promise<R>, lanes = 3): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await load(items[at]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, lane));
  return results;
}

export const readIndex = () => once(kept, 'index', () => catalog<TransportIndex>(location.origin, `${root}index.json`));
export const namesIn = (shard: string) =>
  once(recent, `names/${shard}`, () => catalog<TransportName[]>(location.origin, `${root}names/${shard}.json`));

export const openNetwork = (id: string): Promise<Net> =>
  once(kept, id, async () => {
    const entry = (await readIndex()).networks.find((network) => network.id === id);
    if (!entry) throw new Error(`No network ${id}`);
    const { counts, layers } = entry;
    const some = <T>(wanted: unknown, path: string) => (wanted ? read<T>(id, path) : undefined);
    const [places, operators, labels, services = [], infrastructure = [], patterns] = await Promise.all([
      read<Place[]>(id, 'places'),
      read<NamedOperator[]>(id, 'operators'),
      some<Labels>(layers.labels, 'labels'),
      some<Line[]>(counts.services, 'services'),
      some<Line[]>(counts.infrastructure, 'infrastructure'),
      some<Pattern[]>(counts.services, 'patterns'),
    ]);
    return new Net({ entry, places, labels, operators, lines: [...services, ...infrastructure], patterns });
  });

const none: never[] = [];
export const linksOf = ({ id, counts }: NetworkEntry) =>
  counts.links ? base<Link[]>(id, 'links') : Promise.resolve<Link[]>(none);
export const exitsOf = ({ id, counts }: NetworkEntry) =>
  counts.exits ? base<Exit[]>(id, 'exits') : Promise.resolve<Exit[]>(none);
export const overviewOf = (id: string) => base<Overview>(id, 'overview');
export const spotsOf = (id: string) => base<Spot[]>(id, 'spots');
export const facilitiesOf = (id: string) => base<Facilities>(id, 'facilities');
export const faresOf = ({ id, fares = [] }: NetworkEntry) =>
  Promise.all(fares.map((name) => base<FareTable>(id, `fares/${name}`)));
export const planOf = (id: string, place: string) => part<StationPlan>(id, `plans/${place}`);
export const graphOf = (id: string, place: string) => part<IndoorGraph>(id, `graphs/${place}`);

/** What a day looks like at some places, or at all of them. */
export async function demandOf({ id, demandShards = 0 }: NetworkEntry, places?: string[]): Promise<Demand> {
  const shards = places
    ? [...new Set(places.map((place) => shardOf(place, demandShards)))]
    : Array.from({ length: demandShards }, (_, shard) => shard);
  const files = await inTurn(shards, (shard) => base<Demand>(id, `demand/${shard}`), 6);
  return { month: files[0].month, places: Object.assign({}, ...files.map((file) => file.places)) };
}

const book = (net: Net, path: string) =>
  once(
    recent,
    `book ${net.entry.id}/${path}`,
    async () => new Book(await read<Timetable>(net.entry.id, path), net.pattern),
  );

/** The parts of the timetables that have every trip calling at some places on a date, and on the days before it. */
export async function booksAt(net: Net, places: string[], date: string, until?: number): Promise<Book[]> {
  const files = entriesFor(net.entry.timetables, date, places, until).flatMap(({ id, shards, only }) => {
    const held = only ? places.filter((place) => only.includes(place)) : places;
    return [...new Set(held.map((place) => shardOf(place, shards)))].map((shard) => `timetables/${id}/${shard}`);
  });
  return inTurn(files, (file) => book(net, file), 6);
}
/** The posted intervals and hours of the lines, which have files of their own where a timetable is cut. */
export async function frequenciesOn(net: Net, date: string): Promise<Book[]> {
  const files = entriesFor(net.entry.timetables, date).flatMap(({ id, shards, frequency }) =>
    frequency ? [`timetables/${id}/frequency`] : shards === 1 ? [`timetables/${id}/0`] : [],
  );
  return inTurn(files, (file) => book(net, file));
}

const touches = ([west, south, east, north]: Frame, view: Frame) =>
  west <= view[2] && east >= view[0] && south <= view[3] && north >= view[1];

/**
 * The parts of a timetable with the trips that run between two seconds of a date, in one part of the map. Trips of the
 * days before are among them while they still run.
 */
export async function windowsOf(net: Net, entry: TimetableEntry, since: number, until: number, view?: Frame) {
  const { id, shards, nights = 0 } = entry;
  const days = offsetsFor(nights, until).map((offset) => offset * daySeconds);
  const windows =
    shards === 1
      ? [{ file: `timetables/${id}/0` }]
      : (await base<Window[]>(net.entry.id, `timetables/${id}/hours`)).filter(
          ({ start, end, frame }) =>
            days.some((day) => start + day < until && end + day > since) && (!view || touches(frame, view)),
        );
  return inTurn(windows, ({ file }) => book(net, file), 6);
}
export const numbersOf = (network: string, timetable: string) =>
  base<Numbers>(network, `timetables/${timetable}/numbers`);

export interface FoundTrip {
  book: Book;
  trip: Trip;
  pattern: Pattern;
  runs: boolean;
}
/** The trips that a key or a number stands for on a service day, those that run on it first. */
export async function findTrips(net: Net, key: string, day: string, stop?: string): Promise<FoundTrip[]> {
  const open = async (place: string, trip: string) => {
    const books = await booksAt(net, [place], day);
    return books
      .filter((book) => inForce(book, day))
      .flatMap((book) =>
        tripsCalled(book, trip, day).map((trip) => ({
          book,
          trip,
          pattern: book.pattern(trip[1])!,
          runs: tripRuns(book, trip, day),
        })),
      );
  };
  const near = stop ? await open(stop, key) : [];
  if (near.length) return near;
  const numbered = entriesFor(net.entry.timetables, day).filter((entry) => entry.numbered);
  const starts = (await inTurn(numbered, ({ id }) => numbersOf(net.entry.id, id))).flatMap(({ places, numbers }) =>
    (numbers[key.toUpperCase()] ?? []).map(([place, trip]): [string, string] => [places[place], trip]),
  );
  const first = net.pattern(key.split('@')[0])?.calls[0];
  if (!starts.length && first) starts.push([first, key]);
  const found = (await inTurn(starts, ([place, trip]) => open(place, trip))).flat();
  return found.sort((a, b) => Number(b.runs) - Number(a.runs));
}

/** The sections of track with these numbers. */
export async function sectionsOf(network: string, numbers: Iterable<number>): Promise<Map<number, Section>> {
  const wanted = [...new Set(numbers)];
  if (!wanted.length) return new Map();
  const cells = await base<PathCell[]>(network, 'paths');
  const at = new Map<number, number[]>();
  for (const number of wanted) {
    const cell = cells.findLastIndex(({ first }) => first <= number);
    at.set(cell, [...(at.get(cell) ?? []), number]);
  }
  const found = await inTurn(
    [...at],
    async ([cell, held]) => {
      const sections = await part<Section[]>(network, `paths/${cell}`);
      return held.flatMap((number) => {
        const section = sections[number - cells[cell].first];
        return section ? [[number, section] as const] : [];
      });
    },
    6,
  );
  return new Map(found.flat());
}

export const trackCellsOf = (network: string) => base<TrackCell[]>(network, 'tracks');
export const tracksOf = async (network: string, files: string[]) =>
  (await inTurn(files, (file) => part<Track[]>(network, `tracks/${file}`))).flat();
