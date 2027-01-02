import assert from 'node:assert/strict';
import test from 'node:test';
import type { Feature } from '../src/refresh/crawl.ts';
import { calm, newestComplete, placeChecker, storesOf } from '../src/refresh/stores.ts';
import { readStores, storeFiles } from '../src/stores.ts';

const fits = placeChecker([
  { region: 'jp', position: [139.69, 35.69] },
  { region: 'hk', position: [114.17, 22.32] },
]);
const store = (ref: string, position: [number, number] | null, properties = {}): Feature => ({
  properties: { ref, brand: 'Example', name: 'Example', 'brand:wikidata': 'Q1', 'addr:country': 'JP', ...properties },
  geometry: position && { coordinates: position },
});
const listed = (first: Feature[], second: Feature[] = [], whole?: true) => {
  const crawls = new Map([
    ['first', first],
    ['second', second],
  ]);
  return storesOf({ items: ['Q1'], spiders: ['first', 'second'], whole }, crawls, fits);
};

test('a store keeps what tells it from the others', () => {
  const { places } = listed([
    store('1', [139.70001, 35.70004], {
      branch: '大山ＳＳ',
      'addr:city': 'TOKYO',
      'addr:full': '<b>東京都</b>６－１ ｱｳﾄﾚｯﾄ, null',
      phone: '+81 3-1234-5678;+81 3-0000-0000',
    }),
    store('2', [139.8, 35.8]),
  ]);
  assert.deepEqual(places.get('jp'), [
    {
      id: '1',
      name: '大山SS',
      city: 'Tokyo',
      address: '東京都 6-1 アウトレット',
      phone: '+81 3-1234-5678',
      position: [139.7, 35.7],
    },
    { id: '2', position: [139.8, 35.8] },
  ]);
});

test('other brands, a missing position and one outside the territory stay out', () => {
  const { places, left } = listed([
    store('1', [139.7, 35.7], { 'brand:wikidata': 'Q2' }),
    store('2', null),
    store('3', [35.7, 139.7]),
    store('4', [2.35, 48.86]),
  ]);
  assert.equal(places.size, 0);
  assert.equal(left, 3);
});

test('one spot is one store, and a second crawl adds only what the first one misses', () => {
  const { places } = listed(
    [store('1', [139.7, 35.7]), store('1-shop', [139.7, 35.7]), store('2', [139.7005, 35.7])],
    [store('a', [139.7001, 35.7001]), store('b', [139.9, 35.9])],
  );
  assert.deepEqual(
    places.get('jp')!.map(({ id }) => id),
    ['1', '2', 'b'],
  );
});

test('the pharmacy and the fuel of a store are not stores', () => {
  const { places } = listed(
    [
      store('1-pharmacy', [139.7, 35.7]),
      store('1', [139.7, 35.7]),
      store('9', [139.702, 35.7]),
      store('2', [139.8, 35.8], { name: 'Example Petrol' }),
    ],
    [],
    true,
  );
  assert.deepEqual(
    places.get('jp')!.map(({ id }) => id),
    ['1'],
  );
});

test('stores without a code of their own keep apart, and Hong Kong is not China', () => {
  const { places } = listed([
    store('', [139.7, 35.7]),
    store('', [139.8, 35.8]),
    store('9', [114.18, 22.31], { 'addr:country': 'CN', phone: '+852 2345 6789' }),
  ]);
  assert.equal(new Set(places.get('jp')!.map(({ id }) => id)).size, 2);
  assert.equal(places.get('hk')!.length, 1);
});

test('a name does not repeat the brand', () => {
  const { places } = listed([
    store('1', [139.7, 35.7], { name: 'Example - Boucher Road' }),
    store('2', [139.8, 35.8], { name: 'Example 2' }),
  ]);
  assert.deepEqual(
    places.get('jp')!.map((own) => 'name' in own && own.name),
    ['Boucher Road', '2'],
  );
});

test('a page stands for a missing code, and a list of phones for its first', () => {
  const { places } = listed([
    store('https://www.example.com/station/example-stryn/', [139.7, 35.7], { phone: '02-870-5710,091-002-7748' }),
  ]);
  assert.deepEqual(places.get('jp'), [{ id: 'example-stryn', phone: '02-870-5710', position: [139.7, 35.7] }]);
});

test('the mobile number of a person who runs a store stays out', () => {
  const { places } = listed([
    store('1', [139.7, 35.7], { phone: '+82 10-1234-5678' }),
    store('2', [139.8, 35.8], { phone: '+82 2-333-5588' }),
    store('3', [139.9, 35.9], { phone: '+86 152 3624 2869' }),
  ]);
  assert.deepEqual(
    places.get('jp')!.map(({ phone }) => phone),
    [undefined, '+82 2-333-5588', undefined],
  );
});

test('capitals calm down only when there is nothing else', () => {
  assert.equal(calm('3905 LA VISTA RD.'), '3905 La Vista Rd.');
  assert.equal(calm('60 NW ÉCOLE ST, SW14 7ED'), '60 NW École St, SW14 7ED');
  assert.equal(calm('2105 6TH AVENUE SE'), '2105 6th Avenue SE');
  assert.equal(calm('2142 LASALLE BLVD., SUDBURY, ON, P3A 2A7, CA'), '2142 Lasalle Blvd., Sudbury, ON, P3A 2A7, CA');
  assert.equal(calm("GERAGHTY'S"), "Geraghty's");
  assert.equal(calm('RN 193 CASAMOZZA'), 'RN 193 Casamozza');
  assert.equal(calm('KFC Drive'), 'KFC Drive');
});

test('a crawl that was cut short gives way to the last complete one', () => {
  const runs = [
    { run: 'c', totals: new Map([['x', 40]]) },
    { run: 'b', totals: new Map([['x', 95]]) },
    { run: 'a', totals: new Map([['x', 100]]) },
  ];
  assert.equal(newestComplete(runs, 'x'), 'b');
  assert.equal(newestComplete(runs, 'y'), undefined);
});

test('the name of a store is in the language it is written in, and one called like its brand has none', () => {
  const stores = [
    { id: '1', name: '大山SS', position: [139.7, 35.7] },
    { id: '2', position: [139.8, 35.8] },
  ];
  const table = JSON.stringify({ brand: 'example', region: 'jp', stores });
  assert.deepEqual(
    readStores(table, [{ id: 'example' }], () => true)
      .get('example')
      ?.get('jp'),
    [
      { id: '1', names: { ja: '大山SS' }, local: ['ja'], position: [139.7, 35.7] },
      { id: '2', position: [139.8, 35.8] },
    ],
  );
});

test('the pinned table is refused when a brand, a territory or an ID is wrong', () => {
  const line = (brand: string, region: string, ids: string[]) =>
    JSON.stringify({ brand, region, stores: ids.map((id) => ({ id, position: [0, 0] })) });
  const read = (text: string) => readStores(text, [{ id: 'example' }], (region) => region === 'jp');
  assert.deepEqual([...storeFiles(read(line('example', 'jp', ['1']))).keys()], ['catalog/stores/example/jp.json']);
  assert.throws(() => read(line('other', 'jp', ['1'])), /no brand/);
  assert.throws(() => read(line('example', 'xx', ['1'])), /not a territory/);
  assert.throws(() => read(line('example', 'jp', ['1', '1'])), /stands twice/);
});
