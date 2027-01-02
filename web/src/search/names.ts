import type { Airport, PageBrand as Brand, PageCity as City, PageDirectory as Directory } from 'atlas-pipeline/formats';
import { isTerritoryItself, NOWHERE, placeName, sizeOf, standardName } from '../page/directory.ts';
import { AIRPORT, KINDS, kindOf, RAILWAY, TRAVEL } from '../page/kinds.ts';
import type { Route } from '../page/route.ts';
import { LANGUAGES } from '../page/words/index.ts';
import { AROUND, type Hit, INSIDE, START, type Subject, WHOLE, WORD } from './hit.ts';
import { byScript, isHan, plain, wordsOf } from './text.ts';

/** Words that many entries share, such as the names of a territory, so that a search reads them once. */
type Around = Set<string>;

interface Entry extends Pick<Hit, 'key' | 'to' | 'subject' | 'weight'> {
  names: string[];
  /** A code, which counts as the name but not as much. */
  code?: string;
  words: string[];
  /** Words that describe it without naming it, such as what it is. */
  around: Around[];
  /** The names of each place it is in. */
  homes: Around[];
  /** Added when the whole of a name was typed. */
  prominence: number;
}

const unique = (values: string[]) => [...new Set(values.map(plain))];
export const airportRoute = ({ region, id }: Airport): Route => ({ place: region, kind: TRAVEL.id, airport: id });
export const cityRoute = ({ id, region }: Pick<City, 'id' | 'region'>): Route => ({ place: region, city: id });
export const brandRoute = (brand: Brand, place?: string): Route => ({
  place: place ?? (brand.regions.length === 1 ? brand.regions[0] : undefined),
  id: brand.id,
});
const WEIGHTS = [60, 25, 1, 0, 0, 0];
export const airportWeight = (airport: Airport) => WEIGHTS[sizeOf(airport)];
export const brandWeight = (brand: Brand) => brand.regions.length + (brand.icon ? 1 : 0) + (brand.phones ? 1 : 0);
export const brandKey = ({ id }: Pick<Brand, 'id'>) => `brand ${id}`;
export const airportKey = ({ id }: Airport) => `airport ${id}`;
export const cityKey = ({ id }: Pick<City, 'id'>) => `city ${id}`;
export const placeKey = (place: string) => `place ${place}`;
export const networkKey = (network: string) => `network ${network}`;

/** What people call a territory besides its names. */
const CALLED: Record<string, string[]> = { ae: ['uae'], gb: ['uk', 'britain', 'england'], us: ['usa', 'america'] };

/** Finds places, categories, airports, transport networks and brands by their names in any language. */
export function nameReader(directory: Directory) {
  const spellings = new Map<string, string[]>();
  const placeNames = (code: string) => {
    if (!spellings.has(code))
      spellings.set(
        code,
        unique([
          ...(CALLED[code] ?? []),
          ...LANGUAGES.flatMap((words) => [placeName(code, words), standardName(code, words)]),
        ]),
      );
    return spellings.get(code)!;
  };
  const typeNames = new Map(
    Object.entries(directory.types).map(([type, names]) => [
      type,
      unique([
        names.name,
        names.zh,
        names.zhHant,
        ...LANGUAGES.map((words) => (words.type as Record<string, string>)[type] ?? names[words.field]),
      ]),
    ]),
  );
  const shared = new Map<string, Around>();
  const aroundOf = (key: string, texts: () => string[]): Around => {
    if (!shared.has(key)) shared.set(key, new Set(texts().flatMap((text) => [text, ...wordsOf(text)])));
    return shared.get(key)!;
  };
  const aroundPlace = (place: string) => aroundOf(`place ${place}`, () => [place, ...placeNames(place)]);
  const aroundType = (type: string) => aroundOf(`type ${type}`, () => typeNames.get(type) ?? []);
  const entry = (
    key: string,
    to: Route,
    subject: Subject,
    names: string[],
    around: Around[],
    weight: number,
    prominence: number,
    homes: Around[] = [],
  ): Entry => ({
    key,
    to,
    subject,
    names,
    words: names.flatMap(wordsOf),
    around,
    homes,
    weight,
    prominence,
  });

  const places = [
    ...new Set([
      ...directory.brands.flatMap(({ regions }) => regions),
      ...directory.airports.map(({ region }) => region),
    ]),
  ];
  const sizes = new Map<string, number>();
  for (const { regions } of directory.brands)
    for (const region of regions) sizes.set(region, (sizes.get(region) ?? 0) + 1);
  const busiest = new Map<string, number>();
  for (const airport of directory.airports) {
    const { id } = airport.city;
    if (id) busiest.set(id, Math.max(busiest.get(id) ?? 0, airportWeight(airport)));
  }
  const present = new Set(directory.brands.map(({ type }) => type));
  const entries: Entry[] = [
    ...places.map((place) => ({
      ...entry(placeKey(place), { place }, { place }, placeNames(place), [], 380 + (sizes.get(place) ?? 0), 2000),
      code: place,
    })),
    ...KINDS.flatMap(({ id, types }) => [
      entry(`kind ${id}`, { kind: id }, { kind: id }, unique(LANGUAGES.map(({ kind }) => kind[id])), [], 200, 900),
      ...types
        .filter((type) => types.length > 1 && (type === AIRPORT || present.has(type)))
        .map((type) =>
          entry(`kind ${id} ${type}`, { kind: id, type }, { kind: id, type }, typeNames.get(type) ?? [], [], 190, 900),
        ),
    ]),
    ...directory.cities.flatMap((city) => {
      if (isTerritoryItself(city)) return [];
      const names = unique([city.name, city.zh, city.zhHant]);
      const size = city.population ?? 0;
      const weight = Math.max(busiest.get(city.id) ?? 0, size >= 1e6 ? 40 : size >= 1e5 ? 10 : 0);
      return entry(
        cityKey(city),
        cityRoute(city),
        { city },
        names,
        [aroundPlace(city.region)],
        weight,
        weight > 1 ? 500 : 50,
      );
    }),
    ...directory.airports.map((airport) => {
      const { name, zh, zhHant, city, region } = airport;
      return entry(
        airportKey(airport),
        airportRoute(airport),
        { airport },
        unique([name, zh, zhHant]),
        [
          aroundOf(`city ${city.name} ${city.zh} ${city.zhHant}`, () => unique([city.name, city.zh, city.zhHant])),
          aroundPlace(region),
          aroundType(AIRPORT),
        ],
        airportWeight(airport),
        100,
      );
    }),
    ...directory.transport.map((network) =>
      entry(
        networkKey(network.id),
        { network: network.id },
        { network },
        unique([network.name, network.zh, network.zhHant, ...(network.aliases ?? [])]),
        [
          aroundType(RAILWAY),
          aroundOf(`modes ${network.id}`, () =>
            network.modes.flatMap((mode) => LANGUAGES.map(({ transport }) => plain(transport.modes[mode]))),
          ),
        ],
        150,
        900,
        network.regions.map(aroundPlace),
      ),
    ),
    ...directory.brands.map((brand) =>
      entry(
        brandKey(brand),
        brandRoute(brand),
        { brand },
        unique([brand.name, brand.zh, brand.zhHant, brand.id, ...(brand.aliases ?? [])]),
        [
          aroundType(brand.type ?? ''),
          aroundOf(`kind ${kindOf(brand).id}`, () => LANGUAGES.map(({ kind }) => plain(kind[kindOf(brand).id]))),
        ],
        brandWeight(brand),
        1000,
        brand.regions.filter((place) => place !== NOWHERE).map(aroundPlace),
      ),
    ),
  ];
  const cities = new Map(
    directory.airports.map((airport) => [
      airportKey(airport),
      unique([airport.city.name, airport.city.zh, airport.city.zhHant]),
    ]),
  );
  /** All that an entry is called in one text, which rules most entries out at once. */
  const called = new Map(
    entries.map((entry) => [entry, [...entry.names, entry.code, ...(cities.get(entry.key) ?? [])].join('\n')]),
  );
  /** Han runs its words together, so a place at the front is cut off: `东京机场`, `香港银行`. */
  const heads = new Set([...places.flatMap(placeNames), ...[...cities.values()].flat()].filter(isHan));
  const longest = Math.max(...[...heads].map(({ length }) => length));
  const split = (token: string): string[] => {
    if (!isHan(token)) return [token];
    for (let end = Math.min(longest, token.length - 1); end > 0; end--)
      if (heads.has(token.slice(0, end))) return [token.slice(0, end), token.slice(end)];
    return [token];
  };

  const starts = (words: Iterable<string>, token: string) => {
    for (const word of words) if (word.startsWith(token)) return true;
    return false;
  };
  return (text: string): Hit[] => {
    const query = plain(text.trim()).replace(/\s+/g, ' ');
    const tokens = wordsOf(query);
    if (!tokens.length) return [];
    const apart = tokens.flatMap(byScript).flatMap(split);
    const told = new Map(apart.map((token) => [token, new Map<Around, boolean>()]));
    const tells = (around: Around[], token: string) => {
      const known = told.get(token)!;
      return around.some((words) => {
        if (!known.has(words)) known.set(words, starts(words, token));
        return known.get(words);
      });
    };
    /** Whether every word is in its names, says what it is or names one and the same place. A brand in Hong Kong and Belgium is no answer to `hk b`. */
    const describes = ({ names, words, around, homes }: Entry, own: string) => {
      let places = homes;
      return apart.every((token) => {
        if (tells(around, token)) return true;
        if (
          own.includes(token) &&
          (starts(words, token) || (isHan(token) && names.some((name) => name.includes(token))))
        )
          return true;
        places = places.filter((home) => tells([home], token));
        return places.length > 0;
      });
    };
    const fitOf = (entry: Entry, own: string): number | undefined => {
      if (!own.includes(tokens[0])) return apart.length > 1 && describes(entry, own) ? AROUND : undefined;
      const { key, names, code, words } = entry;
      if (code === query || names.includes(query)) return WHOLE;
      const city = cities.get(key);
      if (names.some((name) => name.startsWith(query)) || city?.includes(query)) return START;
      if (tokens.every((token) => starts(words, token))) return code ? START : WORD;
      if (city?.some((name) => name.startsWith(query))) return WORD;
      if (apart.length > 1 && describes(entry, own)) return AROUND;
      if (query.length > 1 && names.some((name) => name.includes(query))) return INSIDE;
    };
    /** Once the text names the place, how many others a brand is in says nothing. */
    const weightOf = ({ names, weight, prominence, homes }: Entry, fit: number) => {
      if (fit === WHOLE && names.includes(query)) return weight + prominence;
      const placed = fit === AROUND && homes.length > 1 && apart.some((token) => tells(homes, token));
      return placed ? weight - homes.length + 1 : weight;
    };
    return [...called].flatMap(([entry, own]) => {
      const fit = fitOf(entry, own);
      return fit === undefined
        ? []
        : [
            {
              key: entry.key,
              to: entry.to,
              subject: entry.subject,
              fit,
              weight: weightOf(entry, fit),
            },
          ];
    });
  };
}
