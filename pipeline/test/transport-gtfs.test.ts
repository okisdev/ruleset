import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { gtfs } from '../src/transport/adapters/gtfs.ts';
import { plan } from '../src/transport/plan.ts';
import { Book, callsAt } from '../src/transport/timetable.ts';
import { at, called, city, fill, finished, netOf, temporary } from './transport-sample.ts';

const table = (columns: string, ...rows: (string | number)[][]) =>
  [columns, ...rows.map((row) => row.join(','))].join('\r\n') + '\r\n';

/** A feed with a metro that reverses at a station of two platforms, a bus with intervals and a night train. */
const feed = (): Record<string, string> => ({
  'agency.txt': `\uFEFF${table('agency_id,agency_name,agency_timezone', ['1', 'City Rail', 'America/New_York'])}`,
  'feed_info.txt': table('feed_publisher_name,feed_version', ['City', 'winter']),
  'stops.txt': table(
    'stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type,parent_station,zone_id,wheelchair_boarding',
    ['A', 'A1', 'Alpha', at(0)[1], at(0)[0], 0, '', 'zA', ''],
    ['B', '', '"Beta, Main Street"', at(1)[1], at(1)[0], 1, '', '', ''],
    ['B1', '', 'Beta platform 1', at(1)[1], at(1)[0], 0, 'B', 'zB', ''],
    ['B2', '', 'Beta platform 2', at(1)[1], at(1)[0], 0, 'B', 'zB', ''],
    ['C', '', 'Gamma', at(2)[1], at(2)[0], 0, '', 'zC', ''],
    ['D', '', 'Delta', at(2, 0.1)[1], at(2, 0.1)[0], 0, '', '', ''],
    ['E', '', 'Epsilon', at(2, 2)[1], at(2, 2)[0], 0, '', '', ''],
    ['X', 'North', 'North door', at(1, 0.1)[1], at(1, 0.1)[0], 2, 'B', '', 1],
    ['Z', '', 'Never served', at(9)[1], at(9)[0], 0, '', '', ''],
  ),
  'routes.txt': table(
    'route_id,agency_id,route_short_name,route_long_name,route_type,route_color',
    ['red', 1, 'R', 'Red Line', 1, 'FF0000'],
    ['seven', 1, '7', '', 3, ''],
    ['idle', 1, '9', 'No trips', 3, ''],
  ),
  'calendar.txt': table('service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date', [
    'week',
    1,
    1,
    1,
    1,
    1,
    0,
    0,
    20270101,
    20270331,
  ]),
  'calendar_dates.txt': table(
    'service_id,date,exception_type',
    ['week', 20270118, 2],
    ['week', 20270102, 1],
    ['gala', 20270110, 1],
    ['never', 20270110, 2],
  ),
  'trips.txt': table(
    'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id,trip_short_name',
    ['red', 'week', 't1', 'Gamma', 0, 's1', '101'],
    ['red', 'week', 't2', 'Gamma', 0, 's1', '103'],
    ['red', 'gala', 't3', 'Alpha', 1, '', ''],
    ['red', 'never', 't4', 'Gamma', 0, 's1', ''],
    ['seven', 'week', 'b1', 'Epsilon', 0, '', ''],
  ),
  'stop_times.txt': table(
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
    ['t1', '08:00:00', '08:00:00', 'A', 1],
    ['t1', '08:10:00', '08:10:30', 'C', 10],
    ['t1', '', '', 'B1', 2],
    ['t2', '23:58:00', '23:58:00', 'A', 1],
    ['t2', '24:03:00', '24:03:30', 'B1', 2],
    ['t2', '24:08:00', '24:08:30', 'C', 3],
    ['t3', '09:00:00', '09:00:00', 'C', 1],
    ['t3', '09:05:00', '09:06:00', 'B1', 2],
    ['t3', '09:07:00', '09:08:00', 'B2', 3],
    ['t3', '09:12:00', '09:12:00', 'A', 4],
    ['t4', '10:00:00', '10:00:00', 'A', 1],
    ['t4', '10:10:00', '10:10:00', 'C', 2],
    ['b1', '06:00:00', '06:00:00', 'D', 1],
    ['b1', '06:06:00', '06:06:00', 'E', 2],
  ),
  'frequencies.txt': table('trip_id,start_time,end_time,headway_secs', ['b1', '06:00:00', '22:00:00', 600]),
  'shapes.txt': table(
    'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence',
    ['s1', at(2)[1], at(2)[0], 3],
    ['s1', at(0)[1], at(0)[0], 1],
    ['s1', at(1)[1], at(1)[0], 2],
  ),
  'transfers.txt': table(
    'from_stop_id,to_stop_id,transfer_type,min_transfer_time',
    ['C', 'D', 2, 120],
    ['D', 'C', 2, 120],
    ['B1', 'B2', 2, 60],
    ['A', 'E', 3, ''],
  ),
  'fare_attributes.txt': table('fare_id,price,currency_type', ['near', '2.50', 'USD'], ['free', '0.00', 'USD']),
  'fare_rules.txt': table(
    'fare_id,route_id,origin_id,destination_id',
    ['near', '', 'zA', 'zB'],
    ['free', '', 'zA', 'zC'],
  ),
});

function read(files = feed()) {
  const [folder, kept] = [temporary(), temporary()];
  fill(folder, files);
  fill(join(kept, 'us-mini'), {
    'network.json': {
      ...city().manifest,
      id: 'us-mini',
      regions: ['us'],
      timezone: 'America/New_York',
      currency: 'USD',
      adapter: 'gtfs',
      signs: ['sign'],
      identifiedBy: ['gtfs-stop', 'gtfs-route'],
      sources: [{ id: 'feed', name: 'City Rail', url: 'https://example.com/', license: 'Open' }],
      layers: { places: 'feed', services: 'feed', patterns: 'feed', links: 'feed', exits: 'feed', paths: 'feed' },
      live: undefined,
      guides: undefined,
    },
    'operators.json': { 'city-rail': { codes: [{ scheme: 'gtfs-agency', value: '1' }] } },
    'names.json': { A: { 'zh-Hans': '甲站', 'zh-Hant': '甲站' } },
  });
  return gtfs('us-mini', folder, { kept });
}

test('a feed becomes a network that holds, with a place for each station that is served', () => {
  const draft = read();
  const { network } = finished(draft);
  assert.deepEqual(
    draft.places.map(({ id, kind, names, codes }) => [id, kind, names, codes!.map(({ value }) => value)]),
    [
      ['A', 'station', called('Alpha', '甲站').names, ['A', 'A1']],
      ['B', 'station', { en: 'Beta, Main Street' }, ['B']],
      ['C', 'station', { en: 'Gamma' }, ['C']],
      ['D', 'stop', { en: 'Delta' }, ['D']],
      ['E', 'stop', { en: 'Epsilon' }, ['E']],
    ],
  );
  assert.deepEqual(
    network.lines.map(({ names, mode, sign, color, operators }) => [names.en, mode, sign, color, operators]),
    [
      ['Red Line', 'metro', 'R', '#ff0000', ['city-rail']],
      ['7', 'bus', '7', undefined, ['city-rail']],
    ],
  );
  assert.deepEqual(draft.exits, [{ place: 'B', ref: 'North', position: at(1, 0.1), stepFree: true }]);
});

test('a train that reverses at two platforms of a station calls there once', () => {
  const { patterns, timetables } = read();
  assert.deepEqual(
    patterns.map(({ id, calls, towards }) => [id, calls.join(''), towards]),
    [
      ['red.1', 'ABC', 'Gamma'],
      ['red.2', 'CBA', 'Alpha'],
      ['red.3', 'AC', 'Gamma'],
      ['seven.1', 'DE', 'Epsilon'],
    ],
  );
  const [{ trips, profiles }] = timetables;
  const back = trips.find(([, pattern]) => pattern === 'red.2')!;
  assert.deepEqual(profiles[back[3]], [0, 0, 300, 480, 720, 720]);
});

test('a call without a time shares out the way, and times go on over midnight', () => {
  const [{ trips, profiles }] = read().timetables;
  const [first, late] = trips;
  assert.deepEqual([first[4], first[5], profiles[first[3]]], [8 * 3600, ['101'], [0, 0, 300, 300, 600, 630]]);
  assert.deepEqual([late[4], profiles[late[3]]], [86_280, [0, 0, 300, 330, 600, 630]]);
  const book = new Book(read().timetables[0], (id) => read().patterns.find((pattern) => pattern.id === id));
  assert.deepEqual(
    callsAt(book, new Set(['C']), '2027-01-05', 0, 3600).map(({ key, day, arrives }) => [key, day, arrives]),
    [['103', '2027-01-04', 480]],
  );
});

test('calendars begin on Monday, keep their exceptions, and a service of single dates has no week', () => {
  const [{ calendars, from, to, trips, version }] = read().timetables;
  assert.deepEqual(calendars, [
    {
      days: [true, true, true, true, true, false, false],
      from: '2027-01-01',
      to: '2027-03-31',
      added: ['2027-01-02'],
      removed: ['2027-01-18'],
    },
    { days: Array.from({ length: 7 }, () => false), from: '2027-01-10', to: '2027-01-10', added: ['2027-01-10'] },
  ]);
  assert.deepEqual([from, to, version], ['2027-01-01', '2027-03-31', 'winter']);
  assert.equal(trips.length, 3);
});

test('a shape leads along its own order, and a pattern without one has no track', () => {
  const { paths } = read();
  assert.deepEqual(Object.keys(paths!.patterns), ['red.1', 'red.3']);
  assert.deepEqual(
    paths!.patterns['red.1'].map((part) => paths!.sections[part!].path),
    [
      [at(0), at(1)],
      [at(1), at(2)],
    ],
  );
});

test('a transfer is listed once, never inside a station and never where the feed forbids it', () => {
  const { links } = read();
  assert.deepEqual(
    links.map(({ metres, ...link }) => [link, metres > 100 && metres < 120]),
    [[{ from: 'C', to: 'D', kind: 'transfer', seconds: 120, estimated: true }, true]],
  );
});

test('a price of zero in a feed gives no fare', () => {
  assert.deepEqual(read().fares, [
    {
      id: 'regular',
      source: 'feed',
      currency: 'USD',
      products: ['ticket'],
      zones: { A: 'zA', B: 'zB' },
      pairs: { 'zA:zB': 0 },
      rates: [[250]],
    },
  ]);
});

test('an unknown kind of route and an agency without a brand stop the import', () => {
  const files = feed();
  files['routes.txt'] = files['routes.txt'].replace(',1,FF0000', ',1500,FF0000');
  assert.throws(() => read(files), /No mode for the route type 1500/);
  const other = feed();
  other['routes.txt'] = other['routes.txt'].replace('red,1,', 'red,2,');
  assert.throws(() => read(other), /No operator is called 2/);
});

test('extended route types lead to the mode they stand for', () => {
  const modeOf = (type: string) => {
    const files = feed();
    files['routes.txt'] = files['routes.txt'].replace(',1,FF0000', `,${type},FF0000`);
    return read(files).lines[0].mode;
  };
  assert.deepEqual(['0', '2', '4', '12', '101', '109', '401', '405', '700', '900', '1000', '1400'].map(modeOf), [
    'tram',
    'rail',
    'ferry',
    'monorail',
    'high-speed',
    'suburban',
    'metro',
    'monorail',
    'bus',
    'tram',
    'ferry',
    'funicular',
  ]);
});

test('a line that posts nothing but intervals can be ridden while they last', () => {
  const { places, lines, patterns, links, timetables } = read();
  const net = netOf({ places, lines, patterns });
  const book = new Book(timetables[0], net.pattern);
  assert.deepEqual(book.table.headways, { 'seven.1': [[0, 21_600, 79_200, 600]] });
  const ride = (time: number) => plan(net, links, [book], { from: 'D', to: 'E', date: '2027-01-04', time });
  const [journey] = ride(12 * 3600);
  assert.ok(journey, 'no journey');
  assert.deepEqual(
    journey.legs.map((leg) => 'basis' in leg && [leg.line, leg.basis, leg.board]),
    [['seven', 'interval', 12 * 3600 + 300]],
  );
  assert.deepEqual(ride(23 * 3600), []);
});
