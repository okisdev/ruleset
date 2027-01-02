import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPage } from '../src/publish/page.ts';
import { transportFiles } from '../src/publish/transport.ts';
import { load, sample } from './sample.ts';
import { called, city } from './transport-sample.ts';

const files = sample();
const { iata: _, icao: __, brand: ___, ...rest } = files['airports/hk.json']['hong-kong-airport'];
files['airports/hk.json']['kai-tak-airport'] = { ...rest, status: 'closed', ...called('Kai Tak Airport') };
files['travel/airport-stations.json'] = [{ place: 'airport', airport: 'hk-hong-kong-airport' }];
const source = load(files);
const network = city();
network.manifest.aliases = ['City rail'];
network.operators = [{ id: 'hkia' }, { id: 'csl' }];
const page = buildPage(
  source,
  new Map(),
  new Map([
    ['contacts/cards.json', '{"books":{}}'],
    ['catalog/flight-days.json', '{"total":0}'],
    ...transportFiles([network], source.directory.brands, { stations: new Set(), served: source.served }),
  ]),
);

test('the page knows a network by its names, what it can do, who runs it and the airports it reaches', () => {
  assert.equal(page.transport.length, 1);
  const [{ capabilities, ...entry }] = page.transport;
  assert.deepEqual(entry, {
    id: 'xx-city',
    names: { en: 'Sample City', 'zh-Hans': '样本市', 'zh-Hant': '樣本市' },
    aliases: ['City rail'],
    regions: ['xx'],
    modes: ['metro', 'bus'],
    numbers: '^R\\d+$',
    timezone: 'Asia/Hong_Kong',
    airports: ['hk-hong-kong-airport'],
    operators: ['hkia', 'csl'],
  });
  assert.ok(capabilities.includes('plan') && capabilities.includes('boards'));
});

test('the page has every airport under its own identifier, those that closed too', () => {
  assert.deepEqual(
    page.airports.map(({ id, iata, status }) => [id, iata, status]),
    [
      ['hk-hong-kong-airport', 'HKG', undefined],
      ['hk-kai-tak-airport', undefined, 'closed'],
    ],
  );
  assert.ok(page.airports.every((airport) => !('sources' in airport) && !('checked' in airport)));
});
