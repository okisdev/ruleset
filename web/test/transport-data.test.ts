import assert from 'node:assert/strict';
import test from 'node:test';
import { serviceDay } from 'atlas-pipeline/service-day';
import type { NetworkEntry, Section, TimetableEntry, Window } from 'atlas-pipeline/transport/model';
import { callsAt } from 'atlas-pipeline/transport/timetable';
import { netOf, place, timetable } from '../../pipeline/test/transport-sample.ts';
import {
  booksAt,
  demandOf,
  exitsOf,
  faresOf,
  findTrips,
  frequenciesOn,
  inTurn,
  linksOf,
  openNetwork,
  readIndex,
  sectionsOf,
  windowsOf,
} from '../src/transport/data.ts';
import { serveNetworks } from './published.ts';

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

test('a few loads run at a time, and the answers keep the order of the questions', async () => {
  let running = 0;
  let most = 0;
  const answers = await inTurn([5, 1, 4, 2, 3], async (turns) => {
    most = Math.max(most, ++running);
    for (let i = 0; i < turns; i++) await nextTurn();
    running--;
    return turns * 10;
  });
  assert.deepEqual([answers, most], [[50, 10, 40, 20, 30], 3]);
  assert.deepEqual(await inTurn([], async () => 1), []);
  await assert.rejects(
    inTurn([1, 2], async () => Promise.reject(new Error('down'))),
    /down/,
  );
});

test('a network asks for the files that it has, and once', async () => {
  const asked = serveNetworks();
  const [china, again] = await Promise.all([openNetwork('cn-rail'), openNetwork('cn-rail')]);
  assert.equal(china, again);
  assert.deepEqual(asked(), ['index', 'cn-rail/places', 'cn-rail/operators', 'cn-rail/infrastructure']);
  assert.ok(china.lines.length > 2000 && !china.patterns.length);
  assert.deepEqual([await linksOf(china.entry), await exitsOf(china.entry), await faresOf(china.entry)], [[], [], []]);
  assert.equal(await openNetwork('cn-rail'), china);
  assert.deepEqual(asked(), []);

  const japan = await openNetwork('jp-rail');
  assert.deepEqual(
    asked().slice(0, 4),
    ['places', 'operators', 'labels', 'services'].map((file) => `jp-rail/${file}`),
  );
  assert.ok(japan.signs(japan.place('jp-tokyo-jr-east')!).includes('JY01'));
  await assert.rejects(openNetwork('constructor'), /No network constructor/);
});

/** The editions of the Chinese timetable, each with a day that is well inside it. */
const editionsOf = (entry: NetworkEntry) =>
  entry.timetables.filter(({ numbered }) => numbered).map((table) => ({ ...table, day: serviceDay(table.from, 10) }));
/** Beijing South to one of two stations of Shanghai in every edition. */
const famous = 'G3';

test('a train number opens the edition of its day and no other file than the one of its first station', async () => {
  const asked = serveNetworks();
  const china = await openNetwork('cn-rail');
  asked();
  const editions = editionsOf(china.entry);
  assert.ok(editions.length > 0);
  for (const { id, from, to, day } of editions) {
    const [found, ...more] = await findTrips(china, famous.toLowerCase(), day);
    const { book, trip, pattern, runs } = found;
    assert.ok(runs && trip[5]!.includes(famous) && !more.some((other) => other.runs));
    assert.deepEqual([book.table.from, book.table.to], [from, to]);
    assert.equal(pattern.calls[0], 'cn-vnp');
    assert.match(pattern.calls.at(-1)!, /^cn-(aoh|shh)$/);
    const [numbers, ...files] = asked();
    assert.equal(numbers, `cn-rail/timetables/${id}/numbers`);
    assert.ok(files.length === 1 && /\/\d+$/.test(files[0]) && files[0].includes(id), files.join(' '));

    const [own] = await findTrips(china, trip[0], day, 'cn-vnp');
    assert.equal(own.trip, trip);
    assert.deepEqual(asked(), []);
  }
  const before = editions.map(({ from }) => from).sort()[0];
  assert.deepEqual(await findTrips(china, famous, serviceDay(before, -1)), []);
  assert.deepEqual(await findTrips(china, 'G99999', editions[0].day), []);
});

test('a board has the trains of its day from the files of its station', async () => {
  const asked = serveNetworks();
  const china = await openNetwork('cn-rail');
  const [{ id, day }] = editionsOf(china.entry);
  const [{ trip, book, pattern }] = await findTrips(china, famous, day);
  asked();
  const books = await booksAt(china, ['cn-vnp'], day);
  assert.ok(asked().every((path) => path.startsWith(`cn-rail/timetables/${id}/`)));
  const calls = books.flatMap((own) => callsAt(own, new Set(['cn-vnp']), day));
  assert.ok(calls.length > 100);
  const [call, ...others] = calls.filter(({ trip: [key] }) => key === trip[0]);
  assert.deepEqual([call.index, call.departs, others], [0, book.times(trip)[1], []]);
  assert.equal(call.pattern.calls.at(-1), pattern.calls.at(-1));

  const japan = await openNetwork('jp-rail');
  asked();
  assert.deepEqual(await booksAt(japan, ['jp-tokyo-jr-east'], day), []);
  assert.deepEqual(asked(), []);
});

test('the sections of a trip come from the cells that hold them, each with its own number', async () => {
  const asked = serveNetworks();
  const china = await openNetwork('cn-rail');
  const [{ pattern }] = await findTrips(china, famous, editionsOf(china.entry)[0].day);
  asked();
  const wanted = pattern.path!.filter((number) => number !== null);
  const sections = await sectionsOf('cn-rail', [...wanted, ...wanted]);
  assert.equal(sections.size, new Set(wanted).size);
  pattern.path!.forEach((number, i) => {
    if (number === null) return;
    const { from, to } = sections.get(number)!;
    assert.deepEqual([from, to].sort(), [pattern.calls[i], pattern.calls[i + 1]].sort());
  });
  const [cells, ...parts] = asked();
  assert.equal(cells, 'cn-rail/paths');
  assert.ok(parts.length && parts.length <= wanted.length);
  assert.equal((await sectionsOf('cn-rail', [])).size, 0);
  assert.deepEqual(asked(), []);
});

test('the passengers of a station come from its own file, and those of a city from all', async () => {
  const asked = serveNetworks();
  const { networks } = await readIndex();
  const city = networks.find(({ id }) => id === 'sg-transit')!;
  asked();
  const one = await demandOf(city, ['sg-q2641398']);
  assert.equal(asked().length, 1);
  assert.match(one.month, /^\d{4}-\d\d$/);
  const all = await demandOf(city);
  assert.equal(asked().length, city.demandShards! - 1);
  assert.equal(Object.keys(all.places).length, city.counts.demand);
  assert.deepEqual(all.places['sg-q2641398'], one.places['sg-q2641398']);
});

const entryOf = (id: string, rest: Partial<NetworkEntry> = {}) =>
  ({ id, counts: {}, layers: {}, timetables: [], capabilities: [], ...rest }) as unknown as NetworkEntry;
const tableOf = (rest: Partial<TimetableEntry>): TimetableEntry => ({
  id: 'book',
  source: 'city',
  version: '1',
  from: '2027-01-01',
  to: '2027-12-31',
  shards: 4,
  trips: 1,
  places: 1,
  ...rest,
});

test('the map reads the trips of its hours and its frame, with those of the night before', async () => {
  const windows: Window[] = [
    { file: 'timetables/book/h/morning', start: 21_600, end: 36_000, trips: 1, frame: [0, 0, 1, 1] },
    { file: 'timetables/book/h/far', start: 21_600, end: 36_000, trips: 1, frame: [5, 5, 6, 6] },
    { file: 'timetables/book/h/night', start: 80_000, end: 90_000, trips: 1, frame: [0, 0, 1, 1] },
  ];
  const table = tableOf({ nights: 1 });
  const files = Object.fromEntries(windows.map(({ file }) => [`windows/${file}`, timetable({})]));
  const asked = serveNetworks({
    'windows/timetables/book/hours': windows,
    ...files,
    'windows/timetables/small/0': timetable({}),
  });
  const net = netOf({ entry: entryOf('windows'), places: [] });
  const read = async (...range: [number, number, [number, number, number, number]?]) => {
    await windowsOf(net, table, ...range);
    return asked().map((path) => path.split('/').at(-1));
  };
  assert.deepEqual(await read(25_000, 26_000, [0.5, 0.5, 2, 2]), ['hours', 'morning']);
  assert.deepEqual(await read(1000, 2000), ['night']);
  assert.deepEqual(await read(40_000, 50_000), []);
  assert.deepEqual(await read(36_000, 80_000), []);
  assert.deepEqual(await read(25_000, 26_000), ['far']);
  await windowsOf(net, tableOf({ id: 'small', shards: 1 }), 0, 1);
  assert.deepEqual(asked(), ['windows/timetables/small/0']);
});

test('posted intervals have a file of their own where a timetable is cut', async () => {
  const timetables = [
    tableOf({ id: 'cut', frequency: true }),
    tableOf({ id: 'whole', shards: 1 }),
    tableOf({ id: 'plain' }),
    tableOf({ id: 'past', shards: 1, to: '2027-01-01' }),
  ];
  const asked = serveNetworks({
    'posted/timetables/cut/frequency': timetable({}),
    'posted/timetables/whole/0': timetable({}),
  });
  const net = netOf({ entry: entryOf('posted', { timetables }), places: [] });
  assert.equal((await frequenciesOn(net, '2027-02-01')).length, 2);
  assert.deepEqual(asked(), ['posted/timetables/cut/frequency', 'posted/timetables/whole/0']);
});

test('a file that failed is asked for again with the index that led to it', async () => {
  const network = entryOf('broken');
  const files: Record<string, unknown> = { index: { networks: [network] }, 'broken/operators': [] };
  const { openNetwork: open } = (await import(`${new URL('../src/transport/data.ts', import.meta.url)}?broken`)) as {
    openNetwork: typeof openNetwork;
  };
  let asked = serveNetworks(files);
  await assert.rejects(open('broken'));
  assert.deepEqual(asked(), ['index', 'broken/places', 'broken/operators']);
  asked = serveNetworks({ ...files, 'broken/places': [place('central', 0)] });
  assert.equal((await open('broken')).place('central')?.names.en, 'central Station');
  assert.deepEqual(asked(), ['index', 'broken/places', 'broken/operators']);
});

test('a part that a new deployment cut anew is found again, without mixing the two', async () => {
  const section = (from: string): Section => ({
    from,
    to: 'b',
    lines: [],
    path: [
      [0, 0],
      [1, 1],
    ],
  });
  const read = async (number: number) => (await sectionsOf('moved', [number])).get(number)?.from;
  serveNetworks({ 'moved/paths': [{ first: 0 }, { first: 1 }], 'moved/paths/0': [section('old')] });
  assert.equal(await read(0), 'old');
  await assert.rejects(read(1));
  serveNetworks({ 'moved/paths': [{ first: 0 }], 'moved/paths/0': [section('new'), section('next')] });
  assert.deepEqual([await read(1), await read(0)], ['next', 'new']);
});
