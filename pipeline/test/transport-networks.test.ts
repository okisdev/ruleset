import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { digest } from '../src/archives.ts';
import type { Names } from '../src/formats.ts';
import { data } from '../src/paths.ts';
import { groundFiles } from '../src/publish/ground.ts';
import { streets } from '../src/tile-archive.ts';
import { distancePrice } from '../src/transport/fare.ts';
import { type Directory, loadTransport, sharedErrors } from '../src/transport/load.ts';
import { type Net } from '../src/transport/net.ts';
import { isRide, type Journey, plan, type Query } from '../src/transport/plan.ts';
import { networkIds, type Stored } from '../src/transport/store.ts';
import { Book, callsAt, hoursAt, intervalsOn } from '../src/transport/timetable.ts';
import { called, city, netOf, place } from './transport-sample.ts';

/** What the directory lists, by the names of its files alone: its own tests read the rest. */
const listed = (folder: string) =>
  readdirSync(join(data, folder)).flatMap((file) =>
    Object.keys(JSON.parse(readFileSync(join(data, folder, file), 'utf8'))).map((key) => ({
      id: `${file.slice(0, -5)}-${key}`,
    })),
  );
const directory = {
  brands: readdirSync(join(data, 'brands')).map((file) => ({ id: file.slice(0, -5) })),
  stations: [...listed('stations'), ...listed('generated/stations')],
  cities: listed('cities'),
} as unknown as Directory;

let networks: Map<string, Stored>;
const nets = new Map<string, Net>();
before(async () => {
  networks = new Map((await loadTransport(directory)).map((network) => [network.manifest.id, network]));
  for (const [id, { manifest, places, labels, operators, lines, patterns }] of networks)
    nets.set(
      id,
      netOf({
        entry: { signs: manifest.signs },
        places,
        labels,
        operators: operators.map((operator) => ({ ...operator, names: {} })),
        lines,
        patterns,
      }),
    );
});

/** The names, the calls and the books of one network. */
function open(id: string) {
  const [network, net] = [networks.get(id)!, nets.get(id)!];
  return {
    network,
    net,
    places: new Map(network.places.map((entry) => [entry.id, entry])),
    calls: (pattern: string) => net.pattern(pattern)!.calls,
    books: network.timetables.map((table) => new Book(table, net.pattern)),
  };
}
const linesOf = (journey: Journey) => journey.legs.filter(isRide).map(({ line }) => line);

test('every stored network loads and none has an error', () => {
  assert.deepEqual([...networks.keys()], networkIds());
  for (const id of ['airport-links', 'cn-rail', 'hk-transit', 'jp-rail', 'sg-transit']) assert.ok(networks.has(id), id);
});

test('a place of two networks has one name and one position', () => {
  const shared = (name: string, x: number, names: Names = {}) => ({
    ...city(),
    places: [place('west', x, 0, { names: { ...names, ...called(name).names } })],
  });
  assert.deepEqual(sharedErrors([shared('West', 0), shared('West', 0.5)]), []);
  assert.match(
    sharedErrors([shared('West', 0, { ja: '西' }), shared('West', 0, { ko: '西' })]).join(),
    /has two names/,
  );
  assert.match(
    sharedErrors([shared('West', 0), shared('Kowloon', 0)]).join(),
    /^west in xx-city and xx-city has two names$/,
  );
  assert.match(sharedErrors([shared('West', 0), shared('West', 2)]).join(), /is in two positions/);
});

test('West Kowloon is one place, where the Chinese network meets the one of Hong Kong', () => {
  const [china, hongkong] = [open('cn-rail'), open('hk-transit')];
  assert.deepEqual(
    china.net.withCode('XJA').map(({ id }) => id),
    ['hk-wek'],
  );
  assert.ok(!china.places.has('cn-xja'));
  assert.ok(hongkong.places.get('hk-wek')!.border);
  assert.ok(hongkong.network.links.some(({ from, to }) => [from, to].includes('hk-wek')));
  assert.deepEqual(china.places.get('hk-wek')!.names, hongkong.places.get('hk-wek')!.names);
});

test('no station of Japan stands for two operators, and a complex only holds others', () => {
  const { network, net } = open('jp-rail');
  for (const { id, kind, operators = [] } of network.places) {
    if (kind === 'complex') assert.ok(!operators.length && net.parts(id).length > 0, id);
    else assert.equal(operators.length, 1, id);
  }
  const names = new Set(net.parts('jp-tokyo').flatMap(({ operators }) => operators!));
  assert.ok(names.has('jr-east') && names.has('jr-central') && names.has('tokyo-metro'));
});

test('a Chinese station has every code of its editions, and a position that nobody is sure of is missing', () => {
  const { net, places } = open('cn-rail');
  const [west] = net.withCode('JGK');
  assert.deepEqual(net.withCode('EII'), [west]);
  assert.equal(net.withCode('UUH')[0].id, 'cn-uuh');
  assert.equal(places.get('cn-dyg')!.position, undefined);
  assert.deepEqual([places.get('cn-aoh')!.names['zh-Hans'], places.get('cn-aoh')!.city], ['上海虹桥站', 'cn-shanghai']);
});

test('the Chinese editions follow each other without a gap, and no train runs outside its own', () => {
  const { books } = open('cn-rail');
  const days = (day: string, step: number) => new Date(Date.parse(day) + step * 86_400_000).toISOString().slice(0, 10);
  for (const [i, { table }] of books.entries()) {
    if (i) assert.equal(table.from, days(books[i - 1].table.to, 1));
    for (const { from, to } of table.calendars) assert.ok(table.from <= from && to <= table.to);
  }
  const { table } = books.at(-1)!;
  const number = (day: string) =>
    books.flatMap((book) => callsAt(book, new Set(['cn-vnp']), day)).filter(({ trip }) => trip[5]?.includes('G3'));
  assert.equal(number(table.from).length, 1);
  assert.equal(number(days(table.to, 1)).length, 0);
});

test('Singapore keeps interchanges, bus stops and both visits of a loop to one stop', () => {
  const { network, net, places, calls } = open('sg-transit');
  const orchard = places.get('sg-q2641398')!;
  assert.deepEqual(net.signs(orchard), ['NS22', 'TE14']);
  assert.ok(network.exits.some(({ place: id, ref }) => id === orchard.id && ref === 'Exit 7'));
  assert.ok(
    network.links.some(({ from, to }) => [from, to].sort().join() === [orchard.id, 'sg-stop-09023'].sort().join()),
  );
  assert.equal(places.get('sg-stop-09023')!.road, 'Orchard Turn');
  assert.deepEqual(
    net
      .callsAt(['sg-stop-80199'])
      .filter(({ pattern }) => pattern.lines.includes('sg-bus-11'))
      .map(({ index }) => index + 1),
    [7, 18],
  );
  assert.ok(calls('sg-bus-190.1').includes('sg-stop-09047') && !calls('sg-bus-190.1').includes('sg-stop-09023'));
  assert.ok(calls('sg-bus-190.2').includes('sg-stop-09023') && !calls('sg-bus-190.2').includes('sg-stop-09047'));
  assert.ok(network.demand!.places['sg-stop-09023'].some(Boolean));
});

const day = '2027-01-02';
test('a holiday in Singapore has the hours of a Sunday, and the last bus leaves after midnight', () => {
  const { books, calls } = open('sg-transit');
  const [book] = books;
  const hours = (pattern: string, stop: string, date: string) =>
    hoursAt(book, pattern, calls(pattern).indexOf(stop), date);
  const sunday = hours('sg-bus-190.1', 'sg-stop-09047', '2027-01-03')!;
  assert.deepEqual(hours('sg-bus-190.1', 'sg-stop-09047', '2027-01-01'), sunday);
  assert.ok(sunday.last > 86_400);
  assert.notDeepEqual(hours('sg-bus-190.1', 'sg-stop-09047', day), sunday);
  assert.ok(calls('sg-bus-950.1').includes('sg-stop-47711'));
  assert.equal(hours('sg-bus-950.1', 'sg-stop-47711', day), undefined);
});

test('trains of Singapore have times until the timetable ends', () => {
  const { books, calls } = open('sg-transit');
  const leaving = (date: string) =>
    callsAt(books[0], new Set([calls('sg-east-west-line.3')[0]]), date).filter(
      ({ pattern, index }) => pattern.id === 'sg-east-west-line.3' && index === 0,
    ).length;
  assert.ok(leaving(day) > 50);
  assert.equal(leaving('2029-01-01'), 0);
});

test('direct buses of Singapore respect direction and night, and cost what their distance says', () => {
  const { network, net, books } = open('sg-transit');
  const direct = (from: string, to: string, hour: number) =>
    plan(net, network.links, books, { from, to, date: day, time: hour * 3600, sort: 'direct' });
  const [bus] = direct('sg-stop-09023', 'sg-stop-44009', 12);
  assert.deepEqual(linesOf(bus), ['sg-bus-190']);
  assert.ok(bus.end! > 12 * 3600 + 20 * 60);
  assert.equal(distancePrice(net, network.fares[0], bus, day), 224);
  assert.ok(!direct('sg-stop-09047', 'sg-stop-44009', 12).some((journey) => linesOf(journey).includes('sg-bus-190')));
  assert.deepEqual(direct('sg-stop-09023', 'sg-stop-44009', 2.6), []);
});

test('the airport of Singapore reaches Orchard through Tanah Merah, one leg after the other', () => {
  const { network, net, books } = open('sg-transit');
  const [from, to] = ['sg-q3268527', 'sg-q2641398'];
  const [journey] = plan(net, network.links, books, { from, to, date: day, time: 12 * 3600 });
  assert.ok(journey.rides >= 2 && journey.end! < 14 * 3600);
  let stop = from;
  for (const leg of journey.legs) {
    assert.equal(isRide(leg) ? leg.calls[0] : leg.from, stop);
    stop = isRide(leg) ? leg.calls.at(-1)! : leg.to;
  }
  assert.equal(stop, to);
});

test('a station of Hong Kong keeps one identifier beside the numbers of its fares', () => {
  const { net, places } = open('hk-transit');
  const code = (id: string, scheme: string) => net.code(places.get(id)!, scheme);
  assert.deepEqual([code('hk-hok', 'mtr-fare-rail'), code('hk-hok', 'mtr-fare-airport')], ['39', '44']);
  assert.deepEqual([code('hk-cen', 'mtr-fare-rail'), code('hk-001', 'mtr-fare-light')], ['1', '1']);
  assert.deepEqual(net.signs(places.get('hk-exh')!), ['EXH', 'EXC']);
  assert.ok(
    places.get('hk-suw')!.names.en!.startsWith('Sung Wong Toi') &&
      places.get('hk-tkw')!.names.en!.startsWith('To Kwa Wan'),
  );
});

test('Hong Kong has both branches of a line, other calls in each direction and whole loops', () => {
  const { net } = open('hk-transit');
  const ends = (line: string) => new Set(net.patternsOf(line).map((pattern) => pattern.calls.at(-1)));
  assert.ok(ends('hk-east-rail-line').isSupersetOf(new Set(['hk-low', 'hk-lmc'])));
  assert.ok(net.patternsOf('hk-tseung-kwan-o-line').some((p) => p.calls.join() === 'hk-tik,hk-tko,hk-lhp'));
  const [there, back] = net.patternsOf('hk-light-rail-505').map((pattern) => new Set(pattern.calls));
  assert.ok(there.symmetricDifference(back).size > 0);
  for (const line of ['hk-light-rail-705', 'hk-light-rail-706']) {
    const [loop] = net.patternsOf(line);
    assert.ok(loop.calls.length > 10 && loop.calls[0] === loop.calls.at(-1), line);
  }
});

test('journeys in Hong Kong respect branches, loops, race days and the gates of the airport line', () => {
  const { network, net } = open('hk-transit');
  const way = (from: string, to: string, sort: Query['sort'] = 'direct') =>
    plan(net, network.links, [], { from: `hk-${from}`, to: `hk-${to}`, date: day, time: 12 * 3600, sort });
  const calls = (journey: Journey) => journey.legs.filter(isRide).flatMap((leg) => leg.calls.slice(1)).length;
  assert.equal(way('exh', 'lmc')[0].rides, 1);
  assert.deepEqual(way('low', 'lmc'), []);
  assert.deepEqual(way('rac', 'adm'), []);
  assert.ok(way('hok', 'kow').length && !way('hok', 'kow').some((j) => linesOf(j).includes('hk-airport-express')));
  assert.equal(calls(way('hok', 'air')[0]), 3);
  assert.ok(way('550', '455').length);
  assert.equal(way('tst', 'ets', 'fast')[0].rides, 0);
  assert.ok(linesOf(way('exh', 'air', 'fast')[0]).includes('hk-airport-express'));
});

test('trams of Hong Kong have intervals on the day asked for and the funicular its two ends', () => {
  const { network, net, books } = open('hk-transit');
  const trams = network.lines.filter(({ mode }) => mode === 'tram');
  assert.ok(trams.length > 0);
  for (const { id } of trams)
    assert.ok(
      net.patternsOf(id).some((pattern) => books.some((book) => intervalsOn(book, pattern.id, '2027-01-04').length)),
      id,
    );
  assert.deepEqual(
    books.flatMap(({ table }) => table.trips),
    [],
  );
  const [hill] = network.lines.filter(({ mode }) => mode === 'funicular');
  assert.equal(net.patternsOf(hill.id).length, 2);
});

test('an exit of Hong Kong is the door at the street and is listed once', () => {
  const { network } = open('hk-transit');
  const doors = network
    .plans!['hk-suw'].floors.flatMap(({ facilities }) => facilities)
    .filter(({ ref }) => ref === 'A');
  assert.ok(doors.length > 1);
  const exit = network.exits.find(({ place: id, ref }) => id === 'hk-suw' && ref === 'A')!;
  assert.deepEqual(exit.position, doors.find(({ point }) => point[2] > 0)!.point.slice(0, 2));
  const keys = network.exits.map(({ place: id, ref }) => `${id}/${ref}`);
  assert.equal(new Set(keys).size, keys.length);
});

const travel = (file: string) => JSON.parse(readFileSync(join(data, 'travel', `${file}.json`), 'utf8'));

test('every place that serves an airport is in a network, and the large airports have one', () => {
  const places = new Set([...networks.values()].flatMap((network) => network.places.map(({ id }) => id)));
  const rows: [string, string][] = [
    ...travel('airport-stations').map(({ place: id, airport }): [string, string] => [id, airport]),
    ...travel('terminals').flatMap(({ stations, airport }) => stations.map((id: string) => [id, airport])),
  ];
  assert.deepEqual(
    rows.filter(([id]) => !places.has(id)),
    [],
  );
  const served = new Set(rows.map(([, airport]) => airport));
  for (const airport of [
    'cn-shanghai-hongqiao-international-airport',
    'cn-shanghai-pudong-international-airport',
    'hk-hong-kong-international-airport',
    'jp-kansai-international-airport',
    'jp-narita-international-airport',
    'jp-tokyo-haneda-international-airport',
    'kr-incheon-international-airport',
    'mo-macau-international-airport',
    'tw-taiwan-taoyuan-international-airport',
    'us-john-f-kennedy-international-airport',
  ])
    assert.ok(served.has(airport), airport);
});

test('airport lines keep the calls of their operator', () => {
  const links = open('airport-links');
  const count = (id: string) => links.calls(`${id}.1`).length;
  assert.deepEqual(
    ['tw-taoyuan-airport-mrt', 'mo-lrt-taipa-line', 'cn-shanghai-metro-line-2', 'kr-arex-all-stop'].map(count),
    [22, 13, 31, 14],
  );
  const express = open('hk-transit').net.patternsOf('hk-airport-express');
  assert.deepEqual(express.map(({ calls }) => calls.join()).sort(), [
    'hk-awe,hk-air,hk-tsy,hk-kow,hk-hok',
    'hk-hok,hk-kow,hk-tsy,hk-air,hk-awe',
  ]);
});

test('AirTrain JFK reaches its terminals in order and changes to the subway and the railroad on foot', () => {
  const { network, net, calls } = open('airport-links');
  const terminals = new Map(travel('airport-stations').map((row) => [row.place, row.terminals]));
  for (const id of ['us-airtrain-jfk-jamaica', 'us-airtrain-jfk-howard-beach']) {
    assert.ok(net.pattern(`${id}.1`)!.partial);
    assert.deepEqual(
      calls(`${id}.1`).flatMap((stop) => terminals.get(stop) ?? []),
      ['T8', 'T5', 'T6', 'T4'],
    );
  }
  const reached = (from: string) =>
    network.links.flatMap((link) => (link.from === from ? [link.to] : link.to === from ? [link.from] : []));
  const lines = (id: string) => reached(calls(`${id}.1`)[0]).flatMap((stop) => net.linesAt([stop]).map((on) => on.id));
  assert.deepEqual(lines('us-airtrain-jfk-howard-beach'), ['us-nyc-subway-a-far-rockaway']);
  assert.deepEqual(lines('us-airtrain-jfk-jamaica').sort(), ['us-lirr-grand-central-jamaica', 'us-lirr-penn-jamaica']);
});

test('each terminal of Haneda is reached by both of its railways', () => {
  const { net, places } = open('jp-rail');
  const reached = travel('terminals')
    .filter(({ airport }) => airport === 'jp-tokyo-haneda-international-airport')
    .map(({ terminal, stations }) => [
      terminal,
      stations.flatMap((id: string) => net.members(id).flatMap((part) => places.get(part)?.operators ?? [])).sort(),
    ]);
  const both = ['keikyu', 'tokyo-monorail'];
  assert.deepEqual(reached, [
    ['T1', both],
    ['T2', both],
    ['T3', both],
  ]);
});

test('a train number of Taiwan belongs to one stopping pattern and has its days', () => {
  const { network } = open('airport-links');
  const trains = network.patterns
    .filter(({ id }) => id.startsWith('tw-thsr-'))
    .flatMap(({ trains: listed }) => [...(listed!.forward ?? []), ...(listed!.back ?? [])]);
  assert.equal(new Set(trains.map(({ number }) => number)).size, trains.length);
  const days = (number: string) => trains.find((train) => train.number === number)!.days;
  assert.deepEqual([days('603'), days('1631')], [undefined, [1, 4, 5, 6, 7]]);
});

test('ferries at the airport of Hong Kong are for passengers in transit, and those that stopped are no journey', () => {
  const { network, net } = open('airport-links');
  const ferries = network.lines.filter(({ id }) => id.includes('-skypier-'));
  assert.ok(ferries.length > 0 && ferries.every(({ mode, transitOnly }) => mode === 'ferry' && transitOnly));
  const stopped = ferries.filter(({ suspended }) => suspended);
  assert.ok(stopped.length > 0);
  for (const { id } of stopped)
    for (const { calls } of net.patternsOf(id)) {
      const journeys = plan(net, network.links, [], { from: calls[0], to: calls.at(-1)!, date: day, time: 43_200 });
      assert.ok(!journeys.some((journey) => linesOf(journey).includes(id)), id);
    }
});

test('the street map is served in parts that make up the pinned file', async () => {
  const files = await groundFiles();
  const parts = [...files.values()];
  assert.ok(parts.slice(0, -1).every(({ length }) => length === streets.chunk));
  assert.deepEqual(
    [...files.keys()],
    parts.map((_, i) => streets.file(i)),
  );
  assert.equal(digest(Buffer.concat(parts)), streets.digest);
});
