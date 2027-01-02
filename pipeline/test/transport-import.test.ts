import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import type { Draft } from '../src/transport/import.ts';
import type { Identity } from '../src/transport/identity.ts';
import type { Stored } from '../src/transport/store.ts';
import { at, called, city, fill, knownTo, sandbox, temporary } from './transport-sample.ts';

const root = await sandbox();
const { refreshTransport } = await import('../src/refresh/transport.ts');
const { lta } = await import('../src/transport/adapters/lta.ts');
const { Identities } = await import('../src/transport/identity.ts');
const { accept, rename, resolveDraft, sourceName } = await import('../src/transport/import.ts');
const { kept, readNetwork, readRelease } = await import('../src/transport/store.ts');
const { validate } = await import('../src/transport/validate.ts');

const draft = (network: Stored = city()) => ({ ...network, proposals: new Map<string, string>() }) as Draft;
const prefixed = (network: Stored) => new Map([...network.places, ...network.lines].map(({ id }) => [id, `k-${id}`]));
const plain = ({ tracks, ...network }: Stored) => ({ ...network, tracks: tracks?.cells });

test('a network under other identifiers has every reference renamed, and comes back whole', () => {
  const ids = prefixed(city());
  const renamed = rename(draft(), ids, []);
  assert.deepEqual(validate(renamed, knownTo(renamed)), []);
  assert.deepEqual(
    renamed.patterns.map(({ id }) => id),
    ['k-red.1', 'k-green.1', 'k-shore.1'],
  );
  assert.deepEqual(renamed.tracks!.read('0')[0].lines, ['k-red']);
  assert.equal(renamed.plans!['k-museum'].station, 'k-museum');
  const back = rename(draft(renamed), new Map([...ids].map(([key, id]) => [id, key])), []);
  assert.deepEqual(plain(back), plain(city()));
});

test('a reference to something without an identifier stops the import', () => {
  const ids = prefixed(city());
  ids.delete('cape');
  assert.throws(() => rename(draft(), ids, []), /xx-city: cape has no identifier/);
});

test('a place carries the codes it had before with their last day', () => {
  const row: Identity = {
    id: 'k-park',
    kind: 'station',
    name: 'park Station',
    operators: [],
    codes: [
      { scheme: 'sign', value: 'R2' },
      { scheme: 'sign', value: 'P9', to: '2025-12-31' },
    ],
  };
  const { places } = rename(draft(), prefixed(city()), [row]);
  assert.deepEqual(places.find(({ id }) => id === 'k-park')!.codes, [
    { scheme: 'sign', value: 'R2' },
    { scheme: 'sign', value: 'P9', to: '2025-12-31' },
  ]);
});

test('an identity keeps the name on the signs, in the language of the network', () => {
  const { names } = called('Park', '公园', '公園');
  const park = { names: { ...names, ja: '公園駅' }, local: ['ja'] };
  assert.equal(sourceName('en', park), 'Park');
  assert.equal(sourceName(undefined, park), 'Park');
  assert.equal(sourceName('zh-Hans', park), '公园');
  assert.equal(sourceName('zh-Hant', park), '公園');
  assert.equal(sourceName('ja', park), '公園駅');
  assert.equal(sourceName('ja', { names }), 'Park');
});

test('only the codes that the manifest trusts tell two entities apart', () => {
  const { review } = resolveDraft(draft(), new Identities([]));
  const central = review.find(({ key }) => key === 'central')!;
  assert.deepEqual(central.claim.codes, [{ scheme: 'sign', value: 'R1' }]);
});

test('acceptance makes readable identifiers, and avoids those of the directory', () => {
  const network = draft();
  network.proposals = new Map([
    ['central', '=xx-q1'],
    ['park', 'Central'],
    ['museum', 'Central'],
    ['harbour', 'Harbour'],
  ]);
  const resolved = resolveDraft(network, new Identities([]));
  const { ids } = accept(resolved, 'xx', '2027-01-01', new Set(['xx-q1', 'xx-harbour']));
  assert.equal(ids.get('central'), 'xx-q1');
  assert.equal(ids.get('park'), 'xx-central');
  assert.equal(ids.get('museum'), 'xx-central-2');
  assert.equal(ids.get('harbour'), 'xx-harbour-2');
});

const source = {
  directory: { brands: [{ id: 'rail-co' }, { id: 'bus-co' }] },
  stations: { all: [] },
  subjects: { cities: [] },
} as unknown as NonNullable<Parameters<typeof refreshTransport>[2]>;
const points: Record<string, object> = {
  'sg-q1': { name: 'Alpha', zh: '甲', zhHant: '甲', codes: ['NS1', 'EW4'], position: at(0) },
  'sg-q2': { name: 'Beta', codes: ['NS2'], position: at(1) },
  'sg-q3': { name: 'Gamma', codes: ['NS3'], position: at(2) },
  10009: { name: 'Opp Alpha', road: 'Alpha Rd', codes: ['10009'], position: at(0, 0.1) },
  10011: { name: 'Bef Beta', road: 'Alpha Rd', codes: ['10011'], position: at(1, 0.1) },
  10019: { name: 'Gamma Int', road: 'Gamma Rd', codes: ['10019'], position: at(2, 0.1) },
};
const rail = { line: 'NS', name: 'North South Line', mode: 'metro', operator: 'RAIL', color: '#d42e12' };
const bus = { line: '10', name: '10', mode: 'bus', operator: 'BUS', color: '#09826c' };
/** The extracts of a city with one line and one bus, as the generator writes them. */
const extract = (): Record<string, any> => ({
  'network.json.gz': {
    version: '2027-01-01',
    start: '2026-12-26',
    end: '2027-12-31',
    points: structuredClone(points),
    patterns: [
      { ...rail, id: 'NS.1', stops: ['sg-q1', 'sg-q2', 'sg-q3'], direction: 'Gamma' },
      { ...rail, id: 'NS.2', stops: ['sg-q3', 'sg-q2', 'sg-q1'], direction: 'Alpha' },
      {
        ...bus,
        id: '10.1',
        stops: ['10009', '10011', '10019'],
        direction: 'Gamma Int',
        distance: [0, 1, 2],
        category: 'CITY_LINK',
        frequency: ['09-10', '12', '-', ''],
      },
    ],
  },
  'times.json.gz': {
    holidays: ['2026-01-01', '2027-01-01'],
    calendars: [
      { days: [0, 1, 1, 1, 1, 1, 0], start: '2027-01-01', end: '2027-12-31', exceptions: { '2027-02-08': 2 } },
    ],
    windows: {
      '10.1': [
        [330, 1439, 340, 1438, 400, 1430],
        [335, 1445, 345, 1444, -1, -1],
        [340, 1450, 350, 1449, -1, -1],
      ],
    },
    scheduled: { 'NS.1': { profiles: [[0, 0, 120, 150, 300, 300]], runs: [[21_600, 0, 0]] } },
  },
  'rail.json.gz': { 'NS/sg-q1/sg-q2': [at(0), at(1)], 'NS/sg-q2/sg-q3': [at(1), at(2)] },
  'shapes.json.gz': { '10.1': [at(0, 0.1), at(2, 0.1)] },
  'volume.json.gz': { month: '2026-10', counts: { 10009: Array.from({ length: 48 }, () => 1) } },
  'walk.json.gz': {
    links: [
      ['sg-q1', '10009', 110],
      ['10009', 'sg-q1', 110],
    ],
  },
  'exits.json.gz': [['sg-q1', 'Exit A', at(0, 0.05)]],
});
const hand = (): Record<string, any> => ({
  'network.json': {
    ...city().manifest,
    id: 'sg-mini',
    regions: ['sg'],
    timezone: 'Asia/Singapore',
    currency: 'SGD',
    adapter: 'lta',
    sources: ['lta', 'osm'].map((id) => ({ id, name: id, url: 'https://example.com/', license: 'Open' })),
    layers: {
      places: 'lta',
      services: 'lta',
      patterns: 'lta',
      links: 'osm',
      exits: 'lta',
      paths: 'osm',
      demand: 'lta',
    },
    signs: ['sign', 'lta-stop'],
    identifiedBy: ['sign', 'lta-stop', 'lta-service'],
    live: undefined,
    guides: undefined,
  },
  'operators.json': {
    'rail-co': { codes: [{ scheme: 'lta-operator', value: 'RAIL' }] },
    'bus-co': { codes: [{ scheme: 'lta-operator', value: 'BUS' }] },
  },
  'names.json': { NS: { 'zh-Hans': '南北线', 'zh-Hant': '南北線' } },
  'fares.json': [],
});

const folder = join(kept, 'sg-mini');
const contentOf = (directory: string) =>
  Object.fromEntries(
    (existsSync(directory) ? readdirSync(directory, { recursive: true }) : [])
      .map((file) => join(directory, String(file)))
      .filter((file) => statSync(file).isFile())
      .map((file) => [file, readFileSync(file).toString('base64')]),
  );
beforeEach(() => {
  for (const name of ['data', 'cache']) rmSync(join(root, name), { recursive: true, force: true });
  fill(folder, hand());
});
/** Runs a refresh from the extracts of a folder. */
function refresh(files: Record<string, unknown> = extract(), options: { accept?: boolean; shrink?: boolean } = {}) {
  const from = temporary();
  fill(from, files);
  return refreshTransport('sg-mini', { ...options, folder: from }, source);
}

test('what matches nothing is listed for a person, and nothing else is written', async () => {
  const before = contentOf(root);
  await assert.rejects(
    refresh(),
    /sg-mini: 8 entities match nothing for certain.*station Alpha.*Read .*review\.tsv, then run again/,
  );
  const review = readFileSync(join(folder, 'review.tsv'), 'utf8').trimEnd().split('\n');
  assert.equal(review[0], 'reason\tkind\toperators\tname\tcodes\tproposal\tcandidates');
  assert.deepEqual(
    review.slice(1).map((row) => row.split('\t').slice(0, 6).join(' | ')),
    [
      'unknown | stop |  | Opp Alpha | lta-stop:10009 | =sg-stop-10009',
      'unknown | stop |  | Bef Beta | lta-stop:10011 | =sg-stop-10011',
      'unknown | stop |  | Gamma Int | lta-stop:10019 | =sg-stop-10019',
      'unknown | station |  | Alpha | sign:NS1 sign:EW4 | =sg-q1',
      'unknown | station |  | Beta | sign:NS2 | =sg-q2',
      'unknown | station |  | Gamma | sign:NS3 | =sg-q3',
      'unknown | line | rail-co | North South Line | lta-service:NS | North South Line',
      'unknown | line | bus-co | Bus 10 | lta-service:10 | =sg-bus-10',
    ],
  );
  rmSync(join(folder, 'review.tsv'));
  assert.deepEqual(contentOf(root), before);
});

test('an accepted network needs no second acceptance and changes nothing when it comes again', async () => {
  const first = await refresh(extract(), { accept: true });
  assert.equal(first.created, 8);
  assert.ok(first.archives);
  assert.ok(!existsSync(join(folder, 'review.tsv')));
  const before = contentOf(root);
  const again = await refresh();
  assert.deepEqual(again, { counts: first.counts, changes: [], created: 0 });
  assert.deepEqual(contentOf(root), before);
});

test('a new stop waits for acceptance and leaves the stored network as it is', async () => {
  await refresh(extract(), { accept: true });
  const before = contentOf(root);
  const more = extract();
  more['network.json.gz'].points[10021] = { name: 'Aft Gamma', road: 'Gamma Rd', codes: ['10021'], position: at(3) };
  await assert.rejects(refresh(more), /1 entities match nothing for certain/);
  const { [join(folder, 'review.tsv')]: review, ...after } = contentOf(root);
  assert.ok(review);
  assert.deepEqual(after, before);
  assert.equal((await refresh(more, { accept: true })).created, 1);
});

test('a new name of a known stop is reported and needs nobody', async () => {
  await refresh(extract(), { accept: true });
  const named = extract();
  named['network.json.gz'].points[10011].name = 'Opp Beta';
  const { changes, created } = await refresh(named);
  assert.deepEqual([changes, created], [['sg-stop-10011: name is now  Opp Beta'], 0]);
  const { places } = await readNetwork('sg-mini');
  assert.deepEqual(places.find(({ id }) => id === 'sg-stop-10011')!.names, { en: 'Opp Beta' });
});

test('a release that lost a part is refused until a person lets it shrink', async () => {
  await refresh(extract(), { accept: true });
  const before = contentOf(root);
  const less = extract();
  less['rail.json.gz'] = {};
  await assert.rejects(refresh(less), /sg-mini: sections fell from 4 to 2\n1 errors/);
  assert.deepEqual(contentOf(root), before);
  assert.equal((await refresh(less, { shrink: true })).counts.sections, 2);
});

test('a network with an error is not stored, accepted or not', async () => {
  const before = contentOf(root);
  const wrong = extract();
  wrong['network.json.gz'].points[10011].name = '公园';
  await assert.rejects(refresh(wrong, { accept: true }), /sg-stop-10011: zh-Hans and zh-Hant come together/);
  assert.deepEqual(contentOf(root), before);
});

test('another machine refreshes from the extract that the release holds', async () => {
  await refresh(extract(), { accept: true });
  const before = contentOf(join(root, 'data'));
  const { created, archives } = await refreshTransport('sg-mini', {}, source);
  assert.deepEqual([created, archives], [0, undefined]);
  assert.deepEqual(contentOf(join(root, 'data')), before);
  assert.ok(existsSync(join(root, 'cache/transport/sg-mini/network.json.gz')));
});

test('an extract with a wrong digest leaves no folder that the next refresh would take for a whole one', async (t) => {
  await refresh(extract(), { accept: true });
  const { archives } = readRelease('sg-mini')!;
  fill(join(root, 'cache'), { [`sg-mini-extract-${archives.files.extract}.jsonl.gz`]: 'spoiled' });
  t.mock.method(globalThis, 'fetch', async () => new Response('forged'));
  const before = contentOf(join(root, 'data'));
  await assert.rejects(refreshTransport('sg-mini', {}, source), { kind: 'broken' });
  assert.deepEqual(contentOf(join(root, 'data')), before);
  assert.ok(!existsSync(join(root, 'cache/transport/sg-mini')));
});

test('a network kept by hand needs no extract, names no release and downloads nothing', async (t) => {
  const asked = t.mock.method(globalThis, 'fetch', async () => new Response(''));
  const own = join(kept, 'xx-hand');
  const { manifest } = city();
  const line = { mode: 'ferry', ...called('Ferry', '渡轮', '渡輪'), operator: 'bus-co', checked: '2027-01-01' };
  fill(own, {
    'network.json': {
      ...manifest,
      id: 'xx-hand',
      adapter: 'list',
      identifiedBy: ['atlas'],
      sources: [manifest.sources[0]],
      layers: { places: 'city', services: 'city', patterns: 'city' },
      live: undefined,
      guides: undefined,
    },
    'operators.json': { 'bus-co': {} },
    'lines.json': [{ ...line, id: 'xx-ferry', calls: ['xx-a', 'xx-b'], sources: ['https://example.com/'] }],
    'places.json': Object.fromEntries(
      ['xx-a', 'xx-b'].map((id, i) => [id, { kind: 'port', ...called('Port', '港'), position: at(i) }]),
    ),
    'links.json': [],
  });
  const first = await refreshTransport('xx-hand', { accept: true }, source);
  assert.deepEqual([first.created, first.archives], [3, undefined]);
  const before = contentOf(join(root, 'data'));
  assert.deepEqual(await refreshTransport('xx-hand', {}, source), { counts: first.counts, changes: [], created: 0 });
  assert.deepEqual(contentOf(join(root, 'data')), before);
  assert.deepEqual((await readNetwork('xx-hand')).lines[0].id, 'xx-ferry');
  assert.equal(asked.mock.callCount(), 0);
});

test('the Singapore extract becomes seconds, calendars from Monday and links in both directions', () => {
  const from = temporary();
  fill(from, extract());
  const { places, lines, patterns, timetables, paths, links, exits } = lta('sg-mini', from);
  const [alpha] = places.filter(({ id }) => id === 'sg-q1');
  assert.deepEqual([alpha.kind, alpha.codes!.map(({ value }) => value)], ['station', ['NS1', 'EW4']]);
  assert.deepEqual([alpha.names, alpha.local], [called('Alpha', '甲').names, undefined]);
  assert.deepEqual(
    places.filter(({ road }) => road).map(({ id, kind, names }) => [id, kind, names]),
    [
      ['10009', 'stop', { en: 'Opp Alpha' }],
      ['10011', 'stop', { en: 'Bef Beta' }],
      ['10019', 'stop', { en: 'Gamma Int' }],
    ],
  );
  assert.deepEqual(
    lines.map(({ names, sign, color }) => [names, sign, color]),
    [
      [called('North South Line', '南北线', '南北線').names, 'NS', '#d42e12'],
      [called('Bus 10', '10路巴士').names, '10', undefined],
    ],
  );
  assert.deepEqual(
    patterns.map(({ id, towards, kind }) => [id, towards, kind]),
    [
      ['NS.1', 'Gamma', undefined],
      ['NS.2', 'Alpha', undefined],
      ['10.1', 'Gamma Int', 'city-link'],
    ],
  );

  const [{ calendars, profiles, trips, headways, windows }] = timetables;
  assert.deepEqual(trips, [['', 'NS.1', 0, 0, 21_600]]);
  assert.deepEqual(profiles, [[0, 0, 120, 150, 300, 300]]);
  const week = (...days: number[]) => Array.from({ length: 7 }, (_, day) => days.includes(day));
  const holidays = ['2027-01-01'];
  const span = { from: '2026-12-26', to: '2027-12-31' };
  assert.deepEqual(calendars, [
    { days: week(0, 1, 2, 3, 4), from: '2027-01-01', to: '2027-12-31', removed: ['2027-02-08'] },
    { days: week(0, 1, 2, 3, 4), ...span, removed: holidays },
    { days: week(5), ...span, removed: holidays },
    { days: week(6), ...span, added: holidays },
    { days: week(0, 1, 2, 3, 4, 5, 6), ...span },
  ]);
  assert.deepEqual(headways, {
    '10.1': [
      [4, 0, 34_200, 540, 600],
      [4, 34_200, 61_200, 720],
    ],
  });
  const seconds = (...minutes: (number | null)[]) => minutes.map((time) => time && time * 60);
  assert.deepEqual(windows, {
    '10.1': [
      [1, seconds(330, 335, 340), seconds(1439, 1445, 1450)],
      [2, seconds(340, 345, 350), seconds(1438, 1444, 1449)],
      [3, seconds(400, null, null), seconds(1430, null, null)],
    ],
  });
  assert.deepEqual(paths!.patterns, { 'NS.1': [0, 1], '10.1': [2, 3] });
  assert.deepEqual(links, [{ from: '10009', to: 'sg-q1', kind: 'walk', metres: 110 }]);
  assert.deepEqual(exits, [{ place: 'sg-q1', ref: 'Exit A', position: at(0, 0.05) }]);
});

test('an operator without a brand stops the import', () => {
  const from = temporary();
  const files = extract();
  files['network.json.gz'].patterns[0].operator = 'TRAM';
  fill(from, files);
  assert.throws(() => lta('sg-mini', from), /No operator is called TRAM/);
});
