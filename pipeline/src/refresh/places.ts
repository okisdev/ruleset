import { replace } from '@okisdev/foundation/node';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip, gzipSync } from 'node:zlib';
import { isTerritory } from '../directory/territories.ts';
import { download, ifPublished } from '../download.ts';
import { type RawPlace, rawChunks } from '../networks/places.ts';
import { type Family, parseAddress, type Range } from '../networks/ranges.ts';
import { digest } from '../archives.ts';
import { cacheFile, type PlaceSnapshot } from '../networks/snapshot.ts';
import { cache, data } from '../paths.ts';
import { known } from './networks.ts';
import { boundaries, readBoundaries, subdivisionReader } from './subdivisions.ts';

const source = (month: string) => `https://download.db-ip.com/free/dbip-city-lite-${month}.csv.gz`;
const patience = 600_000;
const largestChange = 0.2;

/** The cells of one line. Only names are quoted. */
export const cellsOf = (line: string) =>
  line.includes('"')
    ? [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(
        ([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain,
      )
    : line.split(',');

type SubdivisionAt = ReturnType<typeof subdivisionReader>;

/** Reads one line of the source as a range with its place. */
export function placeReader(subdivisionAt: SubdivisionAt) {
  const kept = new Map<string, RawPlace | undefined>();
  return (line: string): Range & { place?: RawPlace } => {
    const [start, end, , country, state, city, latitude, longitude, ...rest] = cellsOf(line);
    const [first, last] = [parseAddress(start), parseAddress(end ?? '')];
    const position: [number, number] = [Number(longitude), Number(latitude)];
    if (
      !first ||
      first.family !== last?.family ||
      first.value > last.value ||
      rest.length ||
      position.some(Number.isNaN)
    )
      throw new Error(`Not a range with a place: ${line}`);
    const key = `${country}|${state}|${city}|${position.join('|')}`;
    if (!kept.has(key)) {
      const region = country.toLowerCase();
      kept.set(
        key,
        city && isTerritory(region)
          ? [region, subdivisionAt(region, position, state) ?? null, city, ...position]
          : undefined,
      );
    }
    return { family: first.family, first: first.value, last: last.value, place: kept.get(key) };
  };
}

/** The newest release, which appears in the first days of a month. */
export async function newest() {
  const now = new Date();
  const months = [0, 1].map((back) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7),
  );
  const content = await ifPublished(source(months[0]), patience);
  if (content) return { month: months[0], content };
  return { month: months[1], content: await download(source(months[1]), patience) };
}

async function refresh(accept: boolean) {
  const [{ month, content }, areas] = await Promise.all([newest(), download(boundaries, patience)]);
  const read = placeReader(subdivisionReader(readBoundaries(areas)));
  const ranges: ReturnType<typeof read>[] = [];
  const wanted = Object.entries(known).map(([address, country]) => ({ address, country, ...parseAddress(address)! }));
  for await (const line of createInterface({ input: Readable.from([content]).pipe(createGunzip()) })) {
    if (!line) continue;
    const range = read(line);
    ranges.push(range);
    for (const { address, country, family, value } of wanted)
      if (
        range.family === family &&
        range.first <= value &&
        value <= range.last &&
        range.place?.[0] !== country.toLowerCase()
      )
        throw new Error(`${address} should be in ${country}, not ${range.place?.[0]}`);
  }

  const rows = { 4: 0, 6: 0 };
  const lines = [...rawChunks(ranges)].map((chunk) => {
    rows[chunk.family] += chunk.rows.length;
    return `${JSON.stringify(chunk)}\n`;
  });
  const file = join(data, 'generated/networks/places.json');
  const before: PlaceSnapshot | undefined = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
  for (const family of [4, 6] as Family[]) {
    if (!rows[family]) throw new Error(`No places for IPv${family}`);
    if (accept || !before) continue;
    if (Math.abs(rows[family] - before.rows[family]) > before.rows[family] * largestChange)
      throw new Error(`IPv${family} went from ${before.rows[family]} to ${rows[family]} rows`);
  }

  const packed = gzipSync(lines.join(''), { level: 9 });
  const snapshot: PlaceSnapshot = { release: `places-${month}`, rows, files: { place: digest(packed) } };
  mkdirSync(cache, { recursive: true });
  await replace(join(cache, 'place.jsonl.gz'), packed);
  await replace(cacheFile('place', snapshot.files.place), packed);
  await replace(file, `${JSON.stringify(snapshot, null, 2)}\n`);
}

if (import.meta.main) {
  try {
    await refresh(process.argv.includes('--accept'));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
