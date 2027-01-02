import assert from 'node:assert/strict';
import test from 'node:test';
import type { City, NumberChunk } from '../src/formats.ts';
import { loadSource } from '../src/load.ts';
import { territoryReader } from '../src/numbers/load.ts';
import { data } from '../src/paths.ts';
import { buildNumbers, cut, placeReader } from '../src/publish/numbers.ts';
import { numbersOf, readPrefixes } from '../src/refresh/numbers.ts';
import { called } from './transport-sample.ts';

const city = (id: string, name: string, subdivision: string): City => ({
  id,
  region: id.slice(0, 2),
  ...called(name),
  subdivision,
  position: [0, 0],
});

test('a start that says the same as a shorter one is left out, and one that takes a name back stays', () => {
  const name = readPrefixes('# comment\n  # comment\n\n861|One\n8612|One\n8613|\n86131|Two\n');
  assert.deepEqual(numbersOf({ name }, {}), {
    places: [called('One'), called('Two')],
    carriers: [],
    prefixes: { 861: [0, null], 8613: [null, null], 86131: [1, null] },
  });
  assert.throws(() => readPrefixes('861'), /Not a prefix/);
});

test('a place and a carrier of different lengths are both known at the longer start', () => {
  const { prefixes } = numbersOf({ name: readPrefixes('861301|There') }, { name: readPrefixes('8613|Carrier') });
  assert.deepEqual(prefixes, { 8613: [null, 0], 861301: [0, 0] });
});

test('a city counts only in the state that the place names', () => {
  const cities = [
    city('us-springfield-il', 'Springfield', 'IL'),
    city('us-springfield-ma', 'Springfield', 'MA'),
    city('us-saint-joseph', 'Saint Joseph', 'MO'),
    city('us-monroe', 'Monroe', 'LA'),
    city('jp-date', 'Date', '07'),
    ...['Sapporo', 'Hakodate', 'Otaru'].map((name) => city(`jp-${name.toLowerCase()}`, name, '01')),
  ];
  const start = (region: string, name: string) => ({ digits: '1', region, place: called(name) });
  const starts = [
    ...['Sapporo', 'Hakodate', 'Otaru'].map((name) => start('jp', `${name}, Hokkaido`)),
    start('us', 'Saint Joseph, LA'),
  ];
  const read = placeReader(starts, cities);
  const cityOf = (region: string, name: string) => read(start(region, name), called(name)).city;
  assert.equal(cityOf('us', 'Springfield, IL'), 'us-springfield-il');
  assert.equal(cityOf('us', 'Springfield, OH'), undefined);
  assert.equal(cityOf('us', 'Saint Joseph, LA'), undefined);
  assert.equal(cityOf('jp', 'Sapporo, Hokkaido'), 'jp-sapporo');
  assert.equal(cityOf('jp', 'Date, Hokkaido'), undefined);
});

test('a file that is cut keeps what the shorter start says', () => {
  const carrier = called('Carrier');
  const starts = [
    { digits: '86', carrier },
    ...Array.from({ length: 4000 }, (_, index) => ({ digits: `861${String(index).padStart(4, '0')}`, carrier })),
  ];
  const files = cut(starts, '86');
  assert.ok(files.every(([, inside]) => inside.length <= 3000));
  for (const [digits, [first]] of files) assert.deepEqual(first.carrier, carrier, digits);
  assert.ok(files.some(([digits]) => digits === '869'));
});

test('a territory is named only when every number with the start belongs to it', () => {
  const territoryOf = territoryReader();
  assert.equal(territoryOf('852'), 'hk');
  assert.equal(territoryOf('1'), undefined);
  assert.equal(territoryOf('1212'), 'us');
  assert.equal(territoryOf('1416'), 'ca');
  assert.equal(territoryOf('77'), 'kz');
});

const source = loadSource(data);
const files = buildNumbers(source);
const originOf = (digits: string) => {
  const starts: string[] = JSON.parse(files.get('numbers/index.json')!).files;
  const file = starts.find((start) => digits.startsWith(start))!;
  const { places, carriers, prefixes }: NumberChunk = JSON.parse(files.get(`numbers/${file}.json`)!);
  for (let length = digits.length; length >= file.length; length--) {
    const found = prefixes[digits.slice(0, length)];
    if (found) return { place: places[found[0] ?? -1], carrier: carriers[found[1] ?? -1] };
  }
};

test('known numbers are in their city and with their carrier', () => {
  for (const [digits, place, brand] of [
    ['8613016681234', 'cn-shantou', 'china-unicom'],
    ['861012345678', 'cn-beijing', undefined],
    ['12125551234', 'us-new-york', undefined],
    ['442079460000', 'gb-london', undefined],
    ['81312345678', 'jp-tokyo', undefined],
    ['5511312345678', 'br-sao-paulo', undefined],
    ['85291234567', undefined, 'three-hk'],
    ['34600000000', undefined, 'vodafone-es'],
  ] as const) {
    const { place: from, carrier } = originOf(digits)!;
    assert.deepEqual([from?.city, carrier?.brand], [place, brand], digits);
  }
});

test('no file starts with the digits of another', () => {
  const starts: string[] = JSON.parse(files.get('numbers/index.json')!).files;
  const known = new Set(starts);
  for (const start of starts)
    for (let length = 1; length < start.length; length++) assert.ok(!known.has(start.slice(0, length)), start);
});
