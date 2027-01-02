import assert from 'node:assert/strict';
import test from 'node:test';
import { called, line, netOf, place } from '../../pipeline/test/transport-sample.ts';
import { openNetwork } from '../src/transport/data.ts';
import { findIn } from '../src/transport/find.ts';
import { serveNetworks } from './published.ts';

const ids = (list: { id: string }[]) => list.map(({ id }) => id);

test('a code comes before a name, a name before the start of one, and a busy place before a quiet one', () => {
  const code = (value: string, to?: string) => ({ scheme: 'sign', value, ...(to ? { to } : {}) });
  const net = netOf({
    entry: { counts: { services: 2 } } as never,
    places: [
      place('inside', 0, 0, called('Old Park')),
      place('start', 0, 0, called('Park Road')),
      place('busy', 0, 0, called('Park Lane')),
      place('whole', 0, 0, called('Park')),
      place('code', 0, 0, { ...called('Elsewhere'), codes: [code('PARK')] }),
      place('former', 0, 0, { ...called('Nowhere'), codes: [code('PARK', '2026-01-01')] }),
      place('other', 0, 0, {
        names: { en: 'Somewhere', ja: '公園' },
        reading: 'こうえん',
        road: 'Parkway',
        aliases: ['Green'],
      }),
      place('door', 0, 0, { ...called('Park'), kind: 'entrance' }),
      place('platform', 0, 0, { ...called('Park'), kind: 'platform' }),
    ],
    lines: [line('a', { ...called('Park Line'), sign: 'P' }), line('b', { codes: [code('PARK')] })],
    patterns: [
      { id: 'a.1', lines: ['a'], calls: ['busy', 'whole'] },
      { id: 'b.1', lines: ['b'], calls: ['busy', 'whole'] },
    ],
    operators: [{ id: 'parks', ...called('Park Trains', '公园铁路', '公園鐵路') }],
  });
  const found = findIn(net, ' PÀRK ', 9);
  assert.deepEqual(ids(found.places), ['code', 'whole', 'busy', 'start', 'other', 'inside']);
  assert.deepEqual([ids(found.lines), ids(found.operators)], [['b', 'a'], ['parks']]);
  assert.deepEqual(ids(findIn(net, 'park', 2).places), ['code', 'whole']);
  for (const text of ['公園', 'こうえん', 'green']) assert.deepEqual(ids(findIn(net, text, 9).places), ['other'], text);
  for (const text of ['', '  ', 'nothing'])
    assert.deepEqual(findIn(net, text, 9), { places: [], lines: [], operators: [] });
});

test('stations, stops and lines of every network are found by what people call them', async () => {
  serveNetworks();
  const cases: Record<string, [text: string, place: string | undefined, line?: string][]> = {
    'sg-transit': [
      ...['Orchard', 'NS22', 'ns22', 'TE14', '乌节', '烏節'].map((text): [string, string] => [text, 'sg-q2641398']),
      ['09023', 'sg-stop-09023'],
      ['190', undefined, 'sg-bus-190'],
      ['14E', undefined, 'sg-bus-14e'],
      ['NS', undefined, 'sg-north-south-line'],
    ],
    'hk-transit': [
      ...['EXC', 'EXH', '會展', '会展'].map((text): [string, string] => [text, 'hk-exh']),
      ['屯門泳池', 'hk-250'],
      ['Central', 'hk-cen'],
      ['東鐵', undefined, 'hk-east-rail-line'],
      ['614P', undefined, 'hk-light-rail-614p'],
    ],
    'cn-rail': [
      ...['济南西', '濟南西站', 'EII', 'jgk'].map((text): [string, string] => [text, 'cn-jgk']),
      ...['京沪高铁', '京滬高鐵'].map((text): [string, undefined, string] => [
        text,
        undefined,
        'cn-jinghu-high-speed-railway',
      ]),
      ['3002', undefined, 'cn-jinghu-high-speed-line'],
    ],
    'jp-rail': [
      ['JY01', 'jp-tokyo-jr-east'],
      ['にっぽり', 'jp-nippori-jr-east'],
      ['東海道新幹線', undefined, 'jp-tokaido-shinkansen'],
    ],
  };
  for (const [id, asked] of Object.entries(cases)) {
    const net = await openNetwork(id);
    for (const [text, station, line] of asked) {
      const { places, lines } = findIn(net, text, 4);
      if (station) assert.equal(places[0]?.id, station, `${id} ${text}`);
      if (line) assert.equal(lines[0]?.id, line, `${id} ${text}`);
    }
  }
  const japan = await openNetwork('jp-rail');
  assert.ok(ids(findIn(japan, '梅田', 4).places).includes('jp-osaka-umeda-complex'));
  assert.ok(findIn(japan, '川内', 4).places.some(({ subdivision }) => subdivision === 'jp-46'));
  assert.equal(findIn(japan, 'Yui Rail', 4).operators[0]?.id, 'yui-rail');
  assert.equal(findIn(await openNetwork('hk-transit'), 'MTR', 4).operators[0]?.id, 'mtr');
});

test('a reading is found in either script of Japanese', async () => {
  serveNetworks();
  const japan = await openNetwork('jp-rail');
  assert.deepEqual(ids(findIn(japan, 'ニッポリ', 4).places), ids(findIn(japan, 'にっぽり', 4).places));
});
