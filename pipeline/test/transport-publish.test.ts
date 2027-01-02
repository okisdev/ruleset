import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exactShard, shardOf as shardOfWord, shards } from '../src/names.ts';
import {
  type Numbers,
  type PathCell,
  type Pattern,
  type Place,
  type Section,
  shardOf,
  type Timetable,
  type TransportIndex,
  type TransportName,
  type Trip,
  tripKey,
  type Window,
} from '../src/transport/model.ts';
import { Book, callsAt, hoursFrom } from '../src/transport/timetable.ts';
import type { Stored } from '../src/transport/store.ts';
import { at, city, daily, fill, line, place, sandbox, timetable } from './transport-sample.ts';

await sandbox();
const { groundFiles } = await import('../src/publish/ground.ts');
const { transportNames } = await import('../src/publish/transport-names.ts');
const { excerpt, liveKeys, networksOf, parcels, transportFiles } = await import('../src/publish/transport.ts');
const { kept } = await import('../src/transport/store.ts');
const { countsOf } = await import('../src/transport/validate.ts');

fill(kept, {
  'subdivisions.json': {
    'xx-01': { name: 'North', zh: '北', zhHant: '北' },
    'xx-02': { name: 'South', zh: '南', zhHant: '南' },
  },
});
const brands = ['metro', 'bus'].map((id) => ({ id, name: `${id} Ltd`, zh: '公司', zhHant: '公司', domains: [] }));

/** Publishes networks and reads what came out of the one it is asked for. */
function publish(networks: Stored[] = [city()], around: Partial<Parameters<typeof transportFiles>[2]> = {}) {
  const files = transportFiles(networks, brands, { stations: new Set(), served: new Map(), ...around });
  const read = <T = any>(file: string, network = networks[0].manifest.id): T =>
    JSON.parse(files.get(`catalog/transport/${network}/${file}.json`)!);
  const { networks: entries, subdivisions }: TransportIndex = JSON.parse(files.get('catalog/transport/index.json')!);
  return { files, read, entries, subdivisions };
}

test('a network is published as one file for each part that it has', () => {
  const { files } = publish();
  const root = 'catalog/transport/xx-city/';
  assert.deepEqual([...files.keys()].filter((file) => !/demand/.test(file)).sort(), [
    'catalog/transport/index.json',
    ...[
      'exits',
      'facilities',
      'fares/bus',
      'fares/coast',
      'fares/rail',
      'graphs/museum',
      'infrastructure',
      'labels',
      'links',
      'operators',
      'overview',
      'paths',
      'paths/0',
      'patterns',
      'places',
      'plans/museum',
      'services',
      'spots',
      'timetables/regular/0',
      'timetables/regular/hours',
      'timetables/regular/numbers',
      'tracks',
      'tracks/0',
    ].map((file) => `${root}${file}.json`),
  ]);
});

test('the index says what a network is, where it comes from and what it can do', () => {
  const network = city();
  const { manifest } = network;
  const { entries, subdivisions, read } = publish([network]);
  const { adapter: _, identifiedBy: __, ...told } = manifest;
  assert.deepEqual(entries, [
    {
      ...told,
      modes: ['metro', 'bus'],
      sources: [
        { ...manifest.sources[0], version: '2027-01-01' },
        { ...manifest.sources[1], version: '2026-12-31' },
      ],
      capabilities: [
        'map',
        'tracks',
        'timetable',
        'plan',
        'fares',
        'exits',
        'walks',
        'indoor',
        'facilities',
        'motion',
        'demand',
        'riders',
        'boards',
        'trains',
        'status',
      ],
      counts: countsOf(network),
      timetables: [
        {
          id: 'regular',
          source: 'city',
          version: '2027-01-01',
          from: '2027-01-01',
          to: '2027-12-31',
          trips: 3,
          places: 10,
          nights: 1,
          numbered: true,
          shards: 1,
        },
      ],
      demandShards: 16,
      indoor: ['museum'],
      fares: ['rail', 'coast', 'bus'],
    },
  ]);
  const ids = (file: string) => read<{ id: string }[]>(file).map(({ id }) => id);
  assert.deepEqual([ids('infrastructure'), ids('services')], [['track'], ['red', 'green', 'shore', 'coast']]);
  assert.deepEqual(subdivisions, { 'xx-01': { name: 'North', zh: '北', zhHant: '北' } });
});

test('other names of a network reach the index, and a network without them has none', () => {
  const named = city();
  named.manifest.aliases = ['City rail'];
  assert.deepEqual(publish([named]).entries[0].aliases, ['City rail']);
  assert.ok(!('aliases' in publish().entries[0]));
});

test('a network can do no more than its data allows', () => {
  const small = city();
  const { manifest, operators, versions, places } = small;
  const bare: Stored = {
    manifest: { ...manifest, live: { status: { format: 'file', source: 'city' } } },
    operators,
    versions,
    places: places.map(({ riders: _, ...rest }) => rest),
    lines: [],
    patterns: [],
    timetables: [],
    links: [],
    exits: [],
    fares: [],
  };
  const { files, entries } = publish([bare]);
  assert.deepEqual(entries[0].capabilities, ['map']);
  assert.deepEqual([...files.keys()].sort(), [
    'catalog/transport/index.json',
    'catalog/transport/xx-city/operators.json',
    'catalog/transport/xx-city/places.json',
  ]);
  const status = { updated: 1, notices: [{ kind: 'lift' as const }] };
  const watched = publish([{ ...bare, status }]);
  assert.deepEqual(watched.entries[0].capabilities, ['map', 'status']);
  assert.deepEqual(watched.read('status'), status);
});

test('a station of the directory says so, and an operator has the names of its brand', () => {
  const { read } = publish([city()], { stations: new Set(['central', 'elsewhere']) });
  const listed = read<{ id: string; listed?: true }[]>('places').filter((entry) => 'listed' in entry);
  assert.deepEqual(
    listed.map(({ id, listed: known }) => [id, known]),
    [['central', true]],
  );
  assert.deepEqual(read('operators')[1], { id: 'bus', name: 'bus Ltd', zh: '公司', zhHant: '公司' });
});

test('what people wrote about a line by hand is published with it', () => {
  const network = city();
  const evidence = { suspended: true, transitOnly: true, sources: ['https://example.com/'], checked: '2027-01-01' };
  const trains = { back: [{ number: '2', days: [6, 7] }], from: '2026-07-01' };
  Object.assign(network.lines[1], evidence);
  Object.assign(network.patterns[0], { partial: true, trains });
  const { read } = publish([network]);
  const [{ suspended, transitOnly, sources, checked }] = read('services');
  assert.deepEqual({ suspended, transitOnly, sources, checked }, evidence);
  assert.deepEqual([read('patterns')[0].partial, read('patterns')[0].trains], [true, trains]);
});

test('a place names the airport it serves, and its network lists that airport once', () => {
  const served = new Map([
    ['airport', { airport: 'xx-airport', terminals: ['1'] }],
    ['beach', { airport: 'xx-airport' }],
  ]);
  const { read, entries } = publish([city()], { served });
  const byId = new Map(read<Place[]>('places').map((entry) => [entry.id, entry]));
  assert.deepEqual([byId.get('airport')!.airport, byId.get('airport')!.terminals], ['xx-airport', ['1']]);
  assert.ok(!('airport' in byId.get('central')!));
  assert.deepEqual(entries[0].airports, ['xx-airport']);
});

/** The section that a number of a published pattern stands for. */
function sectionsOf(read: ReturnType<typeof publish>['read']) {
  const cells = read<PathCell[]>('paths');
  return (number: number) => {
    const cell = cells.findLastIndex(({ first }) => first <= number);
    return read<Section[]>(`paths/${cell}`)[number - cells[cell].first];
  };
}

test('a pattern leads to the track between its calls and says where that is unknown', () => {
  const { read } = publish();
  const [red] = read<Pattern[]>('patterns');
  assert.deepEqual(
    red.path!.map((part) => part === null),
    [false, false, true, true],
  );
  const section = sectionsOf(read)(red.path![1]!);
  assert.deepEqual([section.from, section.to, section.inferred], ['park', 'museum', true]);
});

/** A line of 30 stations with track in so many points that it needs files of its own. */
function long(): Stored {
  const ids = Array.from({ length: 30 }, (_, i) => `s${i}`);
  const network = city();
  const winding = (i: number) => Array.from({ length: 500 }, (_, n) => at(i / 4 + n / 2000, (n % 7) / 500));
  return {
    ...network,
    places: ids.map((id, i) => place(id, i / 4)),
    labels: undefined,
    lines: [line('red', { operators: ['metro'] })],
    patterns: [
      { id: 'red.1', lines: ['red'], calls: ids },
      { id: 'red.2', lines: ['red'], calls: ids.filter((_, i) => i % 2 === 0) },
    ],
    paths: {
      sections: ids.slice(1).map((to, i) => ({ from: ids[i], to, lines: ['red'], path: winding(i) })),
      patterns: { 'red.1': ids.slice(1).map((_, i) => (i === 4 ? null : i)) },
    },
    timetables: [],
  };
}

test('track that is cut into files by place keeps the numbers of every pattern', () => {
  const network = long();
  const { files, read } = publish([network]);
  const cells = read<PathCell[]>('paths');
  assert.ok(cells.length > 1);
  for (const [i] of cells.entries())
    assert.ok(files.get(`catalog/transport/xx-city/paths/${i}.json`)!.length < 250_000);
  const [red] = read<Pattern[]>('patterns');
  const section = sectionsOf(read);
  assert.equal(red.path![4], null);
  for (const [i, number] of red.path!.entries()) {
    if (number === null) continue;
    assert.deepEqual([section(number).from, section(number).to], [red.calls[i], red.calls[i + 1]]);
    const { frame } = cells.findLast(({ first }) => first <= number)!;
    assert.ok(section(number).path.every(([x]) => x >= frame[0] && x <= frame[2]));
  }
});

test('parcels hold everything once and stay near their limit', () => {
  const entries = Array.from({ length: 100 }, (_, i) => ({ at: at(i % 10, Math.floor(i / 10)), weight: 1 + (i % 3) }));
  const parts = parcels(
    entries,
    (entry) => entry.at,
    (entry) => entry.weight,
    20,
  );
  assert.deepEqual(new Set(parts.flat()), new Set(entries));
  assert.equal(parts.flat().length, entries.length);
  assert.ok(parts.every((part) => part.reduce((sum, { weight }) => sum + weight, 0) <= 20));
  assert.deepEqual(
    parcels(
      [],
      () => at(0),
      () => 1,
      20,
    ),
    [],
  );
  assert.equal(
    parcels(
      [1, 2],
      () => at(0),
      () => 50,
      20,
    ).length,
    2,
  );
});

/** A timetable too large for one file: trains on every second day, by day and over midnight. */
function busy(own: boolean): Stored {
  const network = { ...long(), paths: undefined };
  const reversed = network.patterns[0].calls.toReversed();
  const patterns: Pattern[] = [...network.patterns, { id: 'red.3', lines: own ? [] : ['red'], calls: reversed }];
  const steps = (calls: number, pace: number) =>
    Array.from({ length: calls }, (_, i) => [i * pace, i * pace + (i && i < calls - 1 ? 30 : 0)]).flat();
  const trips: Trip[] = Array.from({ length: 9000 }, (_, i) => {
    const pattern = patterns[i % 3];
    return [`trip ${i}`, pattern.id, i % 2, i % 3, (i * 7919) % 86_400, [`R${1000 + i}`], 'local'];
  });
  return {
    ...network,
    patterns,
    timetables: [
      timetable({
        from: '2027-01-01',
        to: '2027-01-10',
        calendars: [daily('2027-01-01', '2027-01-10'), daily('2027-01-01', '2027-01-10', { removed: ['2027-01-05'] })],
        profiles: patterns.map(({ calls }, i) => steps(calls.length, 200 + 100 * i)),
        trips,
        kinds: { local: { name: 'Local', zh: '普通', zhHant: '普通' }, lost: { name: 'Lost', zh: '无', zhHant: '無' } },
        headways: { 'red.1': [[0, 0, 86_400, 600]] },
        windows: { 'red.1': [[0, patterns[0].calls.map(() => 100), patterns[0].calls.map(() => 90_000)]] },
      }),
    ],
  };
}

test('a large timetable is cut by place, and the file of a place has its whole board', () => {
  const network = busy(true);
  const { read, entries } = publish([network]);
  const [{ shards: count, trips, places, nights, frequency }] = entries[0].timetables;
  assert.ok(count > 1);
  assert.deepEqual([trips, places, nights, frequency], [9000, 30, 1, true]);
  const common = new Map(read<Pattern[]>('patterns').map((pattern) => [pattern.id, pattern]));
  assert.deepEqual([...common.keys()], ['red.1', 'red.2']);
  const every = new Map(network.patterns.map((pattern) => [pattern.id, pattern]));
  const whole = new Book(network.timetables[0], (id) => every.get(id));
  const board = (book: Book, id: string, day: string) =>
    callsAt(book, new Set([id]), day)
      .map(({ key, day: began, index, arrives, departs }) => [key, began, index, arrives, departs].join())
      .sort();
  for (const id of ['s0', 's7', 's29'])
    for (const day of ['2027-01-01', '2027-01-06']) {
      const part = new Book(read<Timetable>(`timetables/book/${shardOf(id, count)}`), (key) => common.get(key));
      assert.deepEqual(board(part, id, day), board(whole, id, day));
    }
});

test('the files by hour have every train while it runs, also after midnight', () => {
  const network = busy(false);
  const { read } = publish([network]);
  const windows = read<Window[]>('timetables/book/hours');
  const positions = new Map(network.places.map((entry) => [entry.id, entry.position!]));
  const calls = new Map(network.patterns.map((pattern) => [pattern.id, pattern.calls]));
  const held = windows.map(({ file }) => new Set(read<Timetable>(file).trips.map(([id]) => id)));
  const { trips, profiles } = network.timetables[0];
  assert.ok(windows.some(({ start }) => start >= 86_400));
  for (const [id, pattern, , profile, start] of trips.filter((_, i) => i % 50 === 0))
    for (const [i, call] of calls.get(pattern)!.entries()) {
      const time = start + profiles[profile][2 * i];
      const [x, y] = positions.get(call)!;
      assert.ok(
        windows.some(
          ({ start: from, end, frame }, n) =>
            from <= time &&
            time < end &&
            held[n].has(id) &&
            x >= frame[0] &&
            x <= frame[2] &&
            y >= frame[1] &&
            y <= frame[3],
        ),
        `${id} at ${call}`,
      );
    }
});

test('a timetable passes midnight by its trips or by its posted hours', () => {
  const nights = (change: (table: Timetable) => void) => {
    const network = city();
    change(network.timetables[0]);
    return publish([network]).entries[0].timetables[0].nights;
  };
  assert.equal(
    nights((table) => delete table.windows),
    1,
  );
  assert.equal(
    nights((table) => table.trips.splice(1, 1)),
    1,
  );
  assert.equal(
    nights((table) => {
      table.trips.splice(1, 1);
      delete table.windows;
    }),
    undefined,
  );
});

test('track without a train that runs on it moves nothing on the map', () => {
  const network = city();
  network.timetables[0].trips = [];
  const { entries, read } = publish([network]);
  assert.ok(entries[0].capabilities.includes('timetable') && !entries[0].capabilities.includes('motion'));
  assert.deepEqual(read('timetables/regular/hours'), []);
});

test('intervals and hours of a timetable that is cut have a file of their own', () => {
  const { read } = publish([busy(false)]);
  const frequency = read<Timetable>('timetables/book/frequency');
  assert.deepEqual([frequency.trips, frequency.profiles], [[], []]);
  assert.deepEqual(Object.keys(frequency.headways!), ['red.1']);
  const part = read<Timetable>('timetables/book/0');
  assert.ok(!('headways' in part) && !('windows' in part));
});

test('a part of a timetable has the calendars, times, patterns and kinds of its trips alone', () => {
  const network = busy(true);
  const [table] = network.timetables;
  const every = new Map(network.patterns.map((pattern) => [pattern.id, pattern]));
  const trip = table.trips[5];
  const part = excerpt(table, [trip], new Set(['red.1']), every);
  assert.deepEqual(part.trips, [[trip[0], 'red.3', 0, 0, trip[4], trip[5], trip[6]]]);
  assert.deepEqual(part.calendars, [table.calendars[1]]);
  assert.deepEqual(part.profiles, [table.profiles[2]]);
  assert.deepEqual(part.patterns, [every.get('red.3')]);
  assert.deepEqual(Object.keys(part.kinds!), ['local']);
  assert.deepEqual(excerpt(table, [table.trips[0]], new Set(['red.1']), every).patterns, []);
});

test('a train number leads to the place where its trip begins', () => {
  const network = city();
  network.timetables[0].trips.push(['r3', 'green.1', 0, 1, 0, ['R101', 'G7']], ['r4', 'red.1', 1, 0, 0, ['R101']]);
  const { read } = publish([network]);
  const { places, numbers } = read<Numbers>('timetables/regular/numbers');
  const found = (number: string) => numbers[number].map(([first, key]) => [places[first], key]);
  assert.deepEqual(found('R101'), [
    ['central', 'r1'],
    ['airport', 'r3'],
    ['central', 'r4'],
  ]);
  assert.deepEqual(found('G7'), [['airport', 'r3']]);
  const keys = new Set(read<Timetable>('timetables/regular/0').trips.map(tripKey));
  for (const [[, key]] of Object.values(numbers)) assert.ok(keys.has(key));
});

test('a timetable of a few places names them, and one of most places does not', () => {
  const network = city();
  network.timetables.push({
    ...timetable({ id: 'night', profiles: [[0, 0, 60, 60]], trips: [['', 'n', 0, 0, 0]] }),
    patterns: [{ id: 'n', lines: [], calls: ['park', 'central'] }],
  });
  const { entries } = publish([network]);
  assert.deepEqual(
    entries[0].timetables.map(({ only }) => only),
    [undefined, ['central', 'park']],
  );
});

test('the hours that a timetable posts for a pattern of its own can be read from what is published', () => {
  const network = city();
  const [table] = network.timetables;
  table.patterns = [{ id: 'extra', lines: ['shore'], calls: ['lake', 'gate'] }];
  table.windows = { extra: [[0, [100, null], [200, null]]] };
  const { read } = publish([network]);
  const book = new Book(read<Timetable>('timetables/regular/0'));
  assert.deepEqual(
    [...hoursFrom([book], new Set(['lake']), '2027-01-04')],
    [['shore gate', { first: 100, last: 200 }]],
  );

  const large = busy(true);
  large.timetables[0].windows = {
    'red.3': [[0, large.patterns[2].calls.map(() => 100), large.patterns[2].calls.map(() => 200)]],
  };
  const posted = new Book(publish([large]).read<Timetable>('timetables/book/frequency'));
  assert.ok(posted.pattern('red.3'));
});

test('the passengers of a place are in its file and in no other', () => {
  const network = city();
  const { central } = network.demand!.places;
  network.demand!.places = Object.fromEntries(network.places.map(({ id }) => [id, central]));
  const { read, entries } = publish([network]);
  const count = entries[0].demandShards!;
  const files = Array.from({ length: count }, (_, shard) => read(`demand/${shard}`));
  assert.ok(files.every(({ month }) => month === '2026-10'));
  for (const { id } of network.places)
    assert.deepEqual(
      files.flatMap(({ places }, shard) => (places[id] ? [shard] : [])),
      [shardOf(id, count)],
    );
});

test('the Worker may ask for the current codes of each feed and for nothing else', () => {
  assert.deepEqual(liveKeys([city()]), {
    'xx-city': {
      boards: { format: 'city-board', keys: ['RED-CEN'] },
      trains: { format: 'city-trains', keys: ['RED'] },
      status: { format: 'city-news' },
    },
  });
  const quiet = city();
  quiet.manifest.live = { status: { format: 'file', source: 'city' } };
  assert.deepEqual(liveKeys([quiet]), {});
  const both = city();
  both.places[2].codes!.push({ scheme: 'board', value: 'RED-ACE' });
  both.places[3].codes!.push({ scheme: 'board', value: 'RED-CEN' });
  assert.deepEqual(liveKeys([both])['xx-city'].boards!.keys, ['RED-ACE', 'RED-CEN']);
});

test('a place of two networks names both', () => {
  const other = city();
  other.manifest.id = 'xx-rail';
  other.places = [other.places[1]];
  const found = networksOf([city(), other]);
  assert.deepEqual(
    [found.get('central'), found.get('park'), found.get('nowhere')],
    [['xx-city', 'xx-rail'], ['xx-city'], undefined],
  );
});

/** The rows that a search for one word finds, by the file that it opens. */
function namesIn(networks: Stored[], directory: string[] = []) {
  const files = transportNames(networks, new Set(directory));
  const rows = (shard?: string): TransportName[] =>
    shard === undefined ? [] : JSON.parse(files.get(`catalog/transport/names/${shard}.json`)!);
  return { files, by: (word: string) => rows(shardOfWord(word)), exact: (word: string) => rows(exactShard(word)) };
}
const found = (rows: TransportName[], id: string) => rows.find((row) => row.id === id);

test('a line and a place are found by any word of their names', () => {
  const network = city();
  Object.assign(network.places[2], {
    name: 'Ocean Park',
    zh: '海洋公园',
    zhHant: '海洋公園',
    local: 'オーシャン公園駅',
  });
  const { files, by } = namesIn([network]);
  assert.deepEqual(
    [...files.keys()],
    shards.map((shard) => `catalog/transport/names/${shard}.json`),
  );
  for (const word of ['oc', 'pa', '海', '公', '園', 'おー']) assert.ok(found(by(word), 'park'), word);
  assert.ok(found(by('re'), 'red'));
  assert.deepEqual(found(by('oc'), 'park'), {
    network: 'xx-city',
    id: 'park',
    name: 'Ocean Park',
    zh: '海洋公园',
    zhHant: '海洋公園',
    local: 'オーシャン公園駅',
    kind: 'station',
    weight: 1.6,
    code: 'R2',
    also: ['R02', 'こうえん'],
  });
});

test('a code of one letter, a second code and a reading lead to their place', () => {
  const network = city();
  network.places[2].codes!.push({ scheme: 'sign', value: 'Q9' }, { scheme: 'sign', value: 'Z1', to: '2025-01-01' });
  network.places[2].aliases = ['Victoria Gardens'];
  const { by, exact } = namesIn([network]);
  const { code, also } = found(exact('r2'), 'park')!;
  assert.deepEqual([code, also], ['R2', ['Q9', 'R02', 'Victoria Gardens', 'こうえん']]);
  for (const word of ['q9', 'こう', 'vi', 'ga']) assert.ok(found(by(word), 'park'), word);
  const signed = found(exact('r'), 'red')!;
  assert.deepEqual([signed.code, signed.kind, signed.mode, signed.color], ['R', 'line', 'metro', '#ff0000']);
  assert.equal(found(exact('z1'), 'park'), undefined);
});

test('what the directory finds by name is here for its codes alone', () => {
  const network = city();
  network.places[3].name = network.places[0].name;
  const { files, by, exact } = namesIn([network], ['museums', 'central', 'beach']);
  const all: TransportName[] = [...files.values()].flatMap((text) => JSON.parse(text));
  assert.ok(!all.some(({ id }) => id === 'beach' || id === 'museums'));
  assert.equal(found(by('ce'), 'central'), undefined);
  assert.equal(found(exact('r1'), 'central')!.listed, true);
  assert.equal(found(exact('r3'), 'museum')!.listed, true);
  assert.equal(found(exact('r2'), 'park')!.listed, undefined);
  assert.equal(found(exact('g1'), 'museum-north')!.listed, undefined);
});

test('platforms and doors have no name of their own, and more lines weigh more', () => {
  const network = city();
  network.places.push(
    place('platform-1', 1, 0, { kind: 'platform', name: 'Zulu' }),
    place('door', 1, 0, { kind: 'entrance', name: 'Zulu' }),
  );
  network.patterns.push({ id: 'red.2', lines: ['red'], calls: ['central', 'park'] });
  const { files } = namesIn([network]);
  const all: TransportName[] = [...files.values()].flatMap((text) => JSON.parse(text));
  assert.ok(!all.some(({ name }) => name === 'Zulu'));
  const weight = (id: string) => found(all, id)!.weight;
  assert.ok(weight('airport') > weight('beach') && weight('beach') > weight('museums'));
  assert.ok(weight('red') > weight('green'));
});

test('a street map with a wrong digest is not published', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('forged'));
  await assert.rejects(groundFiles(), { kind: 'broken' });
});
