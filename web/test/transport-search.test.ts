import assert from 'node:assert/strict';
import test from 'node:test';
import type { PageDirectory, PageNetwork } from 'atlas-pipeline/formats';
import type { TransportName } from 'atlas-pipeline/transport/model';
import { type Hit, INSIDE, START, WHOLE, WORD } from '../src/search/hit.ts';
import { createSearch, ranked } from '../src/search/index.ts';
import { liveReader } from '../src/search/live.ts';
import * as files from '../src/search/read.ts';
import { hitsIn, insideFirst, nameShards, numberedIn, transportHits, tripHits } from '../src/search/transport.ts';
import { namesIn } from '../src/transport/data.ts';
import { called, line, netOf, place } from '../../pipeline/test/transport-sample.ts';
import { directoryNow, forget, serve, serveNetworks } from './published.ts';

const directory: PageDirectory = directoryNow();
const search = createSearch(directory);
/** What the page lists once every file has arrived. */
async function found(text: string, network?: string) {
  serve();
  const read = liveReader(directory, { ...files, transportNames: namesIn, tripHits, network });
  const live = await read(text)?.();
  return ranked([...(Array.isArray(live) ? live : []), ...search(text)]);
}
const keys = async (text: string, network?: string) => (await found(text, network)).map(({ key }) => key);

const names: TransportName[] = [
  { network: 'east', id: 'a', kind: 'line', ...called('Coast Line', '海岸线', '海岸綫'), code: 'C', weight: 5 },
  { network: 'west', id: 'b', kind: 'station', ...called('Coast Road'), code: '10', weight: 9 },
  { network: 'west', id: 'c', kind: 'station', ...called('Harbour'), code: 'C', also: ['CC', 'Pier'], weight: 30 },
  {
    network: 'east',
    id: 'd',
    kind: 'station',
    ...called('Coast'),
    code: 'D',
    also: ['Seaside'],
    weight: 2,
    listed: true,
  },
  { network: 'east', id: 'e', kind: 'station', ...called('West Coast Station', '西海岸站'), weight: 1 },
];
const regions = new Map([
  ['east', { regions: ['jp'] }],
  ['west', { regions: ['hk'] }],
]);
const hits = (text: string, open?: string) => transportHits(names, text, regions, open);
const ids = (list: Hit[]) => list.map(({ key }) => key);

test('a line or a place opens in its network, and what the directory knows is the same hit there', () => {
  const [coast] = hits('coast line');
  assert.deepEqual([coast.key, coast.to, coast.fit], ['line a', { network: 'east', line: 'a' }, WHOLE]);
  assert.deepEqual(coast.subject, { transport: names[0] });
  const [stop] = hits('10');
  assert.deepEqual([stop.key, stop.to], ['stop b', { network: 'west', stop: 'b' }]);
  assert.deepEqual(stop.evidence, { text: '10', from: 0, to: 2 });
  const [listed] = hits('seaside');
  assert.deepEqual([listed.key, listed.to], ['station d', { network: 'east', stop: 'd' }]);
});

test('a name fits whole, from its start, by its words or inside Han, and may name its territory', () => {
  const fits = (text: string) => Object.fromEntries(hits(text).map(({ key, fit }) => [key, fit]));
  assert.deepEqual(fits('pier'), { 'stop c': WHOLE });
  assert.deepEqual(fits('coas'), { 'line a': START, 'stop b': START, 'stop e': WORD });
  assert.deepEqual(fits('coast japan'), { 'line a': WORD, 'stop e': WORD });
  assert.deepEqual(fits('海岸'), { 'line a': START, 'stop e': INSIDE });
  for (const text of ['station', 'japan', '', 'x']) assert.deepEqual(hits(text), [], text);
});

test('a sign of one letter means the line before the stop, and the open network comes first of all', () => {
  assert.deepEqual(ids(hits('c')), ['line a', 'stop c', 'stop b', 'stop e']);
  assert.deepEqual(ids(hits('c', 'west')), ['stop c', 'line a', 'stop b', 'stop e']);
  const many = Array.from({ length: 20 }, (_, i): TransportName => ({ ...names[1], id: String(i), weight: i }));
  const first = transportHits(many, 'coast', regions);
  assert.deepEqual([first.length, first[0].key], [8, 'stop 19']);
});

test('a text asks for the files of its telling words, also for a single letter', () => {
  assert.equal(nameShards('A').length, 1);
  assert.deepEqual(nameShards('station'), []);
  assert.deepEqual(nameShards('coast station'), nameShards('COAST'));
  assert.ok(nameShards('one two three four five six').length <= 4);
});

test('only a text that looks like a train number asks for one', () => {
  const asked = (text: string) => numberedIn(directory.transport, text).map(({ id }) => id);
  for (const text of ['G1', ' g1 ', 'K1068', 'D2281']) assert.ok(asked(text).includes('cn-rail'), text);
  for (const text of ['NS22', '10', 'G', 'G1234567', 'Beijing', 'B1'])
    assert.ok(!asked(text).includes('cn-rail'), text);
  const other = { id: 'x', numbers: '^R\\d+$' } as PageNetwork;
  assert.deepEqual(numberedIn([other, { id: 'y' } as PageNetwork], 'r7'), [other]);
});

test('a train is one of the timetable of today, or of any when none is in force', async (t) => {
  const table = { numbered: true, shards: 2, source: 'x', version: '1', trips: 1, places: 1 };
  const timetables = [
    { ...table, id: 'old', from: '2027-01-01', to: '2027-01-10' },
    { ...table, id: 'new', from: '2027-01-11', to: '2027-01-20' },
    { ...table, id: 'plain', from: '2027-01-01', to: '2027-12-31', numbered: undefined },
  ];
  await forget();
  const asked = serveNetworks({
    index: { networks: [{ id: 'rail', timezone: 'Asia/Shanghai', timetables }] },
    'rail/timetables/old/numbers': { places: ['a'], numbers: { G1: [[0, 'k']] } },
    'rail/timetables/new/numbers': { places: ['a'], numbers: { G2: [[0, 'k']] } },
  });
  const at = async (now: string, text: string) => {
    t.mock.timers.reset();
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
    return ids(await tripHits('rail', text));
  };
  assert.deepEqual(await at('2027-01-05T12:00:00Z', ' g1 '), ['trip rail G1']);
  assert.deepEqual(asked(), ['index', 'rail/timetables/old/numbers']);
  assert.deepEqual(await at('2027-01-05T12:00:00Z', 'G2'), []);
  assert.deepEqual(await at('2027-01-10T16:00:00Z', 'G2'), ['trip rail G2']);
  assert.deepEqual(await at('2028-01-01T00:00:00Z', 'G1'), ['trip rail G1']);
  assert.deepEqual(await at('2027-01-05T12:00:00Z', 'constructor'), []);
  assert.deepEqual(await tripHits('nowhere', 'G1'), []);
  t.mock.timers.reset();
  await forget();
});

test('one subject keeps its best hit, and an airport takes the place of the brand that runs it', () => {
  const [line] = hits('coast line');
  const weak = { ...line, fit: WORD, weight: 9000 };
  assert.deepEqual(ranked([weak, line]), [line]);
  assert.deepEqual(ranked([line, weak]), [line]);
  const shown = { ...line, evidence: { text: 'C', from: 0, to: 1 } };
  assert.deepEqual(ranked([line, shown]), [shown]);
  const airport = directory.airports.find(({ brand }) => brand)!;
  const brand = directory.brands.find(({ id }) => id === airport.brand)!;
  const pair: Hit[] = [
    { ...line, key: 'brand', subject: { brand }, fit: WHOLE, weight: 9000 },
    { ...line, key: 'airport', subject: { airport }, fit: WORD },
  ];
  assert.deepEqual(ids(ranked(pair)), ['airport']);
});

/** What is wanted, and among how many hits. */
const wanted: [text: string, key: string, within: number, network?: string][] = [
  ['G1', 'trip cn-rail G1', 1],
  ['10', 'line sg-bus-10', 1],
  ['14E', 'line sg-bus-14e', 1],
  ['614P', 'line hk-light-rail-614p', 1],
  ['京沪高铁', 'line cn-jinghu-high-speed-railway', 1],
  ['東海道', 'line jp-tokaido-main-line', 3],
  ['83139', 'stop sg-stop-83139', 1],
  ['NS22', 'station sg-q2641398', 2],
  ['TE14', 'station sg-q2641398', 1],
  ['EXC', 'station hk-exh', 1],
  ['EII', 'stop cn-jgk', 1],
  ['日暮里', 'station jp-q801262', 1],
  ['西九龙', 'station hk-wek', 1],
  ['12306', 'network cn-rail', 1],
  ['国铁', 'network cn-rail', 1],
  ['MTR', 'network hk-transit', 1],
  ['10', 'line sg-bus-10', 1, 'sg-transit'],
  ['190', 'line sg-bus-190', 1, 'sg-transit'],
  ['44009', 'stop sg-stop-44009', 1, 'sg-transit'],
  ['NS22', 'station sg-q2641398', 1, 'sg-transit'],
  ['EXC', 'station hk-exh', 1, 'hk-transit'],
];
for (const [text, key, within, network] of wanted)
  test(`${text} finds ${key}${network ? ` in ${network}` : ''}`, async () => {
    const list = await keys(text, network);
    assert.ok(list.slice(0, within).includes(key), list.slice(0, 6).join(', '));
  });

test('a station of two readers is one hit, which opens where its code led', async () => {
  const list = await found('NS22');
  const same = list.filter(({ key }) => key === 'station sg-q2641398');
  assert.deepEqual(
    same.map(({ to }) => to),
    [{ network: 'sg-transit', stop: 'sg-q2641398' }],
  );
});

test('numbers of buses and stops do not take the place of phone, calling and airport codes', async () => {
  for (const text of ['65', '86', '120', '190', 'BUS', '44009']) {
    const list = await found(text);
    assert.equal(list[0].key, search(text)[0].key, text);
    if (text !== 'BUS')
      assert.ok(
        list.some(({ subject }) => 'transport' in subject),
        text,
      );
  }
});

test('a stop that is named after what is near it comes after that, unless its network is open', async () => {
  const near = [{ ...names[1], kind: 'stop' as const, ...called('Coast Line Exit B') }, names[0]];
  const list = (open?: string) => transportHits(near, 'coast line', regions, open).map(({ key }) => key);
  assert.deepEqual(
    [list(), list('west')],
    [
      ['line a', 'stop b'],
      ['line a', 'stop b'],
    ],
  );
  assert.ok(transportHits(near, 'coast line e', regions)[0].fit > START);
  assert.equal(transportHits(near, 'coast line e', regions, 'west')[0].fit, START);
  assert.equal(transportHits(near, '10', regions)[0].fit, WHOLE);
});

test('bus stops at an airport do not come before the airport', async () => {
  const list = await keys('Changi Airport');
  const airport = list.indexOf('airport sg-singapore-changi-airport');
  const stop = list.findIndex((key) => key.startsWith('stop '));
  assert.ok(airport >= 0 && (stop < 0 || airport < stop), list.slice(0, 6).join(', '));
});

test('a station of the open network comes before its namesakes elsewhere', async () => {
  for (const [text, key, network] of [
    ['Central', 'station hk-cen', 'hk-transit'],
    ['中环', 'station hk-cen', 'hk-transit'],
    ['Orchard', 'station sg-q2641398', 'sg-transit'],
  ]) {
    const list = await keys(text, network);
    assert.equal(list[0], key, `${text}: ${list.slice(0, 6).join(', ')}`);
  }
});

test('the numbers on the signs of Japan lead to their station', async () => {
  const list = await found('JY01');
  assert.ok(
    list.some(({ to }) => to.stop === 'jp-tokyo-jr-east'),
    list.map(({ key }) => key).join(', '),
  );
});

const open = netOf({
  entry: { counts: { services: 1 } },
  places: [place('mill', 0, 0), place('mill-lane', 1, 0, { listed: true }), place('quay', 2, 0)],
  operators: [{ id: 'mill-rail', ...called('Mill Rail', '磨坊铁路', '磨坊鐵路') }],
  lines: [line('mill-line', { sign: 'M' })],
  patterns: [{ id: 'mill-line.1', lines: ['mill-line'], calls: ['mill', 'mill-lane', 'quay'] }],
});
const network = open.entry.id;

test('the open network finds its lines, places and operators by what it knows itself', () => {
  const found = hitsIn(open, 'mill');
  assert.deepEqual(ids(found).toSorted(), ['line mill-line', 'operator mill-rail', 'station mill-lane', 'stop mill']);
  assert.deepEqual(found.find(({ key }) => key === 'operator mill-rail')?.to, { network, operator: 'mill-rail' });
  assert.deepEqual(hitsIn(open, 'nothing like it'), []);
});

test('a search for where a trip goes finds only other places, and keeps its stop and its time', () => {
  const from = { network, stop: 'mill', day: '2027-01-02', at: '08:30' };
  const found = hitsIn(open, 'mill', from);
  assert.deepEqual(
    found.map(({ to }) => to),
    [{ ...from, to: 'mill-lane' }],
  );
});

test('the open network answers first, each thing once, and a train comes before it', () => {
  const hit = (key: string, subject: object = { place: 'hk' }) => ({ key, subject, to: {}, fit: 0, weight: 0 }) as Hit;
  const world = [hit('brand mill'), hit('stop mill'), hit('trip M1', { trip: 'M1', network })];
  assert.deepEqual(ids(insideFirst([hit('stop mill'), hit('line mill-line')], world)), [
    'trip M1',
    'stop mill',
    'line mill-line',
    'brand mill',
  ]);
  assert.equal(insideFirst([], world), world);
});
