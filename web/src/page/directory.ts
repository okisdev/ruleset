import { textIn, titleOf } from 'atlas-pipeline/languages';
import type {
  Airport,
  CallingCode,
  PageBrand as Brand,
  PageCity as City,
  PageDirectory as Directory,
} from 'atlas-pipeline/formats';
import type { Words } from './words/en.ts';
import { LANGUAGES } from './words/index.ts';

export const BASE = 'https://atlas.harisfox.com/latest/';
/** The place of a brand that no single territory can claim. It has no spot on the map. */
export const NOWHERE = 'none';

const territories = new Map(LANGUAGES.map(({ tag }) => [tag, new Intl.DisplayNames(tag, { type: 'region' })]));
/** The name of a territory without the shorter ones of the map. */
export const standardName = (code: string, { tag }: Words) => territories.get(tag)!.of(code.toUpperCase()) ?? code;
export const placeName = (code: string, words: Words) =>
  (words.place as Record<string, string>)[code] ?? standardName(code, words);
/** Hong Kong and Singapore are listed as territories, which says it all. Tunis and Tunisia share a name in Chinese alone. */
export const isTerritoryItself = (city: City) => city.names.en === placeName(city.region, LANGUAGES[0]);
/** What tells a city from another of the same name in its territory. */
export const cityMark = (city: City, { cities }: Directory, { tag }: Words) =>
  cities.some((other) => other !== city && other.region === city.region && titleOf(other, tag) === titleOf(city, tag))
    ? city.subdivision
    : undefined;
/** The emergency numbers of a place, each with the services it reaches when it does not reach all of them. */
export const emergencyOf = ({ territories }: Directory, place: string, words: Words) =>
  (territories.find(({ region }) => region === place)?.emergency ?? []).map(({ number, use }) =>
    use ? `${number} ${use.map((service) => words.services[service]).join(words.comma)}` : number,
  );
/** The transport networks that reach a place. */
export const networksAt = ({ transport }: Pick<Directory, 'transport'>, place?: string) =>
  place ? transport.filter(({ regions }) => regions.includes(place)) : [];
export const typeName = (type: string | undefined, { types }: Directory, words: Words) =>
  type ? ((words.type as Record<string, string>)[type] ?? textIn(types[type], words.tag) ?? type) : words.kind.other;

export interface About {
  /** What it does, or its site when the catalog does not say. */
  what?: string;
  /** `what` is a code or an address, which means nothing once it is cut. */
  code?: true;
  /** Where it is, as one place or the number of them. */
  where?: string;
}
/** What a brand is and where. Every row and head says it this way. */
export function aboutOf(
  { about, type, regions, domains }: Brand,
  directory: Directory,
  words: Words,
  place?: string,
): About {
  const [home] = place && place !== NOWHERE ? [place] : regions;
  const alone = Boolean(place) || regions.length === 1;
  return {
    what: textIn(about, words.tag) ?? (type ? typeName(type, directory, words) : domains[0]),
    where: home && (alone ? placeName(home, words) : words.regions(regions.length)),
  };
}

export const isAt = ({ regions }: Brand, place: string | undefined) =>
  !place || (place === NOWHERE ? !regions.length : regions.includes(place));

const SIZES: Airport['type'][] = ['hub', 'large', 'medium', 'small', 'seaplane', 'heliport'];
/** The place of an airport in a list, from the largest. */
export const sizeOf = ({ type }: Airport) => SIZES.indexOf(type);
/** How many stations a place has, or all places together. */
export const stationsIn = ({ stations }: Directory, place: string | undefined) =>
  place ? (stations[place] ?? 0) : Object.values(stations).reduce((sum, total) => sum + total, 0);
export const airportsAt = ({ airports }: Directory, place: string | undefined) =>
  place ? airports.filter(({ region }) => region === place) : airports;
/** Brands that only stand for an airport of the directory, which is listed instead. */
export const operators = ({ airports }: Directory) => new Set(airports.map(({ brand }) => brand));

/** The calling code that a full number starts with. */
const codeOf = (digits: string, { callingCodes }: Directory) =>
  callingCodes.find(({ code }) => digits.startsWith(code))?.code;
/** The territory of a full number, when no other shares its calling code. */
export function territoryOf(digits: string, { callingCodes }: Directory) {
  const sharing = callingCodes.filter(({ code }) => digits.startsWith(code));
  return sharing.length === 1 ? sharing[0].region : undefined;
}
/** A full number with its calling code apart. */
export function numberText(digits: string, directory: Directory) {
  const code = codeOf(digits, directory) ?? '';
  return `+${code} ${digits.slice(code.length)}`.trim();
}

/** North America tells its members apart by area code, so theirs belongs to the calling code. */
export const callingCode = ({ code, areas }: CallingCode) =>
  `+${code}${code === '1' && areas.length ? ` ${areas.join(', ')}` : ''}`;
