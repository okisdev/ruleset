import { replace } from '@okisdev/foundation/node';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { isTerritory, readTerritories } from '../directory/territories.ts';
import { validation } from '../directory/validation.ts';
import { download, downloadTo } from '../download.ts';
import type { City, Store } from '../formats.ts';
import { kilometers } from '../distance.ts';
import { digest } from '../archives.ts';
import { cacheFile, type StoreSnapshot } from '../networks/snapshot.ts';
import { cache, data } from '../paths.ts';
import type { StoreLine } from '../stores.ts';
import { type Chain, chains, moved, nameless } from './chains.ts';
import { type Feature, fileOf, type Properties, recentRuns, regionOf, round, statisticsOf } from './crawl.ts';

const version = join(data, 'generated/stores.json');
/** How many crawls to compare. One with less than this part of the most stores was cut short. */
const tries = 10;
const complete = 0.9;
const largestChange = 0.2;
/** Kilometers to the nearest city of the territory, beyond which a position is wrong. */
const farthest = 330;
/** Kilometers within which a second crawl means the store that the first one has. */
const same = 0.15;
/** Kilometers within which a store and its parts stand. */
const site = 0.3;
/** A part of a store that some sites list on its own. */
const part = /pharmac|fuel|petrol|showroom|optician|restaurant|bistro|(?<![a-z])(gas|caf[eé])(?![a-z])|-[FP]$/i;

/** `１０` as `10`, on one line. */
const tidy = (text = '') =>
  text
    .replaceAll(/[！-～]|[｡-ﾟ]+/g, (sign) => sign.normalize('NFKC'))
    .replaceAll(/&(amp;)+/g, '&')
    .replaceAll(/<\/?[a-z][^>]*>|\bnull\b|_/gi, ' ')
    .replace(/[\s|]+/g, ' ')
    .replace(/^undefined /, '')
    .replace(/[\s,]+(phone:?)?\s*$/i, '')
    .trim();
/** A mobile number of South Korea or mainland China, which is the one of whoever runs the store. */
const personal = /^\+(82 ?10|86 ?1[3-9]\d).*/;
/** Points of the compass, kinds of roads and numerals that stay in capitals, as do two letters after a comma, which are a state. */
const abbreviation = /^(NE|NW|SE|SW|US|FM|CR|SR|RN|II|III|IV|VI|BP|SS|IC|PLC|LLC)$/;
/** `3905 LA VISTA RD.` as `3905 La Vista Rd.`, when nothing in it is in small letters. */
export const calm = (text: string) =>
  /\p{Ll}/u.test(text)
    ? text
    : text
        .replaceAll(/(?<![\p{L}\p{M}\d'’])\p{Lu}[\p{Lu}\p{M}]+(?![\p{L}\p{M}\d])/gu, (word, at: number) =>
          abbreviation.test(word) || (word.length === 2 && text.slice(0, at).endsWith(', '))
            ? word
            : word[0] + word.slice(1).toLowerCase(),
        )
        .replaceAll(/(?<=\p{Ll})['’]S(?!\p{L})/gu, (ending) => ending.toLowerCase())
        .replaceAll(/(?<=\d)(ST|ND|RD|TH)\b/g, (ending) => ending.toLowerCase());
const plain = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');

/** What tells a store from the others of its brand, or nothing when the crawl has only the brand. */
function nameOf(properties: Properties) {
  const brands = Object.entries(properties).flatMap(([key, value]) =>
    /^brand(:[a-z]{2})?$/.test(key) ? [tidy(value)] : [],
  );
  const said = tidy(properties.branch) || tidy(properties.name);
  if (brands.some((brand) => plain(brand).startsWith(plain(said)))) return '';
  /* `Costa Coffee - Boucher Road`. */
  const brand = brands.find((brand) => brand && said.startsWith(brand) && /[^\p{L}\p{N}]/u.test(said[brand.length]));
  return calm(said.slice(brand?.length ?? 0).replace(/^[\s:|–-]+/, ''));
}

/** Whether a position can be in the territory at all. */
export function placeChecker(cities: Pick<City, 'region' | 'position'>[]) {
  const inside = Map.groupBy(cities, ({ region }) => region);
  return (region: string, position: Store['position']) =>
    (inside.get(region) ?? []).some((city) => kilometers(city.position, position) < farthest);
}

/** The stores of a chain by territory, from its crawls in order. A shop and a pump at one spot are one store. */
export function storesOf(
  { items, spiders, whole }: Chain,
  crawls: Map<string, Feature[]>,
  fits: ReturnType<typeof placeChecker>,
) {
  const places = new Map<string, StoreLine['stores']>();
  const ids = new Set<string>();
  const spots = new Map<string, Store['position'][]>();
  let left = 0;
  const remember = (position: Store['position']) => {
    for (const east of [-1, 0, 1])
      for (const north of [-1, 0, 1]) {
        const cell = [Math.floor(position[0] * 100) + east, Math.floor(position[1] * 100) + north].join();
        if (!spots.has(cell)) spots.set(cell, []);
        spots.get(cell)!.push(position);
      }
  };
  for (const spider of spiders) {
    const added: Store['position'][] = [];
    const taken = new Set<string>();
    for (const { properties, geometry } of crawls.get(spider)!) {
      if (!items.includes(properties['brand:wikidata'] ?? '')) continue;
      const { name, branch, ref, amenity } = properties;
      if (whole && part.test([name, branch, amenity, ref].join(' '))) continue;
      const region = moved.get(`${spider} ${properties.ref}`) ?? regionOf(properties);
      const position =
        geometry && ([round(geometry.coordinates[0]), round(geometry.coordinates[1])] as [number, number]);
      if (!position || !region || !isTerritory(region) || !fits(region, position)) {
        left++;
        continue;
      }
      const spot = position.join();
      const cell = position.map((degrees) => Math.floor(degrees * 100)).join();
      if (
        taken.has(spot) ||
        (spots.get(cell) ?? []).some((other) => kilometers(other, position) < (whole ? site : same))
      )
        continue;
      taken.add(spot);
      if (whole) remember(position);
      else added.push(position);
      /* Some sites have no code but the address of a page. */
      const code = tidy(properties.ref).replace(/^https?:.*\/(?=[^/])|\/$/g, '') || spot;
      const id = ids.has(`${region} ${code}`) ? `${code} ${spot}` : code;
      ids.add(`${region} ${id}`);
      const own = nameless.has(spider) ? '' : nameOf(properties);
      const city = calm(tidy(properties['addr:city']));
      const address = calm(
        tidy(
          properties['addr:full'] ??
            properties['addr:street_address'] ??
            [properties['addr:housenumber'], properties['addr:street']].filter(Boolean).join(' '),
        ),
      );
      const phone = tidy(properties.phone?.split(/[;,/]/)[0]).replace(personal, '');
      if (!places.has(region)) places.set(region, []);
      places.get(region)!.push({
        id,
        ...(own ? { name: own } : {}),
        ...(city ? { city } : {}),
        ...(address ? { address } : {}),
        ...(phone ? { phone } : {}),
        position,
      });
    }
    /* Two stores of one crawl may face each other across a road, so only later crawls look at its spots. */
    added.forEach(remember);
  }
  for (const listed of places.values()) listed.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { places, left };
}

/** The newest crawl of each site that holds about as many stores as the best of the last ones. */
export function newestComplete(runs: { run: string; totals: Map<string, number> }[], spider: string) {
  const most = Math.max(...runs.map(({ totals }) => totals.get(spider) ?? 0));
  return most ? runs.find(({ totals }) => (totals.get(spider) ?? 0) >= most * complete)?.run : undefined;
}

if (import.meta.main) {
  const accept = process.argv.includes('--accept');
  const runs = await Promise.all(
    (await recentRuns()).slice(0, tries).map(async (run) => {
      const { results }: { results: { spider: string; features: number }[] } = JSON.parse(
        String(await download(statisticsOf(run))),
      );
      return { run, totals: new Map(results.map(({ spider, features }) => [spider, features])) };
    }),
  );
  const crawls: Record<string, string> = {};
  const features = new Map<string, Feature[]>();
  const wanted = [...new Set(Object.values(chains).flatMap(({ spiders }) => spiders))].sort();
  for (const spider of wanted) {
    const run = newestComplete(runs, spider);
    if (!run) throw new Error(`${spider}: none of the last ${tries} crawls has a store`);
    crawls[spider] = run;
  }
  const queue = [...wanted];
  mkdirSync(cache, { recursive: true });
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let spider = queue.shift(); spider; spider = queue.shift()) {
        const file = join(cache, `crawl-${crawls[spider]}-${spider}.geojson`);
        if (!existsSync(file)) await downloadTo(fileOf(crawls[spider], spider), file);
        features.set(spider, JSON.parse(readFileSync(file, 'utf8')).features);
      }
    }),
  );
  const checks = validation();
  const cities = [...readTerritories<City>(data, 'cities', checks, isTerritory)].map(({ region, entry }) => ({
    region,
    position: entry.position,
  }));
  const fits = placeChecker(cities);
  const before: StoreSnapshot | undefined = existsSync(version) ? JSON.parse(readFileSync(version, 'utf8')) : undefined;
  const totals: Record<string, number> = {};
  const lines: StoreLine[] = [];
  for (const [brand, chain] of Object.entries(chains).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const { places, left } = storesOf(chain, features, fits);
    const total = [...places.values()].reduce((sum, { length }) => sum + length, 0);
    if (!total) throw new Error(`${brand}: no store has the item ${chain.items.join(' or ')}`);
    const known = before?.totals[brand];
    if (!accept && known && Math.abs(total - known) > Math.max(10, known * largestChange))
      throw new Error(`${brand}: ${known} stores became ${total}. Pass --accept once that is confirmed.`);
    totals[brand] = total;
    for (const [region, stores] of [...places].sort(([a], [b]) => (a < b ? -1 : 1)))
      lines.push({ brand, region, stores });
    console.log(
      `${brand}: ${total} in ${places.size} places${left ? `, ${left} left out without a position in their territory` : ''}`,
    );
  }
  const content = gzipSync(lines.map((line) => `${JSON.stringify(line)}\n`).join(''), { level: 9 });
  const files = { store: digest(content) };
  await replace(cacheFile('store', files.store), content);
  await replace(join(cache, 'store.jsonl.gz'), content);
  const release = `stores-${files.store.slice(0, 12)}`;
  await replace(version, `${JSON.stringify({ release, crawls, totals, files } satisfies StoreSnapshot, null, 2)}\n`);
  console.log(
    `${Object.values(totals).reduce((sum, total) => sum + total, 0)} stores, ${content.length} bytes, ${release}`,
  );
}
