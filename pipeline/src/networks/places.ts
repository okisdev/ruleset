import { kilometers } from '../distance.ts';
import type { City, Place, PlaceChunk, PlaceRow } from '../formats.ts';
import type { Family, Range } from './ranges.ts';
import { titleOf } from '../languages.ts';
import { hex, tableFiles } from './files.ts';

/** A place as its source names it, before the cities of the directory are matched. */
export type RawPlace = [region: string, subdivision: string | null, name: string, longitude: number, latitude: number];
/** One line of the pinned table. */
export interface RawChunk {
  family: Family;
  places: RawPlace[];
  rows: PlaceRow[];
}

const notice =
  'IP Geolocation by DB-IP (https://db-ip.com), licensed under CC BY 4.0. Cities and subdivisions were added.';
const chunkSize = 3000;
/** Kilometers around a city within which a place is part of it, and within which one of the same name is the city itself. */
const inside = 5;
const sameName = 50;

export const plainName = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/** The start of a stretch without its trailing zeros, which sorts like the full one. */
export const shortKey = (family: Family, value: bigint) => hex(family, value).replace(/0+$/, '') || '0';

/** Cuts ranges in ascending order into chunks. What lies between two ranges has no place. */
export function* rawChunks(ranges: Iterable<Range & { place?: RawPlace }>): Generator<RawChunk> {
  let chunk: RawChunk | undefined;
  let known = new Map<string, number>();
  let family: Family | undefined;
  let next = 0n;
  let last: string | undefined;
  function* add(start: bigint, place: RawPlace | undefined): Generator<RawChunk> {
    const key = place && JSON.stringify(place);
    if (chunk?.rows.length && key === last) return;
    last = key;
    if (chunk && chunk.rows.length >= chunkSize) {
      yield chunk;
      chunk = undefined;
    }
    if (!chunk) {
      chunk = { family: family!, places: [], rows: [] };
      known = new Map();
    }
    if (place && !known.has(key!)) known.set(key!, chunk.places.push(place) - 1);
    chunk.rows.push([shortKey(family!, start), place ? known.get(key!)! : null]);
  }
  for (const range of ranges) {
    if (range.family !== family) {
      if (family === 6) throw new Error('The ranges of IPv4 come first');
      if (chunk) yield chunk;
      chunk = undefined;
      family = range.family;
      next = 0n;
    }
    if (range.first < next) throw new Error(`The ranges overlap at ${shortKey(range.family, range.first)}`);
    if (range.first > next) yield* add(next, undefined);
    yield* add(range.first, range.place);
    next = range.last + 1n;
  }
  if (chunk) yield chunk;
}

const radians = Math.PI / 180;
/** Finds the city of the directory that a place is, or is part of. A small town elsewhere has none, however near a large city is. */
export function cityReader(cities: Pick<City, 'id' | 'region' | 'names' | 'position'>[]) {
  const cells = new Map<string, { id: string; name: string; position: [number, number] }[]>();
  const cellOf = (region: string, x: number, y: number) => `${region} ${x} ${y}`;
  for (const { id, region, names, position } of cities) {
    const cell = cellOf(region, Math.floor(position[0]), Math.floor(position[1]));
    if (!cells.has(cell)) cells.set(cell, []);
    cells.get(cell)!.push({ id, name: plainName(titleOf({ names }, 'en')), position });
  }
  return (region: string, name: string, position: [number, number]) => {
    const [x, y] = position.map(Math.floor);
    /* A degree of longitude is short near the poles, where 50 kilometers span more of them. */
    const reach = Math.ceil(sameName / (111 * Math.max(0.05, Math.cos(position[1] * radians))));
    /* The source adds a district in parentheses: `Yongsan-dong (Hangang-daero)`. */
    const plain = plainName(name.replace(/\(.*\)/, ''));
    let best: { id: string; other: number; away: number } | undefined;
    for (let column = x - reach; column <= x + reach; column++)
      for (let line = y - 1; line <= y + 1; line++)
        for (const city of cells.get(cellOf(region, ((((column + 180) % 360) + 360) % 360) - 180, line)) ?? []) {
          const away = kilometers(position, city.position);
          const other = city.name === plain ? 0 : 1;
          if (away > (other ? inside : sameName)) continue;
          if (!best || other < best.other || (other === best.other && away < best.away))
            best = { id: city.id, other, away };
        }
    return best?.id;
  };
}

/** The published chunks of the pinned table. A reader needs the index and one chunk for any address. */
export function placeFiles(table: string, cities: City[]) {
  const cityAt = cityReader(cities);
  const kept = new Map<string, Place>();
  const read = (raw: RawPlace) => {
    const key = raw.join('|');
    const known = kept.get(key);
    if (known) return known;
    const [country, subdivision, name, longitude, latitude] = raw;
    const city = cityAt(country, name, [longitude, latitude]);
    const place: Place = {
      country,
      ...(subdivision ? { subdivision } : {}),
      name,
      position: [longitude, latitude],
      ...(city ? { city } : {}),
    };
    kept.set(key, place);
    return place;
  };
  return tableFiles(
    'places',
    table
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const { family, places, rows }: RawChunk = JSON.parse(line);
        return { family, content: { places: places.map(read), rows } satisfies Omit<PlaceChunk, 'version'> };
      }),
    notice,
  );
}
