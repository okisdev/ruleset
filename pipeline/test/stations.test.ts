import assert from 'node:assert/strict';
import test from 'node:test';
import { type Classes, entryOf, type Known, merged } from '../src/refresh/stations.ts';
import { load, sample } from './sample.ts';
import { called } from './transport-sample.ts';

test('a station refers to its city and is found by its code', () => {
  const [station] = load(sample()).subjects.stations;
  assert.deepEqual([station.id, station.code, station.city], ['hk-adm', 'ADM', 'hk-hong-kong']);
});

for (const [name, change, message] of [
  ['an unknown city', { city: 'hk-kowloon' }, /no city is called hk-kowloon/],
  ['a code that is not the key', { code: 'CEN' }, /the key of a station with a code is its code/],
  ['a kind of its own', { type: 'ferry' }, /type is one of/],
  ['a position outside the world', { position: [22.2, 114.1] }, /position is/],
] as [string, object, RegExp][]) {
  test(`${name} is refused`, () => {
    const files = sample();
    Object.assign(files['stations/hk.json'].adm, change);
    assert.throws(() => load(files), message);
  });
}

test('Wikidata adds stations to those listed by hand, the best known first', () => {
  const files = sample();
  files['stations/hk.json'].adm.wikidata = 'Q1';
  const own = { type: 'metro', ...called('Example'), position: [126.9, 37.5] };
  files['generated/stations/hk.json'] = { q1: { links: 9 } };
  files['generated/stations/kr.json'] = {
    q2: { ...own, links: 3 },
    q3: { ...own, ...called('Example', '例'), links: 12 },
  };
  const { all, places } = load(files).stations;
  assert.deepEqual(
    all.map(({ id }) => id),
    ['kr-q3', 'hk-adm', 'kr-q2'],
  );
  const [first, second] = places.get('kr')!;
  assert.deepEqual([first.names, first.local], [{ en: 'Example', 'zh-Hans': '例', 'zh-Hant': '例' }, ['ko']]);
  assert.deepEqual([second.names, second.wikidata], [{ en: 'Example' }, 'Q2']);
  files['generated/stations/jp.json'] = { q2: { ...own, links: 3 } };
  assert.throws(() => load(files), /stands in two territories/);
});

const classes: Classes = {
  station: new Set(['Q55488', 'Q928830']),
  metro: new Set(['Q928830']),
  tram: new Set(['Q3']),
};
const known = (own: Partial<Known> = {}): Known => ({
  classes: ['Q55488'],
  countries: [],
  states: ['Q55654238'],
  position: [127, 37.5],
  labels: { en: 'Example Station (Seoul)', ko: '보기역' },
  links: 2,
  ...own,
});
const read = (own?: Partial<Known>, region = 'kr') => entryOf(known(own), region, classes, '2026-12-28');

test('a station counts when it is open', () => {
  assert.deepEqual(read(), {
    type: 'railway',
    names: { en: 'Example Station', ko: '보기역' },
    position: [127, 37.5],
    links: 2,
  });
  assert.equal(read({ classes: ['Q928830'] })?.type, 'metro');
  assert.equal(read({ states: ['Q11639308'] }), undefined);
  assert.equal(read({ opened: '2027-03-01' }), undefined);
  assert.equal(read({ states: [] }), undefined);
  assert.ok(read({ states: [], coded: true }));
  assert.equal(read({ states: [], coded: true, gone: true }), undefined);
  assert.equal(read({ labels: { en: 'Example Signal', ko: '보기신호장' } }), undefined);
});

test('a depot of North America needs a line, and a name drops its state', () => {
  assert.equal(read({}, 'us'), undefined);
  assert.deepEqual(read({ served: true, labels: { en: 'Example station, Ohio' } }, 'us')?.names, {
    en: 'Example station',
  });
});

test('a tram stop is a station only where light rail is meant', () => {
  assert.equal(read({ classes: ['Q3'] }), undefined);
  assert.equal(read({ classes: ['Q3'] }, 'tw')?.type, 'light-rail');
});

test('stations of one name at one spot are one', () => {
  const at = (longitude: number, links: number, name = 'Example Station') =>
    ({ type: 'metro', ...called(name), position: [longitude, 37.5], links }) as const;
  const found = merged(
    [
      ['Q1', { ...at(127, 1), position: [127, 37.5] }],
      ['Q2', { ...at(127.002, 5, 'Example metro station'), position: [127.002, 37.5] }],
      ['Q3', { ...at(128, 1), position: [128, 37.5] }],
    ],
    'kr',
  );
  assert.deepEqual(
    found.map(([item]) => item),
    ['Q2', 'Q3'],
  );
});
