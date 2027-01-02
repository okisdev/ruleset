import { replace } from '@okisdev/foundation/node';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { download } from '../download.ts';
import type { Hotel } from '../formats.ts';
import { namesOf } from '../spelling.ts';
import { data } from '../paths.ts';
import type { Hotels } from '../subjects/hotels.ts';
import { type Feature, fileOf, type Properties, recentRuns, regionOf, round } from './crawl.ts';

/** A hotel group: its file in the crawl, and the brand behind each name that the crawl gives. */
export interface Group {
  spider: string;
  /** A crawl with fewer hotels was cut short. */
  least: number;
  /** Every crawl misses some hotels, so that all within reach count together. */
  joined?: boolean;
  brands: Record<string, string>;
  /** What the crawl calls the brand of a hotel. */
  brandOf: (properties: Properties) => string | undefined;
  /** Where the crawl gives only the brand as the name. */
  nameOf?: (properties: Properties) => string | undefined;
  /** The site writes names and cities in capitals. */
  loud?: boolean;
  /** The brands of hotels that the crawl files under none or under another, by their names. */
  named?: [name: RegExp, brand: string][];
  /** Who has the hotels that no brand is known for. Without it they stay out. */
  rest?: string;
  /** Brands of others whose rooms the group only sells. */
  sold?: string[];
  /** Tests and hotels of others, by their names. */
  left?: RegExp;
  /** The crawl gives no page of the hotel itself. */
  pageless?: boolean;
  /** The language in the address of a page, and what stands there for English. */
  local?: [language: RegExp, english: string];
  /** Hotels that the site puts in the wrong territory. */
  moved?: Record<string, string>;
  /** Hotels that the site puts far away, with a sign missing or the two degrees swapped. */
  placed?: Record<string, Hotel['position']>;
}

const root = join(data, 'generated/hotels');
const version = join(data, 'generated/hotels.json');
/** How many crawls to look through for a complete one. */
const tries = 24;
const largestChange = 0.2;

const ihgPage = ({ website = '' }: Properties) =>
  /^https:\/\/[^/]+\/([^/]+)\/.*\/([a-z\d]+)\/hoteldetail$/.exec(website) ?? [];
/** The code of a hotel, which some crawls give as the address of its page. */
const idOf = (properties: Properties) =>
  properties.ref?.includes('/') === false ? properties.ref.toLowerCase() : ihgPage(properties)[2];
/** `Hotel Toulon Centre (Opening January 2027)` and `ECHO Suites Nokomis - Opening Early 2027`. */
const planned = /\((opening|coming soon|[a-z]+ 20\d\d\))|- opening .*20\d\d$/i;
const brandField = ({ brand }: Properties) => brand;

export const groups: Group[] = [
  {
    spider: 'ihg_hotels',
    least: 6500,
    brandOf: (properties) => ihgPage(properties)[1],
    brands: {
      armyhotels: 'ihg-army-hotels',
      atwellsuites: 'atwell-suites',
      avidhotels: 'avid-hotels',
      candlewood: 'candlewood-suites',
      crowneplaza: 'crowne-plaza',
      evenhotels: 'even-hotels',
      'garner-hotels': 'garner-hotels',
      'holiday-inn-the-niu': 'holiday-inn',
      holidayinn: 'holiday-inn',
      holidayinnclubvacations: 'holiday-inn-club-vacations',
      holidayinnexpress: 'holiday-inn-express',
      holidayinnresorts: 'holiday-inn',
      hotelindigo: 'hotel-indigo',
      intercontinental: 'intercontinental',
      kimptonhotels: 'kimpton',
      'noted-collection': 'noted-collection',
      regent: 'regent',
      'ruby-hotels': 'ruby-hotels',
      spnd: 'ihg',
      staybridge: 'staybridge-suites',
      vignettecollection: 'vignette-collection',
      voco: 'voco',
    },
    moved: { plsgc: 'tc', plsgr: 'tc', zuhgz: 'cn' },
  },
  {
    spider: 'marriott_hotels',
    least: 8500,
    brandOf: brandField,
    local: [/\.com\/[a-z-]+\//, '.com/'],
    brands: {
      'AC Hotel': 'ac-hotels',
      Aloft: 'aloft',
      'Bulgari Hotels': 'bulgari-hotels',
      'City Express': 'city-express',
      Courtyard: 'courtyard',
      'Delta Hotels': 'delta-hotels',
      'Design Hotels': 'design-hotels',
      'Edition Hotels': 'edition-hotels',
      Element: 'element-hotels',
      'Fairfield Inn': 'fairfield',
      'Four Points Express': 'four-points-flex',
      'Four Points by Sheraton': 'four-points',
      'Gaylord Hotels': 'gaylord-hotels',
      'Le Méridien': 'le-meridien',
      Marriott: 'marriott',
      'Marriott Beach Apartments': 'apartments-by-marriott-bonvoy',
      'Marriott Executive Apartments': 'marriott-executive-apartments',
      'Marriott Vacation Club': 'marriott-vacation-club',
      Moxy: 'moxy',
      'Protea Hotel': 'protea-hotels',
      Renaissance: 'renaissance-hotels',
      'Residence Inn': 'residence-inn',
      Sheraton: 'sheraton',
      'SpringHill Suites': 'springhill-suites',
      'St. Regis': 'st-regis',
      'The Ritz-Carlton': 'ritz-carlton',
      'TownePlace Suites': 'towneplace-suites',
    },
  },
  {
    spider: 'hilton',
    least: 9000,
    brandOf: brandField,
    named: [
      [/^Hampton /, 'hampton'],
      [/LivSmart Studios/, 'livsmart-studios'],
      [/Outset (Collection )?by Hilton/, 'outset-collection'],
      [/Apartments by Hilton|Apartment Collection by Hilton/, 'apartment-collection-by-hilton'],
      [/^YOTEL/, 'select-by-hilton'],
    ],
    rest: 'hilton',
    local: [/\.com\/[a-z-]+\/hotels\//, '.com/en/hotels/'],
    sold: ['AutoCamp', 'Small Luxury Hotels of the World'],
    left: /^EXPLORA /,
    brands: {
      Canopy: 'canopy',
      Conrad: 'conrad',
      'Curio Collection': 'curio-collection',
      DoubleTree: 'doubletree',
      'Embassy Suites': 'embassy-suites',
      Graduate: 'graduate-hotels',
      Hampton: 'hampton',
      Hilton: 'hilton',
      'Hilton Garden Inn': 'hilton-garden-inn',
      'Hilton Grand Vacations': 'hilton-grand-vacations',
      'Home2 Suites': 'home2-suites',
      'Homewood Suites': 'homewood-suites',
      LXR: 'lxr-hotels',
      Motto: 'motto-by-hilton',
      NoMad: 'nomad-hotels',
      Signia: 'signia',
      'Spark by Hilton': 'spark-by-hilton',
      'Tapestry Collection': 'tapestry-collection',
      Tempo: 'tempo-by-hilton',
      Tru: 'tru-by-hilton',
      'Waldorf Astoria': 'waldorf-astoria',
    },
  },
  {
    spider: 'hyatt',
    least: 1550,
    brandOf: brandField,
    named: [
      [/^Impression .* by Secrets$/, 'impression-by-secrets'],
      [/^The Standard/, 'the-standard'],
      [/^Dream /, 'dream-hotels'],
      [/^Hyatt on the Bund/, 'hyatt'],
    ],
    rest: 'hyatt',
    sold: ['Hyatt Partners'],
    moved: { sjuzs: 'pr' },
    brands: {
      Alila: 'alila',
      'Alua Hotels & Resorts': 'alua',
      Andaz: 'andaz',
      'Bahia Principe Hotels & Resorts': 'bahia-principe',
      'Breathless Resorts & Spas': 'breathless-resorts',
      'Bunkhouse Hotels': 'bunkhouse',
      'Caption by Hyatt': 'caption-by-hyatt',
      'Destination by Hyatt': 'destination-by-hyatt',
      'Dream Hotels': 'dream-hotels',
      Dreams: 'dreams-resorts',
      'Grand Hyatt': 'grand-hyatt',
      'Hyatt Centric': 'hyatt-centric',
      'Hyatt Hotels': 'hyatt',
      'Hyatt House': 'hyatt-house',
      'Hyatt Place': 'hyatt-place',
      'Hyatt Regency': 'hyatt-regency',
      'Hyatt Select': 'hyatt-select',
      'Hyatt Studios': 'hyatt-studios',
      'Hyatt Vacation Club': 'hyatt-vacation-club',
      'Hyatt Vivid': 'hyatt-vivid',
      'Hyatt Zilara': 'hyatt-zilara',
      'Hyatt Ziva': 'hyatt-ziva',
      'JdV by Hyatt': 'jdv-by-hyatt',
      'Me and All Hotels': 'me-and-all-hotels',
      Miraval: 'miraval',
      'Park Hyatt': 'park-hyatt',
      Secrets: 'secrets-resorts',
      Sunscape: 'sunscape-resorts',
      'The Standard': 'the-standard',
      'The StandardX': 'the-standard',
      'The Unbound Collection by Hyatt': 'unbound-collection',
      'Thompson Hotels': 'thompson-hotels',
      'Unscripted by Hyatt': 'unscripted-by-hyatt',
      UrCove: 'urcove',
      Zoëtry: 'zoetry',
    },
  },
  {
    spider: 'accor',
    least: 5700,
    brandOf: brandField,
    local: [/\/index\.[a-z-]+\./, '/index.en.'],
    named: [
      [/^Grand Mercure/i, 'grand-mercure'],
      [/^Mövenpick/i, 'movenpick'],
      [/^Fairmont/, 'fairmont'],
      [/-MGallery/, 'mgallery'],
      [/^SLS /, 'sls-hotels'],
      [/^Hyde /, 'hyde-hotels'],
      [/^The Hoxton/, 'the-hoxton'],
      [/Delano /, 'delano-hotels'],
      [/Morgans Originals/i, 'morgans-originals'],
      [/Faena /, 'faena'],
      [/^Orient Express /, 'orient-express'],
      [/Emblems Collection/, 'emblems-collection'],
    ],
    rest: 'accor',
    sold: ['Angsana', 'Banyan Tree', 'Dhawa'],
    left: /\btest\b|^(Cassia|Garrya|Homm|IntercityHotel|Jaz|Maxx|Steigenberger|Zleep) |Partner of ALL/i,
    brands: {
      '21c Museum Hotels': '21c-museum-hotels',
      '25hours Hotels': '25hours',
      Adagio: 'adagio',
      'Art Series': 'art-series',
      'BreakFree Hotels': 'breakfree',
      Fairmont: 'fairmont',
      'Handwritten Collection': 'handwritten-collection',
      Ibis: 'ibis',
      'Ibis Budget': 'ibis-budget',
      'Ibis Styles': 'ibis-styles',
      'JO&JOE': 'jo-and-joe',
      MGallery: 'mgallery',
      'Mama Shelter': 'mama-shelter',
      Mantis: 'mantis',
      'Mantra Hotels': 'mantra',
      Mercure: 'mercure',
      'Mondrian Hotel': 'mondrian',
      Mövenpick: 'movenpick',
      Novotel: 'novotel',
      'Peppers Hotels': 'peppers',
      Pullman: 'pullman',
      Raffles: 'raffles-hotels',
      'Rixos Hotels': 'rixos',
      'SO/': 'so-hotels',
      Sofitel: 'sofitel',
      Swissôtel: 'swissotel',
      TRIBE: 'tribe',
      'The Sebel': 'the-sebel',
      greet: 'greet',
      hotelF1: 'hotelf1',
    },
  },
  {
    spider: 'wyndham',
    least: 8200,
    brandOf: brandField,
    placed: {
      56060: [-77.3596, 43.0637],
      56706: [-115.0609, 36.2379],
      57406: [6.6448, 49.7448],
      57876: [-119.4778, 49.8821],
      58882: [29.1024, 37.9529],
      59071: [69.3293, 41.2413],
      59370: [-86.8206, 33.5133],
      60432: [-115.388, 35.6123],
      60606: [104.92, 25.11],
      61220: [-81.7149, 12.5138],
      61298: [112.9155, 27.8656],
      64315: [14.4237, 35.9532],
    },
    sold: ['Caesars Rewards', 'Wyndham Vacation Clubs', 'sports-illustrated'],
    brands: {
      AmericInn: 'americinn',
      Baymont: 'baymont',
      'Days Inn': 'days-inn',
      Dazzler: 'dazzler',
      'Dolce Hotels and Resorts': 'dolce',
      'ECHO Suites': 'echo-suites',
      'Esplendor by Wyndham': 'esplendor',
      'Hawthorn Suites': 'hawthorn-suites',
      'Howard Johnson': 'howard-johnson',
      'La Quinta Inn': 'la-quinta',
      'Microtel Inn & Suites': 'microtel',
      Ramada: 'ramada',
      'Registry Collection': 'registry-collection',
      'Super 8': 'super-8',
      TRYP: 'tryp',
      'Trademark Collection': 'trademark-collection',
      Travelodge: 'travelodge-by-wyndham',
      'Vienna House': 'vienna-house',
      Wingate: 'wingate',
      Wyndham: 'wyndham',
      'Wyndham Alltra': 'wyndham-alltra',
      'Wyndham Garden': 'wyndham-garden',
      'Wyndham Grand': 'wyndham-grand',
      waterwalk: 'waterwalk',
    },
  },
  {
    spider: 'choice_hotels',
    least: 6500,
    joined: true,
    pageless: true,
    brandOf: brandField,
    /* The crawl misses most of WoodSpring, which is listed by hand. */
    sold: ['Circus Circus', 'El Cid', 'Home', 'Penn', 'SSAW', 'Stopover', 'Westgate', 'WoodSpring Suites'],
    brands: {
      'Ascend Hotel Collection': 'ascend-hotel-collection',
      'Cambria Hotel': 'cambria-hotels',
      Clarion: 'clarion',
      'Comfort Inn': 'comfort-inn',
      'Comfort Suites': 'comfort-suites',
      Country: 'country-inn-suites',
      'Econo Lodge': 'econo-lodge',
      Everhome: 'everhome-suites',
      'MainStay Suites': 'mainstay-suites',
      'Park Inn': 'radisson-americas',
      'Park Plaza': 'radisson-americas',
      'Quality Inn': 'quality-inn',
      Radisson: 'radisson-americas',
      'Radisson Blu': 'radisson-americas',
      'Radisson Individuals': 'radisson-americas',
      'Radisson RED': 'radisson-americas',
      RocketFuel: 'choice-hotels',
      'Rodeway Inn': 'rodeway-inn',
      'Sleep Inn': 'sleep-inn',
      'Suburban Extended Stay Hotel': 'suburban-studios',
    },
  },
  {
    spider: 'best_western',
    least: 3500,
    joined: true,
    brandOf: brandField,
    named: [[/WorldHotels/, 'worldhotels']],
    moved: { 83607: 'gg', 83731: 'gg', 83745: 'je', 83942: 'im', 84276: 'je', 87102: 'eh' },
    brands: {
      '@HOME': 'at-home-by-best-western',
      Aiden: 'aiden',
      'BW Premier Collection': 'bw-premier-collection',
      'BW Signature Collection': 'bw-signature-collection',
      'Best Western': 'best-western',
      'Best Western Plus': 'best-western-plus',
      'Best Western Premier': 'best-western-premier',
      'Executive Residency': 'executive-residency',
      'Sure Hotel': 'sure-hotel',
      'Sure Hotel Collection': 'sure-hotel',
      'Sure Hotel Studio': 'sure-hotel',
      SureStay: 'surestay',
      'SureStay Collection': 'surestay',
      'SureStay Plus': 'surestay',
      'SureStay Studio': 'surestay',
      Vib: 'best-western',
      WorldHotels: 'worldhotels',
    },
  },
  {
    spider: 'radisson_hotels',
    least: 850,
    brandOf: brandField,
    named: [[/^Golden Tulip/, 'golden-tulip']],
    rest: 'jinjiang',
    moved: { gbjerwtr: 'je', nolyrpol: 'sj' },
    brands: {
      'Art’otel': 'art-otel',
      'Country Inn & Suites by Radisson': 'radisson',
      'Park Inn': 'park-inn',
      'Park Inn & Suites by Radisson': 'park-inn',
      'Park Plaza': 'park-plaza',
      Prizeotel: 'prize-by-radisson',
      Radisson: 'radisson',
      'Radisson Blu': 'radisson-blu',
      'Radisson Collection': 'radisson-collection',
      'Radisson Individuals': 'radisson-individuals',
      'Radisson RED': 'radisson-red',
    },
  },
  {
    spider: 'louvre_hotels',
    least: 1000,
    brandOf: brandField,
    nameOf: ({ branch }) => branch,
    loud: true,
    rest: 'sarovar',
    brands: {
      Campanile: 'campanile',
      'Golden Tulip': 'golden-tulip',
      'Hôtel Première Classe': 'premiere-classe',
      'Kyriad Hotels': 'kyriad',
    },
  },
  {
    spider: 'routeinn_jp',
    least: 360,
    brandOf: () => 'Route Inn',
    nameOf: (properties) => {
      const branch = properties['branch:en']?.replace(/ ?- *([^-]+?) *-$/, ' ($1)');
      return branch && /^(route inn|grandvrio)/i.test(branch) ? branch : branch && `Hotel Route Inn ${branch}`;
    },
    brands: { 'Route Inn': 'route-inn' },
  },
  {
    spider: 'super_hotel_jp',
    least: 180,
    brandOf: ({ name }) => name,
    nameOf: (properties) => `${properties['name:ja']}${properties.branch}`,
    brands: { 'Super Hotel': 'super-hotel' },
  },
];

const tidy = (text: string) =>
  text
    .replace(/^Independent \(SPHC\) /, '')
    .replace(/\s*\|\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
/** `CAMPANILE LYON SUD` as `Campanile Lyon Sud`. A word without a vowel, such as `KPG`, is an abbreviation. */
const calm = (text: string) =>
  tidy(text).replaceAll(/(?<![\p{L}\p{M}\d])\p{Lu}{2,}(?![\p{L}\p{M}\d])/gu, (word, at: number) =>
    at && /^(SUR|DE|DU|DES|SOUS|ET|BY|OF|AND)$/.test(word)
      ? word.toLowerCase()
      : /[^BCDFGHJKLMNPQRSTVWXZ]/.test(word)
        ? word[0] + word.slice(1).toLowerCase()
        : word,
  );
/** `71 chemin de la Cristole, 84140 AVIGNON` ends with the city, after the postal code, and `北海道旭川市宮下通` starts with it. */
function cityIn(address = '') {
  const japanese =
    /^(?:東京都|北海道|(?:京都|大阪)府|.{2,3}県)?(?:.{1,4}?郡(?!山?市|上市)(.+?[町村])|(.+?市市?)|(.+?区))/.exec(
      address,
    );
  if (japanese) return japanese[1] ?? japanese[2] ?? japanese[3];
  const [, city = ''] = /(?:^|[\s,])(?:\S*\d\S*\s+(?:[A-Z]{2}\s+(?=\S))?)?([^\d,]+)$/.exec(address) ?? [];
  return city === city.toUpperCase()
    ? city.toLowerCase().replaceAll(/(?<![\p{L}\p{M}'’])\p{L}/gu, (letter) => letter.toUpperCase())
    : city;
}

/** The hotels of a crawl by brand. One that is listed under two brands belongs to the one its name starts with. */
export function hotelsOf(
  features: Feature[],
  {
    brands,
    brandOf,
    nameOf = ({ name }) => name,
    loud,
    named = [],
    rest,
    sold = [],
    left,
    local,
    pageless,
    moved = {},
    placed = {},
  }: Omit<Group, 'spider' | 'least'>,
) {
  const found = new Map<string, { brand: string; hotel: Omit<Hotel, 'names'> & { name: string } }>();
  const unknown = new Set<string>();
  const unread: string[] = [];
  for (const { properties, geometry } of features) {
    const id = idOf(properties);
    const called = brandOf(properties);
    const spoken = loud ? calm : tidy;
    const name = spoken(nameOf(properties) ?? '');
    if (!id || left?.test(name) || properties.opening_date || planned.test(name)) continue;
    const own = named.find(([pattern]) => pattern.test(name))?.[1];
    if (!own && called && sold.includes(called)) continue;
    const brand = own ?? (called ? brands[called] : rest);
    if (!brand) {
      unknown.add(called ?? name);
      continue;
    }
    const page = pageless ? undefined : properties.website?.replace(/^http:/, 'https:');
    const url = page && local ? page.replace(...local) : page;
    const region = moved[id] ?? regionOf(properties);
    if (!geometry || !region || !name || name.includes('${')) {
      unread.push(url ?? id);
      continue;
    }
    const spelled = (text: string) => text.toLowerCase().replaceAll(/[^a-z]/g, '');
    const fits = (brand: string) => (spelled(name).startsWith(spelled(brand)) ? brand.length : 0);
    const other = found.get(id);
    if (other && fits(other.brand) >= fits(brand)) continue;
    const [longitude, latitude] = geometry.coordinates;
    const { phone, 'addr:street_address': street, 'addr:postcode': postcode, 'addr:full': full } = properties;
    const address = spoken(full ?? [street, postcode].filter(Boolean).join(', '));
    found.set(id, {
      brand,
      hotel: {
        id,
        region,
        name,
        city: spoken(properties['addr:city'] ?? cityIn(full)) || name,
        ...(address ? { address } : {}),
        ...(phone ? { phone: tidy(phone) } : {}),
        ...(url ? { url } : {}),
        position: placed[id] ?? [round(longitude), round(latitude)],
      },
    });
  }
  /* `Comfort Inn` alone does not tell one from another. */
  const names = Map.groupBy(found.values(), ({ hotel }) => hotel.name);
  for (const { hotel } of [...names.values()].filter(({ length }) => length > 1).flat())
    if (!hotel.name.includes(hotel.city.split(',')[0])) hotel.name += ` ${hotel.city}`;
  const hotels: Hotels = new Map();
  for (const { brand, hotel } of [...found.values()].sort((a, b) => a.hotel.id.localeCompare(b.hotel.id, 'en'))) {
    const { id, region, name, ...rest } = hotel;
    hotels.set(brand, [...(hotels.get(brand) ?? []), { id, region, names: namesOf({ name }, region), ...rest }]);
  }
  return { hotels, unknown: [...unknown], unread };
}

/** One hotel on each line, so that a change of one shows as one. */
export const fileText = (hotels: Hotel[]) =>
  `{\n${hotels.map(({ id, ...hotel }) => `  ${JSON.stringify(id)}: ${JSON.stringify(hotel)}`).join(',\n')}\n}\n`;

/** The newest complete crawl, with what the shorter ones after it say about its hotels and new ones. */
async function newest({ spider, least, joined }: Group) {
  const recent = await recentRuns();
  const known = new Set<string | undefined>();
  const found: Feature[] = [];
  for (const run of recent.slice(0, tries)) {
    /* A crawl that was cut short may have no file or half of one. */
    const features = await download(fileOf(run, spider), 300_000)
      .then((file): Feature[] => JSON.parse(String(file)).features)
      .catch((): Feature[] => []);
    console.log(`${spider} ${run}: ${features.length}`);
    const more = features.filter(({ properties }) => !known.has(idOf(properties)));
    found.push(...more);
    for (const { properties } of more) known.add(idOf(properties));
    if (!joined && features.length >= least) return { run, features: found };
  }
  if (joined && found.length >= least) return { run: recent[0], features: found };
  throw new Error(`${spider}: none of the last ${tries} crawls is complete`);
}

if (import.meta.main) {
  const accept = process.argv.includes('--accept');
  const crawls: Record<string, string> = {};
  const all: Hotels = new Map();
  for (const group of groups) {
    const { run, features } = await newest(group);
    const { hotels, unknown, unread } = hotelsOf(features, group);
    if (unknown.length) throw new Error(`${group.spider}: no brand for ${unknown.join(', ')}`);
    for (const url of unread) console.log(`Not read, add it by hand: ${url}`);
    crawls[group.spider] = run;
    for (const [brand, entries] of hotels) all.set(brand, [...(all.get(brand) ?? []), ...entries]);
  }
  const before = existsSync(root)
    ? new Map(
        readdirSync(root).map((file) => [
          file.slice(0, -'.json'.length),
          Object.keys(JSON.parse(readFileSync(join(root, file), 'utf8'))).length,
        ]),
      )
    : new Map<string, number>();
  for (const [brand, total] of before) {
    const now = all.get(brand)?.length ?? 0;
    if (!accept && Math.abs(now - total) > Math.max(10, total * largestChange))
      throw new Error(`${brand}: ${total} hotels became ${now}. Pass --accept once that is confirmed.`);
  }
  mkdirSync(root, { recursive: true });
  for (const brand of before.keys()) if (!all.has(brand)) rmSync(join(root, `${brand}.json`));
  for (const [brand, entries] of all) {
    await replace(join(root, `${brand}.json`), fileText(entries));
    console.log(`${brand}: ${entries.length}`);
  }
  await replace(version, `${JSON.stringify({ crawls }, null, 2)}\n`);
}
