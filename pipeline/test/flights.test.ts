import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { observations, saveSchedule, timetable, withWeekdays } from '../src/refresh/flights.ts';
import { snapshotName, snapshotOf } from '../src/subjects/flights.ts';
import { load, sample, airline, pngOf } from './sample.ts';
import { called } from './transport-sample.ts';

const airport = sample()['airports/hk.json']['hong-kong-airport'];
const subjects = load({
  ...sample(),
  'airports/tw.json': { 'taoyuan-airport': { ...airport, iata: 'TPE', icao: 'RCTP' } },
  'airports/jp.json': { 'kansai-airport': { ...airport, iata: 'KIX', icao: 'RJBB' } },
}).subjects;
const outbound = {
  time: '08:30',
  flight: [
    { no: 'CX 564', airline: 'CPA' },
    { no: 'JL 7054', airline: 'JAL' },
  ],
  status: 'Dep 08:38',
  destination: ['TPE', 'KIX'],
};
const date = '2026-12-15';
const board = { date, arrival: false, cargo: false, list: [outbound] };

test('a shared flight counts once at the adjacent airport, even if it has a later stop', () => {
  const feed = observations(subjects, [
    board,
    {
      ...board,
      date: '2026-12-17',
      list: [
        outbound,
        { ...outbound, status: 'Cancelled', time: '10:15' },
        { ...outbound, time: '11:00', flight: [{ no: 'JL 7054', airline: 'CPA' }] },
      ],
    },
  ]);
  assert.deepEqual(feed.flights, [
    {
      id: 'cathay-pacific',
      region: 'hk',
      from: 'HKG',
      to: 'TPE',
      number: 'CX564',
      shares: ['JL7054'],
      itinerary: ['HKG', 'TPE', 'KIX'],
      departure: '08:30',
      start: date,
      end: '2026-12-17',
      days: '24',
    },
  ]);
  assert.throws(() => observations(subjects, [board, { ...board, date: '2026-12-22' }]), /one week/);
  const inbound = observations(subjects, [
    { ...board, arrival: true, list: [{ ...outbound, status: 'At gate 11:42', origin: ['KIX', 'TPE'] }] },
  ]);
  assert.equal(inbound.flights[0].from, 'TPE');
  assert.equal(inbound.flights[0].to, 'HKG');
  assert.equal(inbound.flights[0].arrival, '08:30');
});

test('an explicit timetable splits at a stop and preserves operating days, times and codeshares', () => {
  const csv =
    '\uFEFFAirline,FlightNumber,CodeShareInfo,DepartureAirport,DepartureDateTime,TransitAirport_1,TransitAirportArrival_1,TransitAirportDeparture_1,ArrivalAirport,ArrivalDateTime,ScheduleStartDate,ScheduleEndDate,WeekDay\r\nCX,CX564,JL7054;JL7054,HKG,0830,TPE,1010,1115,KIX,1445,2026/12/14,2026/12/20,0204007';
  const { flights } = timetable(subjects, 'tw', csv);
  assert.deepEqual(
    flights.map((r) => [r.from, r.to, r.departure, r.arrival, r.days, r.shares]),
    [
      ['HKG', 'TPE', '08:30', '10:10', '247', ['JL7054']],
      ['TPE', 'KIX', '11:15', '14:45', '247', ['JL7054']],
    ],
  );
  assert.throws(
    () => timetable({ ...subjects, airlines: [...subjects.airlines, subjects.airlines[0]] }, 'tw', csv),
    /no matching/,
  );
});

test('the dated Taoyuan table supplies both airports without guessing from a flight number', () => {
  const csv =
    '飛行日期,航空公司,航班號,出發地,表訂起飛時間,目的地,表定抵達時間\n"2026-12-15","CX","CX564","TPE","2026-12-15T11:15:00","KIX","2026-12-15T14:45:00"';
  const [row] = timetable(subjects, 'tpe', csv).flights;
  assert.deepEqual(
    [row.from, row.to, row.start, row.end, row.departure, row.arrival],
    ['TPE', 'KIX', date, date, '11:15', '14:45'],
  );
  assert.throws(() => timetable(subjects, 'tpe', csv.replace('KIX', 'XXX')), /no matching/);
});

test('a failed refresh leaves the last valid file intact', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-flights-'));
  try {
    const feed = observations(subjects, [board]);
    await saveSchedule(subjects, feed, dir);
    const prev = readFileSync(join(dir, 'hk.json'), 'utf8');
    for (const change of [
      { from: 'KIX' },
      { to: 'XXX' },
      { region: 'gb' },
      { shares: ['CX564'] },
      { start: '2026-02-30' },
      { departure: '24:01' },
      { days: '8' },
      { itinerary: ['KIX', 'TPE', 'HKG'] },
    ]) {
      await assert.rejects(
        () => saveSchedule(subjects, { ...feed, flights: [{ ...feed.flights[0], ...change }] }, dir),
        /flights\/hk/,
      );
    }
    await assert.rejects(() => saveSchedule(subjects, { ...feed, flights: [] }, dir), /no flights/);
    await assert.rejects(
      () => saveSchedule(subjects, observations(subjects, [{ ...board, date: '2025-01-01' }]), dir),
      /older/,
    );
    assert.deepEqual(readdirSync(dir), ['hk.json']);
    assert.equal(readFileSync(join(dir, 'hk.json'), 'utf8'), prev);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('airline metadata stays tied to the right issuer, designator and airport', () => {
  const files = sample();
  const row = airline({
    icao: ['CPA'],
    prefixes: ['001'],
    callsigns: { CPA: 'CATHAY' },
    hubs: ['hk-hong-kong-airport'],
    alliance: 'oneworld',
  });
  const loadWith = (rest = {}) =>
    load({ ...files, 'airlines/hk.json': { 'cathay-pacific': { ...row, ...rest } }, 'icons/keeta.png': pngOf(512) });
  assert.deepEqual(loadWith().subjects.airlines[0].prefixes, ['001']);
  for (const bad of [
    { prefixes: ['1'] },
    { prefixes: [123] },
    { callsigns: { ABC: 'CATHAY' } },
    { hubs: ['hk-none'] },
    { hubs: ['HKG'] },
    { alliance: 'unknown' },
  ])
    assert.throws(() => loadWith(bad));
  assert.throws(
    () =>
      load({ ...files, 'airlines/hk.json': { 'cathay-pacific': row, 'hk-express': airline({ prefixes: ['001'] }) } }),
    /already belongs/,
  );
});

test('only one weekly row matching number, date, destination and both times can extend a dated flight', () => {
  const dated = timetable(
    subjects,
    'tpe',
    '飛行日期,航空公司,航班號,出發地,表訂起飛時間,目的地,表定抵達時間\n2026-12-15,CX,CX564,TPE,2026-12-15T11:15:00,KIX,2026-12-15T14:45:00',
  );
  const columns = '航空公司代碼,班次,預定時間,航班目的地,預定時間,起飛或抵達的星期,有效起始日期,有效終止日期\n';
  const cx = 'CX,564,11:15:00,KIX,14:45:00,0204007,2026-12-14,2026-12-20';
  const extended = withWeekdays(dated, columns + cx);
  assert.equal(extended.flights[0].days, '247');
  assert.equal(extended.end, '2026-12-20');
  for (const invalid of [
    cx + '\n' + cx,
    cx.replace('0204007', '0004007'),
    cx.replace('KIX', 'TPE'),
    cx.replace('11:15', '11:25'),
    cx.replace('14:45', '14:50'),
  ])
    assert.deepEqual(withWeekdays(dated, columns + invalid), dated);
});

test('missing flight data cannot create spurious legs or codeshares', () => {
  const { flights } = observations(subjects, [
    {
      ...board,
      list: [
        { ...outbound, flight: [] },
        { ...outbound, destination: undefined },
        { ...outbound, time: '25:00' },
        { ...outbound, flight: [{ no: 'CX BAD', airline: 'CPA' }] },
        { ...outbound, destination: ['TPE', 'XXX'], flight: [outbound.flight[0], { no: '12345', airline: 'ABC' }] },
      ],
    },
  ]);
  assert.equal(flights.length, 1);
  assert.equal(flights[0].itinerary, undefined);
  assert.equal(flights[0].shares, undefined);
  const csv =
    'Airline,FlightNumber,CodeShareInfo,DepartureAirport,DepartureDateTime,ArrivalAirport,ArrivalDateTime,ScheduleStartDate,ScheduleEndDate,WeekDay\nCX,CX564,,HKG,830,TPE,1010,2026/12/14,2026/12/20,1234567';
  const schedule = timetable(subjects, 'tw', csv);
  assert.equal(schedule.flights[0].departure, '08:30');
  assert.throws(() => timetable(subjects, 'tw', csv.replace('1234567', '0000000')), /no matching/);
  for (const invalid of ['', '<html>Broken</html>', 'old,columns\na,b'])
    assert.throws(() => withWeekdays(schedule, invalid), /incomplete/);
});

test('only a confirmed change in schedule coverage can replace a larger period', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'flights-'));
  try {
    const csv =
      'Airline,FlightNumber,CodeShareInfo,DepartureAirport,DepartureDateTime,ArrivalAirport,ArrivalDateTime,ScheduleStartDate,ScheduleEndDate,WeekDay\nCX,CX564,,HKG,0830,TPE,1010,2026/12/14,2026/12/20,1234567';
    const before = timetable(subjects, 'tw', csv);
    const change = timetable(subjects, 'tw', csv.replace('12/20', '12/19'));
    await saveSchedule(subjects, before, dir, false, '2026-12-14');
    await assert.rejects(() => saveSchedule(subjects, change, dir), /--accept/);
    await saveSchedule(subjects, change, dir, true, '2026-12-15');
    await assert.rejects(() => saveSchedule(subjects, { ...change, flights: [] }, dir, true), /no flights/);
    const current = snapshotOf(change, '2026-12-15');
    const prior = snapshotOf(before, '2026-12-14');
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'tw.json'), 'utf8')), current);
    const archived = join(dir, 'history', snapshotName(prior));
    assert.deepEqual(JSON.parse(readFileSync(archived, 'utf8')), prior);
    await saveSchedule(subjects, change, dir, false, '2026-12-16');
    assert.equal(readdirSync(join(dir, 'history')).length, 1);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'tw.json'), 'utf8')), current);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('terminal numbers stay at the reporting airport and do not imply a date change', () => {
  const result = observations(subjects, [
    { ...board, list: [{ ...outbound, terminal: 'T2' }] },
    { ...board, arrival: true, list: [{ ...outbound, origin: ['TPE'], status: 'At gate 12:00', terminal: 'T1' }] },
  ]);
  const out = result.flights.find((r) => r.from === 'HKG')!,
    incoming = result.flights.find((r) => r.to === 'HKG')!;
  assert.deepEqual(
    [out.departureTerminal, out.arrivalTerminal, incoming.departureTerminal, incoming.arrivalTerminal],
    ['T2', undefined, undefined, 'T1'],
  );
  assert.equal(incoming.arrivalDayOffset, undefined);
  const feed = snapshotOf(result, date);
  assert.equal(feed.dateBasis, 'airport');
  assert.ok('airport' in feed && feed.airport === 'HKG');
});

test('dated departure and arrival timestamps take precedence across midnight and the date line', () => {
  const columns = '飛行日期,航空公司,航班號,出發地,表訂起飛時間,目的地,表定抵達時間';
  const weekly =
    '航空公司代碼,班次,預定時間,增減日,航班目的地,預定時間,航廈別,起飛或抵達的星期,有效起始日期,有效終止日期\n';
  for (const [offset, end] of [
    [-1, '2026-12-14'],
    [0, date],
    [1, '2026-12-16'],
    [2, '2026-12-17'],
  ] as const) {
    const dated = timetable(
      subjects,
      'tpe',
      columns + '\n2026-12-15,CX,CX564,TPE,2026-12-15T11:15:00,KIX,' + end + 'T14:45:00',
    );
    assert.equal(dated.flights[0].arrivalDayOffset, offset);
    const line =
      'CX,564,11:15:00,' + (offset > 0 ? '+' + offset : offset) + ',KIX,14:45:00,2,0204007,2026-12-14,2026-12-20';
    const extended = withWeekdays(dated, weekly + line);
    assert.equal(extended.flights[0].departureTerminal, '2');
    assert.equal(extended.flights[0].arrivalTerminal, undefined);
    assert.equal(extended.flights[0].arrivalDayOffset, offset);
    assert.deepEqual(withWeekdays(dated, weekly + line.replace(/00,[^,]+,KIX/, '00,+9,KIX')), dated);
  }
});

test('a type is attached only when the published primary equipment code resolves uniquely', () => {
  const csv =
    'Airline,FlightNumber,CodeShareInfo,DepartureAirport,DepartureDateTime,ArrivalAirport,ArrivalDateTime,ScheduleStartDate,ScheduleEndDate,WeekDay,AircraftType,AircraftTypeSecondary_1\nCX,CX564,,HKG,0830,TPE,1010,2026/12/14,2026/12/20,1234567,321,333';
  const types = sample()['aircraft-types.json'].aircraftTypes;
  assert.equal(timetable(subjects, 'tw', csv, types).flights[0].aircraftType, 'sample-plane');
  assert.equal(timetable(subjects, 'tw', csv, [...types, ...types]).flights[0].aircraftType, undefined);
  assert.equal(
    timetable(subjects, 'tw', csv.replace(',321,333', ',AAA,321'), types).flights[0].aircraftType,
    undefined,
  );
});

test('unknown aircraft, impossible offsets, malformed terminals or dates and edited history fail the build', () => {
  const row = {
    id: 'cathay-pacific',
    region: 'hk',
    number: 'CX564',
    from: 'HKG',
    to: 'TPE',
    departure: '08:30',
    arrival: '10:10',
    start: date,
    end: date,
  };
  const feed = snapshotOf({ source: 'tpe', start: date, end: date, flights: [row] }, date);
  const f = 'generated/flights/tpe.json';
  const base = {
    ...sample(),
    'airports/tw.json': { 'taoyuan-airport': { ...airport, iata: 'TPE', icao: 'RCTP' } },
    [f]: feed,
  };
  assert.equal(load(base).flights.length, 1);
  for (const entry of [
    { departureTerminal: 'Bad terminal' },
    { arrivalTerminal: '1234567' },
    { arrivalDayOffset: 0, departure: undefined },
    { arrivalDayOffset: 3 },
    { arrivalDayOffset: -2 },
    { arrivalDayOffset: 0.5 },
    { arrivalDayOffset: 0, arrival: undefined },
    { aircraftType: 'unknown' },
  ])
    assert.throws(() => load({ ...base, [f]: { ...feed, flights: [{ ...row, ...entry }] } }), /flights/);
  for (const entry of [
    { dateBasis: 'month' },
    { checked: '2026-02-31' },
    { sources: [] },
    { sources: ['https://example.com/'] },
    { coverage: undefined },
  ]) {
    assert.throws(
      () => load({ ...base, [f]: { ...feed, ...entry } }),
      /invalid date basis|missing snapshot metadata|missing flight source/,
    );
  }
  const taipei = { ...airport, iata: undefined, icao: undefined, status: 'closed', ...called('Former Airport') };
  const holders = (start: string) => ({
    ...base,
    'airports/tw.json': { ...base['airports/tw.json'], 'former-airport': taipei },
    'code-history.json': {
      airlines: [],
      airports: [
        { id: 'tw-former-airport', end: start },
        { id: 'tw-taoyuan-airport', start },
      ].map((period) => ({
        kind: 'iata',
        code: 'TPE',
        region: 'tw',
        checked: date,
        sources: ['https://example.com/'],
        ...period,
      })),
    },
  });
  assert.equal(load(holders('2026-01-01')).flights.length, 1);
  assert.throws(() => load(holders('2026-12-16')), /airport code outside its assignment/);
  const hk = snapshotOf({ source: 'hk', start: date, end: date, flights: [row] }, date);
  assert.throws(() => load({ ...base, 'generated/flights/hk.json': hk }), /Hong Kong side/);
  const file = 'generated/flights/history/' + snapshotName(feed);
  assert.equal(load({ ...sample(), [file]: feed }).archive.length, 1);
  assert.throws(() => load({ ...sample(), [file]: { ...feed, checked: '2026-12-17' } }), /snapshot name/);
});
