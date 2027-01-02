import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSource } from '../src/load.ts';
import { data } from '../src/paths.ts';
import { load, sample } from './sample.ts';
import { called } from './transport-sample.ts';

const hongKong = () => sample()['cities/hk.json']['hong-kong'];

test('an airport carries the names of the city it refers to', () => {
  const { cities, airports } = load(sample()).subjects;
  assert.equal(cities[0].id, 'hk-hong-kong');
  assert.deepEqual(airports[0].city, { id: 'hk-hong-kong', ...called('Hong Kong', '香港') });
});

test('an airport may name a city that is not listed', () => {
  const files = sample();
  const lantau = called('Lantau', '大屿山', '大嶼山');
  files['airports/hk.json']['hong-kong-airport'].city = lantau;
  assert.deepEqual(load(files).subjects.airports[0].city, lantau);
});

for (const [name, change, message] of [
  [
    'an unknown city',
    (files) => (files['airports/hk.json']['hong-kong-airport'].city = 'hk-kowloon'),
    /no city is called hk-kowloon/,
  ],
  [
    'a position outside the world',
    (files) => (files['cities/hk.json']['hong-kong'].position = [22.3, 114.1]),
    /position is/,
  ],
  [
    'a full subdivision code',
    (files) => (files['cities/hk.json']['hong-kong'].subdivision = 'CN-GD'),
    /subdivision is/,
  ],
  [
    'a time zone that nobody keeps',
    (files) => (files['cities/hk.json']['hong-kong'].timezone = 'Asia/Kowloon'),
    /is not a time zone/,
  ],
  [
    'one item for two cities',
    (files) => (files['cities/hk.json'].kowloon = hongKong()),
    /Q8646 is already hk-hong-kong/,
  ],
  [
    'an id with capitals',
    (files) => (files['cities/hk.json'].Kowloon = { ...hongKong(), wikidata: 'Q1' }),
    /an id has/,
  ],
] as [string, (files: any) => void, RegExp][]) {
  test(`${name} is refused`, () => {
    const files = sample();
    change(files);
    assert.throws(() => load(files), message);
  });
}

test('a Traditional name keeps the characters that places are written with', () => {
  const { cities } = loadSource(data).subjects;
  const converted = cities.flatMap(({ id, names }) =>
    /[鬆裏裡佈巖羣峯佔]/.test(names['zh-Hant'] ?? '') ? [`${id} ${names['zh-Hant']}`] : [],
  );
  assert.deepEqual(converted, []);
});
