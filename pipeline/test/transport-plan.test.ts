import assert from 'node:assert/strict';
import test from 'node:test';
import type { Link, Pattern, Timetable, Trip } from '../src/transport/model.ts';
import type { Net } from '../src/transport/net.ts';
import { isRide, type Journey, plan, type Query, type Ride } from '../src/transport/plan.ts';
import { Book } from '../src/transport/timetable.ts';
import { daily, line, netOf, place, timetable } from './transport-sample.ts';

const day = '2027-01-02';
const hour = 3600;
const minute = 60;
const week = [daily('2027-01-01', '2027-01-31')];

/** Calls two minutes apart, with no time at the platform. */
const steady = (calls: number) => Array.from({ length: calls }, (_, i) => [i * 120, i * 120]).flat();
const bookOf = (net: Net, rest: Partial<Timetable>) =>
  new Book(timetable({ from: '2027-01-01', to: '2027-01-31', calendars: week, ...rest }), net.pattern);
const route = (journeys: Journey[]) =>
  journeys.map(({ legs }) =>
    legs.map((leg) => (isRide(leg) ? `${leg.line} ${leg.calls.join('>')}` : `walk ${leg.from}>${leg.to}`)).join(', '),
  );
/** Every leg begins where the one before it ended, and no vehicle leaves before its passenger is there. */
function assertJoined(journey: Journey, from: string, to: string) {
  let [at, time] = [from, journey.start ?? 0];
  for (const leg of journey.legs) {
    assert.equal(isRide(leg) ? leg.calls[0] : leg.from, at);
    at = isRide(leg) ? leg.calls.at(-1)! : leg.to;
    if (!isRide(leg)) time += leg.seconds;
    else if (leg.board !== undefined) {
      assert.ok(leg.board >= time && leg.alight! > leg.board);
      time = leg.alight!;
    }
  }
  assert.equal(at, to);
}

const places = 'abcdefgh'.split('').map((id, i) => place(id, i));
const pattern = (id: string, calls: string, rest: Partial<Pattern> = {}): Pattern => ({
  id,
  lines: [id.split('.')[0]],
  calls: calls.split(''),
  ...rest,
});

const rail = netOf({
  places,
  lines: [line('red'), line('blue')],
  patterns: [pattern('red.1', 'abcd'), pattern('red.2', 'dcba'), pattern('blue.1', 'cefg')],
});
const trains = bookOf(rail, {
  profiles: [steady(4)],
  trips: [
    ['', 'red.1', 0, 0, 8 * hour],
    ['', 'red.1', 0, 0, 8 * hour + 600],
    ['', 'red.2', 0, 0, 8 * hour],
    ['', 'blue.1', 0, 0, 8 * hour + 360],
    ['', 'blue.1', 0, 0, 8 * hour + 480],
  ],
});
const ask = (from: string, to: string, time: number, rest: Partial<Query> = {}, links: Link[] = []) =>
  plan(rail, links, [trains], { from, to, date: day, time, ...rest });

test('a ride is the next one in the direction of travel, with its calls and its times', () => {
  const [journey, ...others] = ask('b', 'd', 8 * hour + 121);
  assert.deepEqual(others, []);
  const { legs, ...rest } = journey;
  assert.deepEqual(rest, { seconds: 839, start: 8 * hour + 121, end: 8 * hour + 960, walking: 0, rides: 1 });
  const [{ kilometers, ...ride }] = legs as Ride[];
  assert.deepEqual(ride, {
    line: 'red',
    pattern: 'red.1',
    calls: ['b', 'c', 'd'],
    index: 1,
    seconds: 240,
    board: 8 * hour + 720,
    alight: 8 * hour + 960,
    basis: 'timetable',
  });
  assert.ok(Math.abs(kilometers - 2.06) < 0.01);
  assert.deepEqual(route(ask('d', 'b', 8 * hour)), ['red d>c>b']);
});

test('a change leaves four minutes to reach the next train', () => {
  const [journey] = ask('a', 'g', 8 * hour);
  assertJoined(journey, 'a', 'g');
  assert.deepEqual(route([journey]), ['red a>b>c, blue c>e>f>g']);
  assert.equal((journey.legs[1] as { board: number }).board, 8 * hour + 480);
  assert.deepEqual(ask('a', 'g', 8 * hour + 1), []);
});

test('a train that runs one way carries nobody back, even where the map knows no direction', () => {
  assert.deepEqual(ask('g', 'c', 8 * hour), []);
  const back = netOf({ places, lines: [line('blue')], patterns: [pattern('blue.1', 'cefg', { both: true })] });
  const book = bookOf(back, { profiles: [steady(4)], trips: [['', 'blue.1', 0, 0, 8 * hour]] });
  const query = { from: 'g', to: 'c', date: day, time: 8 * hour };
  assert.deepEqual(plan(back, [], [book], query), []);
  assert.deepEqual(route(plan(back, [], [], query)), ['blue g>f>e>c']);
});

test('no train runs on a day outside the timetable or hours after the last one', () => {
  assert.deepEqual(ask('a', 'd', 8 * hour, { date: '2027-02-01' }), []);
  assert.deepEqual(ask('a', 'd', 9 * hour), []);
  assert.deepEqual(ask('a', 'd', 2 * hour), []);
});

test('places that are unknown, the same or not open every day have no journey', () => {
  for (const [from, to] of [
    ['a', 'nowhere'],
    ['constructor', 'a'],
    ['a', 'a'],
  ])
    assert.deepEqual(ask(from, to, 8 * hour), []);
  const race = netOf({
    places: [place('a', 0), place('b', 1, 0, { occasional: true }), place('c', 2)],
    lines: [line('red')],
    patterns: [pattern('red.1', 'abc')],
  });
  const query = { date: day, time: 8 * hour };
  assert.deepEqual(plan(race, [], [], { from: 'a', to: 'b', ...query }), []);
  assert.deepEqual(route(plan(race, [], [], { from: 'a', to: 'c', ...query })), ['red a>b>c']);
});

test('a journey between complexes uses any of their stations and none between two parts of one', () => {
  const net = netOf({
    places: [
      place('hub', 0, 0, { kind: 'complex' }),
      place('a', 0, 0, { parent: 'hub' }),
      place('b', 0.1, 0, { parent: 'hub' }),
      place('c', 3),
    ],
    lines: [line('red')],
    patterns: [pattern('red.1', 'bc')],
  });
  const query = { date: day, time: 0 };
  assert.deepEqual(route(plan(net, [], [], { from: 'hub', to: 'c', ...query })), ['red b>c']);
  assert.deepEqual(plan(net, [], [], { from: 'a', to: 'hub', ...query }), []);
});

const mixed = netOf({
  places,
  lines: [line('bus', { mode: 'bus' }), line('metro')],
  patterns: [pattern('bus.1', 'ab', { distance: [0, 2] }), pattern('metro.1', 'bc')],
});
const night = (train: number) => [
  bookOf(mixed, {
    profiles: [[0, 0, 200, 210]],
    trips: [['', 'metro.1', 0, 0, train * minute]],
    windows: {
      'bus.1': [[0, [400 * minute, 400 * minute], [1455 * minute, 1455 * minute]]],
    },
  }),
];

test('a late bus can reach a train after midnight, and misses the one that left before', () => {
  const query = { from: 'a', to: 'c', date: day, time: 1435 * minute };
  const [journey] = plan(mixed, [], night(1460), query);
  assertJoined(journey, 'a', 'c');
  assert.deepEqual(
    journey.legs.map((leg) => isRide(leg) && leg.basis),
    ['interval', 'timetable'],
  );
  assert.ok(journey.end! > 1440 * minute);
  assert.deepEqual(plan(mixed, [], night(1445), query), []);
});

test('a train or a bus of the day before is still there after midnight, and none of the day after', () => {
  const only = (ran: string) => {
    const [book] = night(1460);
    return [new Book({ ...book.table, calendars: [daily(ran)] }, mixed.pattern)];
  };
  const leaves = (ran: string, from: string, to: string) =>
    plan(mixed, [], only(ran), { from, to, date: day, time: 10 * minute }).map(
      ({ legs }) => (legs[0] as Ride).board! / minute,
    );
  assert.deepEqual(leaves('2027-01-01', 'b', 'c'), [20]);
  assert.deepEqual(leaves('2027-01-01', 'a', 'b'), [15]);
  for (const ran of [day, '2027-01-03'])
    assert.deepEqual([leaves(ran, 'b', 'c'), leaves(ran, 'a', 'b')], [[], []], ran);
});

test('the next train is the first to leave, in whatever order the timetable lists them', () => {
  const starts = [9, 8.5, 10, 8.2, 11].map((hours) => hours * hour);
  const book = bookOf(rail, {
    profiles: [steady(4)],
    trips: starts.map((start) => ['', 'red.1', 0, 0, start]),
  });
  const board = (time: number) => {
    const [journey] = plan(rail, [], [book], { from: 'c', to: 'd', date: day, time });
    return ((journey.legs[0] as Ride).board! - 240) / hour;
  };
  assert.deepEqual([board(8 * hour), board(8.4 * hour), board(8.6 * hour)], [8.2, 8.5, 9]);
});

test('a train on the third day of its run can be boarded like any other', () => {
  const net = netOf({ places, lines: [line('far')], patterns: [pattern('far.1', 'abc')] });
  const book = bookOf(net, {
    calendars: [daily('2027-01-01')],
    profiles: [[0, 0, 48 * hour, 48 * hour + 300, 50 * hour, 50 * hour]],
    trips: [['', 'far.1', 0, 0, 8 * hour]],
  });
  assert.equal(book.nights, 2);
  const [journey] = plan(net, [], [book], { from: 'b', to: 'c', date: '2027-01-03', time: 8 * hour });
  assert.equal((journey?.legs[0] as { board: number })?.board, 8 * hour + 300);
});

test('posted intervals give half of their mean as the wait, inside the hours alone', () => {
  const net = netOf({
    places,
    lines: [line('bus', { mode: 'bus' })],
    patterns: [pattern('bus.1', 'abc', { distance: [0, 2, 4] })],
  });
  const book = bookOf(net, {
    headways: { 'bus.1': [[0, 6 * hour, 9 * hour, 600, 1200]] },
    windows: { 'bus.1': [[0, [6 * hour, 6 * hour, null], [22 * hour, 22 * hour, null]]] },
  });
  const at = (time: number, to = 'b') => plan(net, [], [book], { from: 'a', to, date: day, time });
  const [journey] = at(8 * hour);
  const [ride] = journey.legs.filter(isRide);
  assert.equal(ride.basis, 'interval');
  assert.equal(ride.board, 8 * hour + 450);
  assert.equal(ride.kilometers, 2);
  assert.ok(ride.seconds % minute === 0 && ride.seconds > 4 * minute && ride.seconds < 6 * minute);
  assert.equal((at(5 * hour)[0].legs[0] as { board: number }).board, 6 * hour);
  assert.equal((at(22 * hour)[0].legs[0] as { board: number }).board, 22 * hour);
  assert.deepEqual(at(22 * hour + 1), []);
  assert.deepEqual(at(8 * hour, 'c'), []);
});

test('no ride goes between two calls that are closed to each other', () => {
  const net = netOf({
    places,
    lines: [line('express')],
    patterns: [pattern('express.1', 'abc', { closed: [[0, 1]] }), pattern('express.2', 'cba', { closed: [[1, 2]] })],
  });
  const book = bookOf(net, {
    profiles: [steady(3)],
    trips: [
      ['', 'express.1', 0, 0, 8 * hour],
      ['', 'express.2', 0, 0, 8 * hour],
    ],
  });
  for (const books of [[book], []]) {
    const at = (from: string, to: string) =>
      route(plan(net, [], books, { from, to, date: day, time: 8 * hour, sort: 'direct' }));
    assert.deepEqual(at('a', 'b'), []);
    assert.deepEqual(at('b', 'a'), []);
    assert.deepEqual(at('a', 'c'), ['express a>b>c']);
    assert.deepEqual(at('c', 'a'), ['express c>b>a']);
  }
});

test('without a timetable a loop goes on over its first stop, and no clock time is given', () => {
  const net = netOf({
    places: [place('a', 0), place('b', 1), place('c', 1, 1), place('d', 0, 1)],
    lines: [line('tram', { mode: 'light-rail' })],
    patterns: [pattern('tram.1', 'abcda')],
  });
  const [journey] = plan(net, [], [], { from: 'd', to: 'b', date: day, time: 0 });
  assert.deepEqual(route([journey]), ['tram d>a>b']);
  const [ride] = journey.legs.filter(isRide);
  assert.equal(ride.basis, 'estimate');
  assert.ok(!('board' in ride) && !('start' in journey) && !('end' in journey));
  assert.equal(journey.seconds, ride.seconds);

  const order = 'abcd';
  for (const from of order)
    for (const to of order) {
      if (from === to) continue;
      const [found] = plan(net, [], [], { from, to, date: day, time: 0 });
      const start = order.indexOf(from);
      const steps = (order.indexOf(to) - start + 4) % 4;
      const around = Array.from({ length: steps + 1 }, (_, i) => order[(start + i) % 4]);
      assert.deepEqual(route([found]), [`tram ${around.join('>')}`]);
    }
});

test('an express bus is faster over the same stops', () => {
  const net = netOf({
    places,
    lines: [line('slow', { mode: 'bus' }), line('quick', { mode: 'bus' })],
    patterns: [pattern('slow.1', 'ah'), pattern('quick.1', 'ah', { kind: 'express' })],
  });
  assert.deepEqual(route(plan(net, [], [], { from: 'a', to: 'h', date: day, time: 0 })), ['quick a>h', 'slow a>h']);
});

test('a train that runs through to another line spares the change', () => {
  const through = (corridor: boolean) =>
    netOf({
      places,
      lines: [
        line('red'),
        line('blue'),
        ...(corridor ? [line('coast', { role: 'corridor', over: ['red', 'blue'] })] : []),
      ],
      patterns: [pattern('red.1', 'ab'), pattern('blue.1', 'bc')],
    });
  const on = (corridor: boolean) =>
    plan(through(corridor), [], [], { from: 'a', to: 'c', date: day, time: 0 })[0]
      .legs.filter(isRide)
      .map((ride) => ride.through);
  assert.deepEqual(on(true), [undefined, 'coast']);
  assert.deepEqual(on(false), [undefined, undefined]);

  const other = netOf({
    places,
    lines: [line('red'), line('blue'), line('coast', { role: 'corridor', over: ['red', 'green'] })],
    patterns: [pattern('red.1', 'ab'), pattern('blue.1', 'bc')],
  });
  const [journey] = plan(other, [], [], { from: 'a', to: 'c', date: day, time: 0 });
  assert.ok(journey.legs.every((leg) => !('through' in leg)));
});

test('lines without a known train stand in where no service goes, in both directions', () => {
  const net = netOf({
    places,
    lines: [line('track', { role: 'infrastructure', mode: 'rail', places: ['a', 'b', 'c'] })],
  });
  const [journey] = plan(net, [], [], { from: 'c', to: 'a', date: day, time: 0 });
  assert.deepEqual(route([journey]), ['track c>b>a']);
  assert.ok(!('pattern' in journey.legs[0]));
  assert.deepEqual(plan(net, [], [bookOf(net, {})], { from: 'c', to: 'a', date: day, time: 0 }), []);
});

const walk = (from: string, to: string, metres: number, rest: Partial<Link> = {}): Link => ({
  from,
  to,
  kind: 'walk',
  metres,
  ...rest,
});

test('a walk leads to a ride and away from it, and a way of one direction is not walked back', () => {
  const near = [walk('h', 'a', 144), walk('d', 'e', 200, { oneWay: true })];
  const [journey] = ask('h', 'e', 8 * hour - 120, {}, near);
  assertJoined(journey, 'h', 'e');
  assert.deepEqual(route([journey]), ['walk h>a, red a>b>c>d, walk d>e']);
  assert.equal(journey.walking, 344);
  assert.equal(journey.legs[0].seconds, 120);
  assert.deepEqual(ask('e', 'a', 8 * hour - 120, {}, near), []);
});

test('nobody is sent on foot for more than a kilometer, and a transfer inside a station is no such walk', () => {
  assert.deepEqual(ask('h', 'd', 7 * hour, {}, [walk('h', 'a', 1001)]), []);
  assert.deepEqual(route(ask('h', 'd', 7 * hour, {}, [walk('h', 'a', 1000)])), ['walk h>a, red a>b>c>d']);
  const inside = walk('h', 'a', 1001, { kind: 'transfer', seconds: 600 });
  assert.deepEqual(route(ask('h', 'd', 7 * hour, {}, [inside])), ['walk h>a, red a>b>c>d']);
  assert.deepEqual(route(ask('h', 'a', 7 * hour, {}, [walk('h', 'a', 300)])), ['walk h>a']);
});

test('of two changes that take as long, the one inside the gates comes first', () => {
  const net = netOf({
    places,
    lines: [line('red'), line('blue'), line('green')],
    patterns: [pattern('red.1', 'ab'), pattern('blue.1', 'cf'), pattern('green.1', 'df')],
  });
  const change = (to: string, paid: boolean) => walk('b', to, 100, { kind: 'transfer', seconds: 120, paid });
  const book = bookOf(net, {
    profiles: [[0, 0, 600, 600]],
    trips: [8, 8.5].flatMap((start) => ['red.1', 'blue.1', 'green.1'].map((id): Trip => ['', id, 0, 0, start * hour])),
  });
  const first = (inside: string, outside: string) =>
    (
      plan(net, [change(inside, true), change(outside, false)], [book], {
        from: 'a',
        to: 'f',
        date: day,
        time: 8 * hour,
      })[0].legs[1] as Link
    ).to;
  assert.deepEqual([first('c', 'd'), first('d', 'c')], ['c', 'd']);
});

test('the order of the results follows what was asked for', () => {
  const net = netOf({
    places,
    lines: [line('slow'), line('fast'), line('quick')],
    patterns: [pattern('slow.1', 'ad'), pattern('fast.1', 'ab'), pattern('quick.1', 'bd')],
  });
  const book = bookOf(net, {
    profiles: [
      [0, 0, 1800, 1800],
      [0, 0, 120, 120],
    ],
    trips: [
      ['', 'slow.1', 0, 0, 8 * hour],
      ['', 'fast.1', 0, 1, 8 * hour],
      ['', 'quick.1', 0, 1, 8 * hour + 600],
      ['', 'quick.1', 0, 1, 8 * hour + 1200],
    ],
  });
  const links = [walk('a', 'b', 800)];
  const sorted = (sort?: Query['sort']) =>
    route(plan(net, links, [book], { from: 'a', to: 'd', date: day, time: 8 * hour, ...(sort ? { sort } : {}) }));
  const [change, foot, slow] = ['fast a>b, quick b>d', 'walk a>b, quick b>d', 'slow a>d'];
  assert.deepEqual(sorted(), [change, foot, slow]);
  assert.deepEqual(sorted('changes').slice(0, 2), [foot, slow]);
  assert.deepEqual(sorted('walk').slice(0, 2), [change, slow]);
  assert.deepEqual(sorted('direct'), ['slow a>d']);
});

test('a line that does not run at present carries nobody', () => {
  const net = (suspended?: true) =>
    netOf({
      places,
      lines: [
        line('ferry', { mode: 'ferry', ...(suspended ? { suspended } : {}) }),
        line('track', { role: 'infrastructure', places: ['c', 'd'], ...(suspended ? { suspended } : {}) }),
      ],
      patterns: [pattern('ferry.1', 'ab', { both: true })],
    });
  const query = { date: day, time: 0 };
  assert.deepEqual(route(plan(net(), [], [], { from: 'b', to: 'a', ...query })), ['ferry b>a']);
  assert.deepEqual(plan(net(true), [], [], { from: 'b', to: 'a', ...query }), []);
  assert.deepEqual(plan(net(true), [], [], { from: 'c', to: 'd', ...query }), []);
});

test('a way with more changes that is no shorter is left out', () => {
  const net = netOf({
    places,
    lines: [line('red'), line('feeder')],
    patterns: [pattern('red.1', 'abc'), pattern('feeder.1', 'ab'), pattern('red.2', 'bc')],
  });
  assert.deepEqual(route(plan(net, [], [], { from: 'a', to: 'c', date: day, time: 0 })), ['red a>b>c']);
});

test('the places of a journey are never turned around', () => {
  const calls = new Map(rail.patterns.map(({ id, calls }) => [id, calls.join('')]));
  for (const from of 'abcdefg')
    for (const to of 'abcdefg')
      for (const journey of ask(from, to, 8 * hour)) {
        assertJoined(journey, from, to);
        for (const ride of journey.legs.filter(isRide))
          assert.equal(calls.get(ride.pattern!)!.indexOf(ride.calls.join('')), ride.index);
      }
});
