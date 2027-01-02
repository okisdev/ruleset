import assert from 'node:assert/strict';
import test from 'node:test';
import { candidate, checkCoverage, type Edition, editionOf } from '../src/refresh/cn-rail.ts';

const tables = {
  agency: 'agency_id,agency_timezone\nCR,Asia/Shanghai',
  feed_info: 'feed_version,feed_start_date,feed_end_date\n20270101,20261225,20270115',
  stops: 'stop_id,stop_name,stop_lon,stop_lat\nAAA,A,116,39\nBBB,B,117,39',
  calendar_dates: 'service_id,date,exception_type\nS1,20270104,1\nS1,20270102,1',
  translations: 'table_name,language,record_id,translation\nstops,zh-Latn-pinyin,AAA,A',
  trips: 'trip_id,trip_short_name,route_id,service_id\nT1,G3,G3/G4,S1\nT2,C1,C1,S1',
  stop_times:
    'trip_id,stop_id,stop_sequence,arrival_time,departure_time\nT1,AAA,1,23:55:00,23:55:00\nT1,BBB,2,25:12:00,25:12:00\nT2,AAA,1,06:00:00,06:00:00\nT2,BBB,2,08:00:00,07:59:00',
};
const tag = 'gtfs-20270101-000000';
const parse = (overrides: Partial<typeof tables> = {}, name = tag) =>
  editionOf(name, { ...tables, ...overrides }, Buffer.from('station_name,lon,lat\nA,116,39'), '0'.repeat(64));

test('an edition keeps both numbers of a train, its days and the time past midnight', () => {
  const edition = parse();
  assert.deepEqual([edition.version, edition.start, edition.end], ['2027-01-01', '2026-12-25', '2027-01-15']);
  assert.deepEqual(edition.days.S1, ['2027-01-02', '2027-01-04']);
  assert.deepEqual(edition.trips, [
    {
      id: 'T1',
      service: 'S1',
      numbers: ['G3', 'G4'],
      stops: [
        ['AAA', 1435, 1435],
        ['BBB', 1512, 1512],
      ],
    },
  ]);
});

test('a train that leaves before it arrives is left out, and a position that no source has is none', () => {
  const edition = parse();
  assert.deepEqual(edition.rejected, ['T2']);
  assert.deepEqual(
    edition.stops.map(({ position }) => position),
    [[116, 39], undefined],
  );
});

const callsOf = (...calls: string[]) => {
  const { trips, rejected } = parse({
    stops: 'stop_id,stop_name,stop_lon,stop_lat\nAAA,A,116,39\nBBB,B,117,39\nCCC,C,118,39',
    trips: 'trip_id,trip_short_name,route_id,service_id\nT1,K1,K1,S1\nT9,K9,K9,S1',
    stop_times: [
      'trip_id,stop_id,stop_sequence,arrival_time,departure_time',
      ...calls.map((times, i) => `T1,${['AAA', 'BBB', 'CCC'][i]},${i + 1},${times}`),
      'T9,AAA,1,06:00:00,06:00:00',
      'T9,BBB,2,08:00:00,08:00:00',
    ].join('\n'),
  });
  return rejected.length ? rejected : trips[0].stops.map(([, ...times]) => times);
};

test('a train that stands at a station over midnight arrives there on the day before it leaves', () => {
  assert.deepEqual(callsOf('22:24:00,22:24:00', '47:56:00,24:01:00', '29:14:00,29:18:00'), [
    [1344, 1344],
    [1436, 1441],
    [1754, 1758],
  ]);
  assert.deepEqual(callsOf('46:34:00,46:34:00', '71:57:00,48:26:00', '51:15:00,51:45:00').at(1), [2877, 2906]);
});

test('every other call that goes back in time still leaves its train out', () => {
  for (const calls of [
    ['47:56:00,24:01:00', '29:14:00,29:18:00'],
    ['22:24:00,22:24:00', '30:36:00,30:21:00'],
    ['22:24:00,22:24:00', '47:56:00,24:01:00', '30:36:00,30:21:00'],
    ['23:57:00,23:57:00', '47:56:00,24:01:00', '29:14:00,29:18:00'],
    ['10:00:00,10:00:00', '45:59:00,24:00:00', '29:14:00,29:18:00'],
    ['10:00:00,10:00:00', '40:05:00,40:00:00', '45:00:00,45:00:00'],
    ['22:24:00,22:24:00', '47:56:00,24:01:00', '23:59:00,24:30:00'],
  ])
    assert.deepEqual(callsOf(...calls), ['T1'], calls.join(' '));
});

test('a feed with a wrong table gives no edition', () => {
  for (const change of [
    { agency: 'agency_id,agency_timezone\nCR,UTC' },
    { feed_info: tables.feed_info.replace('20270101', '20261231') },
    { calendar_dates: tables.calendar_dates.replace('20270104', '20270230') },
    { calendar_dates: tables.calendar_dates.replace('20270104', '20270102') },
    { calendar_dates: tables.calendar_dates.replace('04,1', '04,2') },
    { stops: tables.stops.replace('BBB', 'AAA') },
    { stops: tables.stops.replace('BBB', 'bbb') },
    { trips: tables.trips.replace('G3/G4', 'G2') },
    { trips: tables.trips.replace('T2,C1,C1,S1', 'T2,C1,C1,S9') },
    { stop_times: tables.stop_times.replace('T1,BBB,2', 'T1,CCC,2') },
    { stop_times: tables.stop_times.replace('T1,BBB,2', 'T1,BBB,3') },
    { stop_times: tables.stop_times.replace('23:55', '23:75') },
  ])
    assert.throws(() => parse(change), JSON.stringify(change));
  assert.throws(() => parse({}, 'gtfs-20270102-000000'), /Inconsistent/);
});

const stored = { version: '2027-01-01', digest: 'a'.repeat(64) };
const today = '2027-01-02';
const file = { name: 'output_gtfs.zip', size: 1_498_446, digest: `sha256:${stored.digest}` };
const release = (name: string, change: Partial<typeof file> = {}) => ({
  tag_name: name,
  assets: [{ ...file, ...change }],
});

test('the release that is stored is no news, and a newer one is with its digest', () => {
  assert.equal(candidate(release('gtfs-20270101-094007'), stored, today), undefined);
  assert.deepEqual(candidate(release('gtfs-20270102-090000'), stored, today), {
    tag: 'gtfs-20270102-090000',
    sha256: stored.digest,
  });
});

test('an older, a future, a changed and an unreadable release are refused', () => {
  for (const name of ['gtfs-20261230-000000', 'gtfs-20270103-000000', 'gtfs-20270230-000000', 'yesterday'])
    assert.throws(() => candidate(release(name), stored, today), name);
  assert.throws(
    () => candidate(release('gtfs-20270101-094007', { digest: `sha256:${'b'.repeat(64)}` }), stored, today),
    /has changed/,
  );
  const next = 'gtfs-20270102-090000';
  assert.throws(() => candidate({ tag_name: next, assets: [] }, stored, today));
  for (const change of [{ size: 12 }, { size: 500_000_000 }, { digest: 'bad' }, { name: 'lines.json' }])
    assert.throws(() => candidate(release(next, change), stored, today), JSON.stringify(change));
});

const list = <T>(length: number, make: (i: number) => T) => Array.from({ length }, (_, i) => make(i));
/** A timetable at the limits: the stops, trips and positions are the least that follow `prior`. */
const edition = (stops: number, trips: number, known = stops, rejected = 0): Edition => ({
  ...parse(),
  stops: list(stops, (i) => ({
    code: `C${i}`,
    name: 'A',
    ...(i < known ? { position: [116, 39] as const } : {}),
  })) as Edition['stops'],
  days: { S1: ['2027-01-01'], S2: ['2027-01-02'] },
  trips: list(trips, (i) => ({ id: `T${i}`, numbers: ['G1'], service: i < 8000 ? 'S1' : 'S2', stops: [] })),
  rejected: list(rejected, (i) => `R${i}`),
});

test('a release may lose a tenth of the stops and a fifth of the trips and no more', () => {
  const prior = edition(1000, 10_000);
  checkCoverage(edition(900, 8000), prior);
  assert.throws(() => checkCoverage(edition(899, 8000), prior), /899 of 1000 stop codes are left/);
  assert.throws(() => checkCoverage(edition(1000, 8799), edition(1000, 11_000)), /8799 of 11000 trips are left/);
});

test('a release needs 8,000 trains on its day, positions for its stops and times that go forward', () => {
  checkCoverage(edition(1000, 8000, 900, 160));
  assert.throws(() => checkCoverage(edition(1000, 7999)), /only 7999 trains leave on 2027-01-01/);
  assert.throws(() => checkCoverage(edition(1000, 8000, 899)), /stops lack positions/);
  assert.throws(() => checkCoverage(edition(1000, 8000, 1000, 161)), /161 trips go back in time/);
});
