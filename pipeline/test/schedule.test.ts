import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { minutesOf, scheduleOf, monday, type Planned } from '../src/subjects/schedule.ts';
import { published } from '../src/paths.ts';
import { join } from 'node:path';
import { kilometers } from '../src/distance.ts';
import { load, sample } from './sample.ts';

const flight: Planned = {
  id: 'eva-air',
  region: 'tw',
  from: 'NRT',
  to: 'KHH',
  source: 'tpe',
  sample: false,
  start: '2026-12-15',
  end: '2026-12-15',
  number: 'BR107',
  departure: '12:25',
  arrival: '15:45',
  arrivalDayOffset: 0,
};
const airports = [
  { iata: 'NRT', timezone: 'Asia/Tokyo' },
  { iata: 'KHH', timezone: 'Asia/Taipei' },
];

test('a dated itinerary joins only on matching days, including a shared number and zero offset', () => {
  const weekly: Planned = {
    ...flight,
    source: 'tw',
    number: 'BR0107',
    shares: ['NH5831'],
    aircraftType: 'airbus-a330-300',
    arrivalDayOffset: undefined,
    start: '2026-12-14',
    end: '2026-12-20',
    days: '123',
  };
  const rows = scheduleOf([flight, weekly], airports);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].minutes, undefined);
  assert.equal(rows[1].minutes, 260);
  assert.equal(rows[1].arrivalDayOffset, 0);
  assert.deepEqual(rows[1].shares, ['NH5831']);
  assert.deepEqual(rows[1].evidence, ['tpe', 'tw']);
  assert.equal(rows[2].arrivalDayOffset, undefined);
  assert.equal(monday('2027-01-03'), '2026-12-28');
  assert.equal(monday('2027-01-04'), '2027-01-04');
});

test('conflicting or duplicate rows stay separate without borrowing an aircraft or a terminal', () => {
  for (const mismatch of [
    { source: 'tpe' as const },
    { arrival: '15:47' },
    { arrivalDayOffset: 1 },
    { departureTerminal: 'T2' },
    { arrival: undefined },
  ]) {
    const rows = scheduleOf(
      [
        { ...flight, departureTerminal: 'T1' },
        { ...flight, source: 'tw', aircraftType: 'a330', ...mismatch },
      ],
      airports,
    );
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => r.ambiguous && r.evidence.length === 1));
    assert.equal(rows[0].aircraftType, undefined);
  }
  assert.throws(() => scheduleOf([{ ...flight, end: '2050-01-01' }], airports));
});

test('clock changes, fractional offsets and the date line are independent of the machine time zone', () => {
  for (const [date, time] of [
    ['2026-03-08', '02:30'],
    ['2026-11-01', '01:30'],
  ])
    assert.equal(
      minutesOf({ ...flight, start: date, end: date, departure: time }, 'America/New_York', 'Etc/UTC'),
      undefined,
    );
  assert.equal(minutesOf(flight, 'Asia/Kathmandu', 'Asia/Kolkata'), 215);
  assert.equal(
    minutesOf(
      { ...flight, departure: '00:30', arrival: '17:30', arrivalDayOffset: -1 },
      'Asia/Tokyo',
      'America/Los_Angeles',
    ),
    600,
  );
  assert.equal(
    minutesOf(
      { ...flight, departure: '23:00', arrival: '05:00', arrivalDayOffset: 2 },
      'America/Los_Angeles',
      'Asia/Tokyo',
    ),
    780,
  );
  assert.equal(minutesOf({ ...flight, arrivalDayOffset: undefined }, 'Asia/Tokyo', 'Asia/Taipei'), undefined);
  assert.equal(Math.round(kilometers([140.3887, 35.7686], [120.35, 22.58])), 2428);
});

test('published days exclude observations and statistics and only count resolved departures', () => {
  const data = JSON.parse(readFileSync(join(published, 'catalog/flight-days.json'), 'utf8'));
  assert.ok(data.notice.length > 0);
  assert.ok(data.feeds.every((r: { dateBasis: string }) => r.dateBasis === 'departure'));
  assert.ok(data.total);
  let seen = 0;
  for (const { month, file, total } of data.months) {
    const part = JSON.parse(readFileSync(join(published, file), 'utf8'));
    assert.equal(part.notice, data.notice);
    assert.equal(part.departures.length, total);
    assert.ok(part.departures.every((r: Planned) => r.start.startsWith(month) && r.start === r.end));
    seen += total;
  }
  assert.equal(seen, data.total);
  assert.equal(
    data.weeks.reduce((total: number, r: { count: number; unresolved: number }) => total + r.count + r.unresolved, 0),
    data.total,
  );
});

test('airport groups reject unverified, unknown, single or repeated members', () => {
  const one = 'hk-hong-kong-airport';
  for (const airports of [['hk-none', one], ['HKG', one], [one], [one, one]]) {
    const files = sample();
    files['travel/metros.json'] = [{ code: 'XYZ', airports, sources: ['https://example.com'], checked: '2026-01-01' }];
    assert.throws(() => load(files), /distinct known airports/);
  }
});

test('a shared number keeps both sources of a conflict only on dates the number is sold', () => {
  const shared: Planned = { ...flight, shares: ['AC6544'], source: 'tw', arrival: '15:55' };
  const rows = scheduleOf([shared, flight, { ...flight, start: '2026-12-16', end: '2026-12-16' }], airports, 'AC6544');
  assert.deepEqual(
    rows.map((r) => [r.source, r.ambiguous]),
    [
      ['tw', true],
      ['tpe', true],
    ],
  );
});
