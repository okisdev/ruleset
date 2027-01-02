import assert from 'node:assert/strict';
import test from 'node:test';
import { titleOf } from '../src/languages.ts';
import { loadSource } from '../src/load.ts';
import { data } from '../src/paths.ts';
import { fileText, groups, hotelsOf } from '../src/refresh/hotels.ts';

const hotel = (
  slug: string,
  id: string,
  properties = {},
  coordinates: [number, number] | null = [121.52421, 25.05411],
) => ({
  properties: {
    website: `https://www.example.com/${slug}/hotels/us/en/taipei/${id}/hoteldetail`,
    name: 'Example Taipei',
    'addr:country': 'TW',
    'addr:city': 'Taipei',
    ...properties,
  },
  geometry: coordinates && { coordinates },
});
const example = { ...groups[0], brands: { example: 'example', express: 'example-express' }, moved: { plsgc: 'tc' } };

test('a crawled hotel goes to its brand with a short position', () => {
  const { hotels } = hotelsOf([hotel('example', 'tpeaa', { name: ' Example  Taipei ' })], example);
  assert.deepEqual(hotels.get('example'), [
    {
      id: 'tpeaa',
      region: 'tw',
      names: { en: 'Example Taipei' },
      city: 'Taipei',
      url: 'https://www.example.com/example/hotels/us/en/taipei/tpeaa/hoteldetail',
      position: [121.5242, 25.0541],
    },
  ]);
});

test('a hotel under two brands belongs to the one in its name', () => {
  const name = { name: 'Example Express Taipei' };
  for (const pair of [
    [hotel('example', 'tpeaa', name), hotel('express', 'tpeaa', name)],
    [hotel('express', 'tpeaa', name), hotel('example', 'tpeaa', name)],
  ]) {
    const { hotels } = hotelsOf(pair, example);
    assert.deepEqual([...hotels.keys()], ['example-express']);
  }
});

test('a new brand and a page that was not read are reported', () => {
  const { hotels, unknown, unread } = hotelsOf(
    [
      hotel('new', 'tpeab'),
      hotel('example', 'tpeac', {}, null),
      hotel('example', 'tpead', { name: '${hotelInfo.brandInfo.brandName}' }),
    ],
    example,
  );
  assert.equal(hotels.size, 0);
  assert.deepEqual(unknown, ['new']);
  assert.equal(unread.length, 2);
});

test('a hotel that the site puts in the wrong territory moves', () => {
  const { hotels } = hotelsOf([hotel('example', 'plsgc', { 'addr:country': 'BS' })], example);
  assert.equal(hotels.get('example')![0].region, 'tc');
});

test('hotels of the same name are told apart by their city', () => {
  const named = (id: string, city: string) => hotel('example', id, { name: 'Example Inn', 'addr:city': city });
  const { hotels } = hotelsOf(
    [named('tpeaa', 'Taipei'), named('khhaa', 'Kaohsiung'), hotel('example', 'tpeab')],
    example,
  );
  assert.deepEqual(
    hotels.get('example')!.map(({ names }) => names.en),
    ['Example Inn Kaohsiung', 'Example Inn Taipei', 'Example Taipei'],
  );
});

test('a file holds one hotel on each line', () => {
  const [entries] = hotelsOf([hotel('example', 'tpeaa'), hotel('example', 'tpeab')], example).hotels.values();
  assert.equal(fileText(entries).split('\n').length, 5);
  assert.deepEqual(Object.keys(JSON.parse(fileText(entries))), ['tpeaa', 'tpeab']);
});

test('a hotel goes by its name before the brand in the crawl, and one of nobody goes to the group', () => {
  const group = {
    brands: { Plain: 'plain' },
    brandOf: ({ brand }: { brand?: string }) => brand,
    named: [[/^Grand Plain/, 'grand-plain'] as [RegExp, string]],
    rest: 'group',
    sold: ['Partner'],
    left: /\btest\b/i,
  };
  const listed = (properties: object) => {
    const { hotels, unknown } = hotelsOf(
      [hotel('x', 'x', { ref: 'AB12', website: 'https://www.example.com/ab12', ...properties })],
      group,
    );
    return [...hotels.keys(), ...unknown];
  };
  assert.deepEqual(listed({ brand: 'Plain' }), ['plain']);
  assert.deepEqual(listed({ brand: 'Plain', name: 'Grand Plain Taipei' }), ['grand-plain']);
  assert.deepEqual(listed({}), ['group']);
  assert.deepEqual(listed({ brand: 'New' }), ['New']);
  for (const properties of [
    { brand: 'Partner' },
    { name: 'Test hotel' },
    { name: 'Example Taipei (Opening January 2027)' },
    { opening_date: 'yes' },
  ])
    assert.deepEqual(listed(properties), []);
});

test('names in capitals are written as names, and a bar becomes a comma', () => {
  const group = { ...example, nameOf: ({ branch }: { branch?: string }) => branch, loud: true };
  const read = (branch: string, properties = {}) =>
    hotelsOf([hotel('example', 'tpeaa', { branch, ...properties })], group).hotels.get('example')![0];
  assert.equal(read('CAMPANILE EPINAY SUR ORGE').names.en, 'Campanile Epinay sur Orge');
  assert.equal(read('KPG Example - LA DÉFENSE').names.en, 'KPG Example - La Défense');
  assert.equal(read('Example', { 'addr:city': 'SAINT-OUEN' }).city, 'Saint-Ouen');
  assert.equal(read('Example', { 'addr:street_address': 'Rua 86 | Praia' }).address, 'Rua 86, Praia');
});

test('the city comes from the end of an address, and a territory from the phone number or the postal code', () => {
  const first = (properties: object) =>
    hotelsOf([hotel('example', 'tpeaa', { 'addr:city': undefined, ...properties })], example).hotels.get('example')![0];
  for (const [address, city] of [
    ['71 chemin de la Cristole, 84140 AVIGNON', 'Avignon'],
    ['Stationplein ZW 951, 1117 CE AMSTERDAM', 'Amsterdam'],
    ['59 Rue Example, 59700 MARCQ EN BAROEUL', 'Marcq En Baroeul'],
    ['Vasant Vihar, 110057 New Delhi', 'New Delhi'],
    ['北海道旭川市宮下通11丁目767-3', '旭川市'],
    ['三重県四日市市諏訪栄町3-1', '四日市市'],
    ['奈良県大和郡山市高田町1', '大和郡山市'],
    ['北海道余市郡余市町黒川町1', '余市町'],
    ['静岡市清水区八坂東1丁目20番2', '静岡市'],
    ['東京都台東区上野7-9-14', '台東区'],
  ])
    assert.equal(first({ 'addr:full': address }).city, city);
  assert.equal(first({ 'addr:country': 'CN', phone: '+886 2 7703 8888' }).region, 'tw');
  assert.equal(first({ 'addr:country': 'CN', phone: '+86 21 7703 8888' }).region, 'cn');
  assert.equal(first({ 'addr:country': 'US', 'addr:postcode': '00907' }).region, 'pr');
});

/**
 * What the groups state for their brands: Accor and Wyndham as at the end of 2025, the others as at 30 September 2026.
 * The second number is how many are known where that is less, because no open list of the brand is complete or the group
 * counts hotels that do not carry the brand yet.
 */
const stated: Record<string, [total: number, known?: number]> = {
  'six-senses': [28, 25],
  regent: [11],
  intercontinental: [244],
  'vignette-collection': [46],
  kimpton: [90],
  'hotel-indigo': [201],
  voco: [158],
  'ruby-hotels': [21],
  hualuxe: [28, 18],
  'iberostar-beachfront-resorts': [65],
  'crowne-plaza': [440],
  'even-hotels': [49],
  'holiday-inn-express': [3353],
  'holiday-inn': [1263],
  'garner-hotels': [120],
  'avid-hotels': [89],
  'atwell-suites': [11],
  'staybridge-suites': [359],
  'candlewood-suites': [439],
  'jw-marriott': [135],
  'luxury-collection': [136, 116],
  'ritz-carlton': [127],
  'w-hotels': [71],
  'st-regis': [68],
  'edition-hotels': [23],
  'bulgari-hotels': [9],
  marriott: [629],
  sheraton: [431],
  westin: [252, 237],
  'autograph-collection': [385, 251],
  'renaissance-hotels': [180],
  'tribute-portfolio': [209, 138],
  'le-meridien': [123],
  'delta-hotels': [142],
  'design-hotels': [276],
  'gaylord-hotels': [7],
  'marriott-executive-apartments': [53],
  'outdoor-collection': [36, 18],
  'apartments-by-marriott-bonvoy': [8],
  courtyard: [1375],
  fairfield: [1433],
  'residence-inn': [961],
  'four-points': [436],
  'springhill-suites': [585],
  'towneplace-suites': [606],
  'ac-hotels': [277],
  aloft: [244],
  moxy: [186],
  'element-hotels': [130],
  citizenm: [38, 33],
  'protea-hotels': [65, 64],
  'city-express': [194],
  'four-points-flex': [61],
  studiores: [18, 16],
  'marriott-vacation-club': [95, 70],
  'waldorf-astoria': [40],
  conrad: [53],
  'lxr-hotels': [18],
  'nomad-hotels': [1],
  signia: [6],
  canopy: [51],
  hilton: [623],
  'curio-collection': [216],
  'graduate-hotels': [35],
  doubletree: [724],
  'tapestry-collection': [216],
  'embassy-suites': [266],
  'tempo-by-hilton': [10],
  'outset-collection': [5],
  'motto-by-hilton': [12],
  'hilton-garden-inn': [1187],
  hampton: [3255],
  'tru-by-hilton': [361],
  'spark-by-hilton': [292],
  'homewood-suites': [564],
  'home2-suites': [935],
  'livsmart-studios': [7],
  'apartment-collection-by-hilton': [5],
  'select-by-hilton': [11],
  'hilton-grand-vacations': [126, 112],
  alila: [18],
  andaz: [32],
  'destination-by-hyatt': [26],
  'grand-hyatt': [68],
  miraval: [4, 2],
  'park-hyatt': [51, 50],
  'unbound-collection': [54],
  'thompson-hotels': [19],
  bunkhouse: [9],
  'dream-hotels': [5],
  hyatt: [14],
  'hyatt-centric': [73],
  'hyatt-regency': [248, 247],
  'jdv-by-hyatt': [54],
  'the-standard': [14, 11],
  'caption-by-hyatt': [6],
  'hyatt-house': [152],
  'hyatt-place': [463],
  'me-and-all-hotels': [9],
  'unscripted-by-hyatt': [11],
  'hyatt-select': [10],
  'hyatt-studios': [7],
  urcove: [80, 79],
  'breathless-resorts': [5, 4],
  'dreams-resorts': [28, 27],
  'hyatt-zilara': [4],
  'hyatt-ziva': [9, 8],
  'impression-by-secrets': [2, 1],
  'secrets-resorts': [28],
  zoetry: [6],
  'bahia-principe': [22, 21],
  'hyatt-vivid': [2],
  'sunscape-resorts': [6],
  alua: [34],
  'hyatt-vacation-club': [22, 21],
  'orient-express': [2],
  'raffles-hotels': [24],
  fairmont: [97, 94],
  sofitel: [126, 117],
  'emblems-collection': [1],
  mgallery: [129],
  rixos: [50, 39],
  'sls-hotels': [10, 8],
  'delano-hotels': [5, 4],
  'morgans-originals': [5],
  'so-hotels': [11, 10],
  faena: [4],
  'the-hoxton': [19, 11],
  'hyde-hotels': [9, 8],
  mondrian: [13, 11],
  '25hours': [18],
  '21c-museum-hotels': [6],
  'mama-shelter': [20],
  'jo-and-joe': [13],
  pullman: [159],
  swissotel: [47],
  movenpick: [143],
  'grand-mercure': [87],
  'the-sebel': [38],
  'art-series': [7, 6],
  peppers: [30, 29],
  mantis: [16, 15],
  'handwritten-collection': [44],
  novotel: [625],
  mercure: [1038, 1034],
  adagio: [129],
  mantra: [80],
  tribe: [27],
  ibis: [1242, 1111],
  'ibis-styles': [701, 660],
  'ibis-budget': [592, 585],
  hotelf1: [115, 109],
  breakfree: [22, 19],
  greet: [46],
  'super-8': [1471],
  'days-inn': [1521],
  'travelodge-by-wyndham': [414, 404],
  microtel: [360, 350],
  'howard-johnson': [304],
  'la-quinta': [893, 881],
  ramada: [941, 925],
  baymont: [558, 553],
  americinn: [230, 221],
  wingate: [221, 220],
  'wyndham-alltra': [3],
  'wyndham-garden': [218],
  'trademark-collection': [342, 329],
  tryp: [58],
  wyndham: [234],
  'wyndham-grand': [94],
  dazzler: [19],
  esplendor: [11],
  dolce: [20],
  'vienna-house': [47, 31],
  'registry-collection': [36],
  'echo-suites': [18],
  'hawthorn-suites': [107],
  waterwalk: [11],
  'quality-inn': [1868, 1762],
  clarion: [276, 235],
  'econo-lodge': [618],
  'ascend-hotel-collection': [539, 302],
  'sleep-inn': [429],
  'rodeway-inn': [427],
  'country-inn-suites': [400],
  'mainstay-suites': [157, 155],
  'suburban-studios': [121],
  'cambria-hotels': [79],
  'everhome-suites': [32],
  'radisson-americas': [165, 147],
  'woodspring-suites': [300],
};

test('every brand of a group is listed with about as many hotels as the group states', () => {
  const { hotels } = loadSource(data);
  for (const [brand, [total, known = total]] of Object.entries(stated)) {
    const listed = hotels.get(brand)?.length ?? 0;
    assert.ok(listed >= known, `${brand}: ${listed} of ${total}`);
  }
});

test('every hotel is near a city of its territory', () => {
  const { hotels, subjects } = loadSource(data);
  const cities = Map.groupBy(subjects.cities, ({ region }) => region);
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const far = [...hotels].flatMap(([brand, entries]) =>
    entries
      .filter(({ region, position: [longitude, latitude] }) =>
        cities.get(region)?.every(({ position: [east, north] }) => {
          const across = radians(east - longitude) * Math.cos(radians((north + latitude) / 2));
          return Math.hypot(across, radians(north - latitude)) * 6371 > 330;
        }),
      )
      .map(({ id, names, region }) => `${brand} ${id}: ${titleOf({ names }, 'en')} in ${region}`),
  );
  assert.deepEqual(far, []);
});
