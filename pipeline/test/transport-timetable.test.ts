import assert from 'node:assert/strict';
import test from 'node:test';
import { serviceClock, serviceDay, serviceTime } from '../src/service-day.ts';
import { calendarFor, calendarOf } from '../src/transport/adapters/common.ts';
import { runsOn, weekday } from '../src/transport/calendar.ts';
import { type TimetableEntry, type Trip, tripKey } from '../src/transport/model.ts';
import {
  Book,
  callsAt,
  distinct,
  entriesFor,
  hoursAt,
  hoursFrom,
  inForce,
  intervalsOn,
  offsetsFor,
  otherDay,
  tripRuns,
  tripsCalled,
} from '../src/transport/timetable.ts';
import { daily, timetable } from './transport-sample.ts';

const first = '2026-12-31';
const second = '2027-01-01';
const third = '2027-01-02';
const minutes = (...times: number[]) => times.map((time) => time * 60);

/** A train that runs into the third day of its service, and a short one that runs on the second day alone. */
const book = new Book(
  timetable({
    from: first,
    to: third,
    calendars: [daily(first, third), daily(second)],
    profiles: [minutes(0, 0, 1423, 1428, 1485, 1490, 2895, 2895), minutes(0, 0, 50, 50)],
    trips: [
      ['short', 'local', 1, 1, 600, ['G2']],
      ['long', 'through', 0, 0, 900, ['K1', 'K4']],
    ],
    patterns: [
      { id: 'through', lines: [], calls: ['A', 'B', 'C', 'D'] },
      { id: 'local', lines: [], calls: ['B', 'D'] },
    ],
  }),
);
const board = (places: string[], date: string, since?: number, until?: number) =>
  callsAt(book, new Set(places), date, since, until).map(({ key, day, index, arrives, departs }) => [
    key,
    day,
    index,
    arrives === undefined ? undefined : arrives / 60,
    departs === undefined ? undefined : departs / 60,
  ]);

test('days cross the year and the leap day in either direction', () => {
  assert.equal(serviceDay(third, -2), first);
  assert.equal(serviceDay('2024-02-28', 1), '2024-02-29');
  assert.equal(serviceDay('2024-02-29', 1), '2024-03-01');
});

test('the time of a network is the one at its place, and a clock says how many days later it is', () => {
  assert.deepEqual(serviceTime('Asia/Singapore', new Date('2027-01-01T16:02:00Z')), { day: third, minute: 2 });
  assert.equal(serviceClock(1445), '00:05 +1');
  assert.equal(serviceClock(65), '01:05');
  assert.equal(serviceClock(-2), '23:58 -1');
});

test('a week begins on Monday', () => {
  assert.equal(weekday('2027-01-04'), 0);
  assert.equal(weekday('2027-01-03'), 6);
  const mondays = daily('2027-01-01', '2027-01-31', { days: [true, false, false, false, false, false, false] });
  assert.ok(runsOn(mondays, '2027-01-04'));
  assert.ok(!runsOn(mondays, '2027-01-03'));
});

test('an added day runs and a removed day does not, whatever the week says', () => {
  const calendar = daily('2027-01-01', '2027-01-31', {
    days: [true, true, true, true, true, false, false],
    added: ['2027-01-09', '2027-03-01'],
    removed: ['2027-01-11'],
  });
  const runs = ['2027-01-08', '2027-01-09', '2027-01-10', '2027-01-11', '2027-02-01', '2027-03-01'];
  assert.deepEqual(
    runs.filter((day) => runsOn(calendar, day)),
    ['2027-01-08', '2027-01-09', '2027-03-01'],
  );
});

test('a calendar of GTFS has Sunday first and turns to Monday', () => {
  const calendar = calendarOf({
    days: [1, 0, 0, 0, 0, 0, 0],
    start: '2027-01-01',
    end: '2027-12-31',
    exceptions: { '2027-02-08': 1, '2027-02-06': 1, '2027-02-07': 2 },
  });
  assert.deepEqual(calendar, {
    days: [false, false, false, false, false, false, true],
    from: '2027-01-01',
    to: '2027-12-31',
    added: ['2027-02-06', '2027-02-08'],
    removed: ['2027-02-07'],
  });
  assert.ok(runsOn(calendar, '2027-01-03') && !runsOn(calendar, '2027-02-07'));
});

test('the week made from a list of dates gives back exactly those dates', () => {
  const span = Array.from({ length: 40 }, (_, i) => serviceDay('2026-12-20', i));
  const held = span.filter((day, i) => (weekday(day) < 5 && day !== '2026-12-25') || i === 20);
  const calendar = calendarFor(held);
  assert.deepEqual(
    span.filter((day) => runsOn(calendar, day)),
    held,
  );
  assert.deepEqual(calendar.removed, ['2026-12-25']);
  assert.deepEqual(
    calendarFor([second]),
    daily(second, second, { days: [0, 1, 2, 3, 4, 5, 6].map((day) => day === 4) }),
  );
});

test('a call belongs to the date on which it happens and keeps the day on which its train began', () => {
  assert.deepEqual(board(['C'], second), [['long', first, 2, 60, 65]]);
  assert.deepEqual(board(['D'], third), [['long', first, 3, 30, undefined]]);
  assert.deepEqual(board(['A'], first), [['long', first, 0, undefined, 15]]);
});

test('calls of several days and trains stand in the order of the clock', () => {
  assert.deepEqual(board(['A', 'C', 'D'], second), [
    ['long', second, 0, undefined, 15],
    ['short', second, 1, 60, undefined],
    ['long', first, 2, 60, 65],
  ]);
});

test('a stop across midnight is on the board of both dates, once on each', () => {
  assert.deepEqual(board(['B'], first), [['long', first, 1, 1438, 1443]]);
  assert.deepEqual(board(['B'], second), [
    ['long', first, 1, -2, 3],
    ['short', second, 0, undefined, 10],
    ['long', second, 1, 1438, 1443],
  ]);
});

test('an arrival at midnight belongs to the new date, even when nothing else runs on it', () => {
  const late = new Book(
    timetable({
      from: first,
      to: first,
      calendars: [daily(first)],
      profiles: [minutes(0, 0, 10, 10)],
      trips: [['late', 'p', 0, 0, 1430 * 60]],
      patterns: [{ id: 'p', lines: [], calls: ['A', 'B'] }],
    }),
  );
  assert.equal(late.nights, 1);
  assert.deepEqual(callsAt(late, new Set(['B']), first), []);
  assert.deepEqual(
    callsAt(late, new Set(['B']), second).map(({ day, arrives }) => [day, arrives]),
    [[first, 0]],
  );
});

test('a board can begin and end at any second, also of the next date', () => {
  assert.deepEqual(board(['A'], second, 900, 901), [['long', second, 0, undefined, 15]]);
  assert.deepEqual(board(['A'], second, 901), []);
  assert.deepEqual(board(['A'], second, 0, 900), []);
  assert.deepEqual(board(['A'], second, 1000, 86_400 + 901), [['long', third, 0, undefined, 1455]]);
});

test('a day without service and a day outside the timetable borrow no train', () => {
  const sparse = new Book({ ...book.table, calendars: [daily(first, third, { removed: [second] }), daily(second)] });
  const at = (places: string[], date: string) =>
    callsAt(sparse, new Set(places), date).map(({ key, day }) => [key, day]);
  assert.deepEqual(at(['A'], second), []);
  assert.deepEqual(at(['C'], second), [['long', first]]);
  assert.deepEqual(at(['C'], third), []);
  assert.deepEqual(at(['A', 'B', 'C', 'D'], '2027-01-09'), []);
  const short = new Book({ ...book.table, calendars: [daily('2026-01-01', '2027-12-31'), daily(second)] });
  assert.deepEqual(callsAt(short, new Set(['A']), '2027-01-03'), []);
  assert.ok(!tripRuns(short, short.table.trips[1], '2027-01-03'));
});

test('a loop calls twice and its two calls stay apart', () => {
  const loop = new Book(
    timetable({
      calendars: [daily(second)],
      profiles: [minutes(0, 0, 5, 5, 10, 10)],
      trips: [['', 'loop', 0, 0, 0]],
      patterns: [{ id: 'loop', lines: [], calls: ['A', 'B', 'A'] }],
    }),
  );
  const calls = callsAt(loop, new Set(['A']), second);
  assert.deepEqual(
    calls.map(({ index, arrives, departs }) => [index, arrives, departs]),
    [
      [0, undefined, 0],
      [2, 600, undefined],
    ],
  );
  assert.equal(distinct([...calls, ...callsAt(loop, new Set(['A']), second)]).length, 2);
});

test('the days to read reach back by the nights of the longest trip', () => {
  assert.equal(book.nights, 2);
  assert.deepEqual(book.times(book.table.trips[0]), [600, 600, 3600, 3600]);
  assert.deepEqual(offsetsFor(2, 86_400), [-2, -1, 0]);
  assert.deepEqual(offsetsFor(0, 86_401), [0, 1]);
});

test('a timetable is in force from its first day to its last one', () => {
  assert.deepEqual(
    ['2026-12-30', first, third, '2027-01-03'].map((day) => inForce(book, day)),
    [false, true, true, false],
  );
});

const entry = (id: string, from: string, to: string, rest: Partial<TimetableEntry> = {}): TimetableEntry => ({
  id,
  source: 'city',
  version: id,
  from,
  to,
  shards: 1,
  trips: 1,
  places: 1,
  ...rest,
});

test('editions meet at the change of the timetable, and a night train is in the edition of its first day', () => {
  const editions = [
    entry('old', '2026-12-05', '2026-12-27', { nights: 2 }),
    entry('new', '2026-12-28', '2027-03-23', { nights: 1 }),
  ];
  const open = (date: string, until?: number) => entriesFor(editions, date, undefined, until).map(({ id }) => id);
  assert.deepEqual(open('2026-12-27'), ['old']);
  assert.deepEqual(open('2026-12-27', 90_000), ['old', 'new']);
  assert.deepEqual(open('2026-12-28'), ['old', 'new']);
  assert.deepEqual(open('2026-12-29'), ['old', 'new']);
  assert.deepEqual(open('2026-12-30'), ['new']);
  assert.deepEqual(open('2020-01-01'), []);
});

test('a timetable of a part of a network is read for the places it has', () => {
  const entries = [entry('all', first, third), entry('part', first, third, { only: ['A'] })];
  const open = (places?: string[]) => entriesFor(entries, second, places).map(({ id }) => id);
  assert.deepEqual(open(['A']), ['all', 'part']);
  assert.deepEqual(open(['B']), ['all']);
  assert.deepEqual(open(), ['all', 'part']);
});

test('a key stands for a trip by its identifier, its numbers or its start, the trip of the day first', () => {
  assert.equal(tripKey(['long', 'p', 0, 0, 60, ['K1']]), 'long');
  assert.equal(tripKey(['', 'p', 0, 0, 60, ['K1', 'K4']]), 'K1/K4');
  assert.equal(tripKey(['', 'p', 0, 0, 60]), 'p@60');
  const trips: Trip[] = [
    ['', 'local', 0, 1, 0, ['7']],
    ['', 'local', 1, 1, 0, ['7']],
  ];
  const same = new Book({ ...book.table, calendars: [daily(first), daily(second)], trips });
  assert.deepEqual(tripsCalled(same, '7', second), [trips[1], trips[0]]);
  assert.deepEqual(tripsCalled(same, '7', first), trips);
  assert.deepEqual(tripsCalled(same, '8', first), []);
});

test('the next day of a trip skips the days without it and stays inside the timetable', () => {
  const [short, long] = book.table.trips;
  assert.equal(otherDay(book, [short], first, 1), second);
  assert.equal(otherDay(book, [short], second, 1), undefined);
  assert.equal(otherDay(book, [short], third, -1), second);
  assert.equal(otherDay(book, [long], third, 1), undefined);
  assert.equal(otherDay(book, [long], second, 1), third);
  assert.equal(otherDay(book, [long], second, -1), first);
});

const buses = new Book(
  timetable({
    from: '2027-01-01',
    to: '2027-01-31',
    calendars: [
      daily('2027-01-01', '2027-01-31', { days: [true, true, true, true, true, false, false], removed: [second] }),
      daily('2027-01-01', '2027-01-31', { days: [false, false, false, false, false, false, true], added: [second] }),
    ],
    headways: {
      bus: [
        [0, 36_000, 50_000, 600, 900],
        [0, 20_000, 36_000, 300],
        [1, 20_000, 50_000, 1200],
      ],
    },
    windows: {
      bus: [
        [0, [20_000, 20_600, null], [86_000, 86_800, null]],
        [1, [25_000, 25_600, null], [80_000, 80_600, null]],
      ],
    },
    patterns: [{ id: 'bus', lines: ['7'], calls: ['A', 'B', 'C'] }],
  }),
);

test('hours and intervals follow the calendar, holidays too, and go past midnight', () => {
  assert.deepEqual(hoursAt(buses, 'bus', 1, '2027-01-04'), { first: 20_600, last: 86_800 });
  assert.deepEqual(hoursAt(buses, 'bus', 1, '2027-01-03'), { first: 25_600, last: 80_600 });
  assert.deepEqual(hoursAt(buses, 'bus', 1, second), { first: 25_600, last: 80_600 });
  assert.deepEqual(intervalsOn(buses, 'bus', '2027-01-04'), [
    [0, 20_000, 36_000, 300],
    [0, 36_000, 50_000, 600, 900],
  ]);
  assert.deepEqual(intervalsOn(buses, 'bus', second), [[1, 20_000, 50_000, 1200]]);
});

test('a call without hours, a day without service and a day after the last one have none', () => {
  assert.equal(hoursAt(buses, 'bus', 2, '2027-01-04'), undefined);
  assert.equal(hoursAt(buses, 'bus', 1, '2027-01-02'), undefined);
  assert.equal(hoursAt(buses, 'bus', 1, '2027-02-01'), undefined);
  assert.deepEqual(intervalsOn(buses, 'bus', '2027-02-01'), []);
  assert.deepEqual(intervalsOn(buses, 'other', '2027-01-04'), []);
});

test('the first and last departure come from the trips where no hours are posted', () => {
  const trains = new Book(
    timetable({
      calendars: [daily(second, third), daily(third)],
      profiles: [minutes(0, 0, 10, 12, 20, 20), minutes(0, 0, 8, 8, 15, 15)],
      trips: [
        ['', 'slow', 0, 0, 21_600],
        ['', 'slow', 0, 0, 86_340],
        ['', 'slow', 1, 0, 3600],
        ['', 'fast', 0, 1, 18_000],
      ],
      patterns: [
        { id: 'slow', lines: ['R'], calls: ['A', 'B', 'C'] },
        { id: 'fast', lines: ['R', 'Q'], calls: ['A', 'B', 'D'] },
      ],
    }),
  );
  assert.deepEqual(hoursAt(trains, 'slow', 1, second), { first: 21_600 + 720, last: 86_340 + 720 });
  assert.deepEqual(hoursAt(trains, 'slow', 2, second), { first: 21_600 + 1200, last: 86_340 + 1200 });
  assert.deepEqual(hoursAt(trains, 'slow', 0, third), { first: 3600, last: 86_340 });

  assert.deepEqual(Object.fromEntries(hoursFrom([trains, buses], new Set(['A']), second)), {
    'R B': { first: 18_000, last: 86_340 },
    'Q B': { first: 18_000, last: 18_000 },
    '7 B': { first: 25_000, last: 80_000 },
  });
  assert.deepEqual([...hoursFrom([trains], new Set(['C', 'D']), second)], []);
});
