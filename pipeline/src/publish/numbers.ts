import { createHash } from 'node:crypto';
import type { Brand, City, NumberChunk, NumberIndex, NumberPlace } from '../formats.ts';
import { titleOf } from '../languages.ts';
import type { Source } from '../load.ts';
import { plainName } from '../networks/places.ts';
import { carrierKey, type NumberStart } from '../numbers/load.ts';

const notice =
  'Made from the geocoding and carrier data of libphonenumber (https://github.com/google/libphonenumber), Copyright The Libphonenumber Authors, licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0). Cities, brands and Chinese names were added.';
const largestFile = 3000;
/** The part of the people, or of the cities in Australia, that a subdivision needs among those found for a state to count as it. A digit of Australia stands for several. */
const leastShare = (region: string) => (region === 'au' ? 0.1 : 0.5);

type Place = NonNullable<NumberStart['place']>;

/** `Springfield, IL` and `Suzano - SP` as the name and the state. Australia gives none, and its first digit stands for a group of them. */
function partsOf(place: Place, region: string, digits: string) {
  const name = titleOf(place, 'en');
  const [, city, state] = /^(.*?)(?:, | - )([^,]+)$/.exec(name) ?? [name, name];
  return { city: plainName(city), state: state ?? (region === 'au' ? digits[2] : undefined) };
}

/** Finds the city of a place by its name. The state counts, and what the other places of a state are in says which one that is. */
export function placeReader(starts: Iterable<NumberStart>, cities: City[]) {
  const named = Map.groupBy(cities, (city) => `${city.region} ${plainName(titleOf(city, 'en'))}`);
  const codes = new Set(cities.map(({ region, subdivision }) => `${region} ${subdivision}`));
  const votes = new Map<string, Map<string, number>>();
  const counted = new Set<string>();
  for (const { digits, region, place } of starts) {
    if (!region || !place) continue;
    const { city, state } = partsOf(place, region, digits);
    const found = named.get(`${region} ${city}`);
    const key = `${region} ${state}`;
    if (!state || found?.length !== 1 || counted.has(`${key} ${city}`)) continue;
    counted.add(`${key} ${city}`);
    const { subdivision = '', population = 1 } = found[0];
    const tally = votes.get(key) ?? new Map<string, number>();
    votes.set(key, tally.set(subdivision, (tally.get(subdivision) ?? 0) + (region === 'au' ? 1 : population)));
  }
  const isIn = (region: string, state: string, { subdivision = '' }: City) => {
    const key = `${region} ${state}`;
    if (codes.has(key)) return state === subdivision;
    const tally = votes.get(key);
    const total = [...(tally?.values() ?? [])].reduce((sum, count) => sum + count, 0);
    return Boolean(tally && (tally.get(subdivision) ?? 0) >= total * leastShare(region));
  };
  return ({ digits, region }: NumberStart, place: Place): NumberPlace => {
    if (!region) return place;
    const { city: name, state } = partsOf(place, region, digits);
    const found = (named.get(`${region} ${name}`) ?? []).filter((city) => !state || isIn(region, state, city));
    const [city] = found.length === 1 ? found : [];
    return {
      region,
      names: { ...city?.names, ...place.names },
      ...(city ? { city: city.id } : {}),
    };
  };
}

/** Finds the brand of a carrier among those that run a network in the territory. */
export function carrierReader(
  brands: Brand[],
  carriers: { id: string; region: string | null }[],
  named: Map<string, string>,
) {
  const known = new Map(brands.map((brand) => [brand.id, brand]));
  const found = new Map<string, string>();
  for (const { id, region } of carriers) {
    const brand = known.get(id)!;
    const own = region && id.endsWith(`-${region}`) ? id.slice(0, -region.length - 1) : id;
    for (const spelled of [titleOf(brand, 'en'), ...(brand.aliases ?? []), own]) {
      const key = `${region} ${plainName(spelled)}`;
      if (!found.has(key)) found.set(key, id);
    }
  }
  return (region: string | undefined, name: string) =>
    region ? (named.get(carrierKey(region, name)) ?? found.get(`${region} ${plainName(name)}`)) : undefined;
}

/** Cuts the starts of a calling code into files, each with everything that a number in it needs. */
export function cut(starts: NumberStart[], digits: string): [digits: string, starts: NumberStart[]][] {
  if (starts.length <= largestFile) return [[digits, starts]];
  const own = starts.find((start) => start.digits === digits);
  return Array.from({ length: 10 }, (_, digit) => `${digits}${digit}`).flatMap((next) => {
    const inside = starts.filter((start) => start.digits.startsWith(next));
    const all = own && inside[0]?.digits !== next ? [{ ...own, digits: next }, ...inside] : inside;
    return all.length ? cut(all, next) : [];
  });
}

/** The files behind the place and the carrier of a phone number. */
export function buildNumbers({ numbers, subjects, directory }: Pick<Source, 'numbers' | 'subjects' | 'directory'>) {
  const brandOf = carrierReader(directory.brands, subjects.carriers, numbers.brands);
  const chunks = [...numbers.starts].flatMap(([code, starts]) => {
    const placeOf = placeReader(starts, subjects.cities);
    return cut(starts, code).map(([digits, inside]) => {
      const places = new Map<string, number>();
      const carriers = new Map<string, number>();
      const at = (known: Map<string, number>, entry: object | undefined) => {
        if (!entry) return null;
        const key = JSON.stringify(entry);
        if (!known.has(key)) known.set(key, known.size);
        return known.get(key)!;
      };
      const prefixes = inside.map((start) => {
        const { region, place, carrier } = start;
        const brand = carrier && brandOf(region, titleOf(carrier, 'en'));
        return [
          start.digits,
          [
            at(places, place && placeOf(start, place)),
            at(carriers, carrier && { ...(region ? { region } : {}), ...carrier, ...(brand ? { brand } : {}) }),
          ],
        ];
      });
      const read = (known: Map<string, number>) => [...known.keys()].map((key) => JSON.parse(key));
      return { digits, places: read(places), carriers: read(carriers), prefixes: Object.fromEntries(prefixes) };
    });
  });
  const files = chunks.map(({ digits }) => digits).sort();
  const version = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 12);
  return new Map([
    ...chunks.map(({ digits, ...chunk }): [string, string] => [
      `numbers/${digits}.json`,
      JSON.stringify({ version, notice, ...chunk } satisfies NumberChunk),
    ]),
    ['numbers/index.json', JSON.stringify({ version, notice, files } satisfies NumberIndex)] as [string, string],
  ]);
}
