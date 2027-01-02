import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { isDate, isId, isList, isOfficialSource, type Checks } from '../directory/validation.ts';
import { permits, type loadCodeHistory } from './code-history.ts';
import type { FlightFeed, FlightSnapshot, Subjects } from '../formats.ts';

export const flightNumber = /^(?=.?[A-Z])[A-Z\d]{2}\d{1,4}[A-Z]?$/;
export const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const legKeys = ['id', 'region', 'from', 'to'];
const flightKeys = [
  ...legKeys,
  'departureTerminal',
  'arrivalTerminal',
  'arrivalDayOffset',
  'aircraftType',
  'number',
  'shares',
  'start',
  'end',
  'days',
  'departure',
  'arrival',
  'itinerary',
];

export const flightSources = {
  kr: {
    dateBasis: 'departure',
    sources: ['https://www.data.go.kr/data/15003087/fileData.do', 'https://www.data.go.kr/data/15043890/fileData.do'],
  },
  hk: { dateBasis: 'airport', airport: 'HKG', sources: ['https://data.gov.hk/en-data/dataset/aahk-team1-flight-info'] },
  tw: { dateBasis: 'departure', sources: ['https://data.gov.tw/dataset/9973'] },
  tpe: { dateBasis: 'departure', sources: ['https://data.gov.tw/dataset/177643', 'https://data.gov.tw/dataset/7869'] },
  us: { dateBasis: 'month', sources: ['https://www.transtats.bts.gov/Fields.asp?gnoyr_VQ=FJE'] },
} as const;

export const terminal = /^[A-Z0-9]{1,6}$/;
export function snapshotOf(
  feed: FlightFeed,
  checked: string,
  coverage: FlightSnapshot['coverage'] = 'partial',
): FlightSnapshot {
  const metadata = flightSources[feed.source];
  const { flights, ...period } = feed;
  return { ...period, ...metadata, checked, coverage, sources: [...metadata.sources], flights } as FlightSnapshot;
}

export type FlightDirectory = Pick<Subjects, 'airlines' | 'airports'> & {
  assignments?: ReturnType<typeof loadCodeHistory>;
  equipment?: Set<string>;
};
export function checkFeed(feed: FlightFeed, source: string, directory: FlightDirectory | undefined, checks: Checks) {
  const { keys, fail } = checks;
  const where = 'flights/' + source;
  if (
    !keys(feed, ['source', 'start', 'end', 'flights', 'dateBasis', 'airport', 'checked', 'sources', 'coverage'], where)
  )
    return;
  if (!Object.hasOwn(flightSources, source) || feed.source !== source) fail(`${where}: invalid source`);
  if (!isDate(feed.start) || !isDate(feed.end) || feed.start > feed.end) fail(`${where}: invalid coverage`);
  if (!Array.isArray(feed.flights) || !feed.flights.length) return fail(`${where}: no flights`);
  const holders = new Map(directory?.airlines.map((r) => [r.id + ' ' + r.region, r]));
  const known = new Map(directory?.airports.flatMap(({ id, iata }) => (iata ? [[iata, id] as const] : [])));
  const seen = new Set<string>();
  for (const [i, item] of feed.flights.entries()) {
    const row = where + ' ' + (i + 1);
    if (
      !keys(
        item,
        source === 'us'
          ? [
              ...legKeys,
              'count',
              'seats',
              'departuresScheduled',
              'passengers',
              'averageSeats',
              'averagePassengers',
              'loadFactor',
              'aircraftMix',
            ]
          : flightKeys,
        row,
      )
    )
      continue;
    const { from, to, id, region } = item;
    const airline = holders.get(id + ' ' + region);
    if (typeof id !== 'string' || typeof region !== 'string' || (directory && (!airline || airline.cargo)))
      fail(`${row}: unknown passenger airline ${id} ${region}`);
    if (![from, to].every((c) => /^[A-Z]{3}$/.test(c) && (!directory || known.has(c))) || from === to)
      fail(`${row}: invalid leg ${from} to ${to}`);
    const key = source === 'us' ? [id, region, from, to].join(' ') : JSON.stringify(item, Object.keys(item).sort());
    if (seen.has(key)) fail(`${row}: duplicate flight`);
    seen.add(key);
    const interval = 'number' in item ? item : feed;
    const periods = directory?.assignments;
    if (
      periods &&
      ![from, to].every((code) =>
        permits(periods.airports.codeHistory, code, known.get(code)!, undefined, interval.start, interval.end),
      )
    )
      fail(row + ': airport code outside its assignment');
    if (source === 'us') {
      if (!('count' in item) || !Number.isSafeInteger(item.count) || item.count < 1) fail(`${row}: invalid count`);
      else {
        const {
          count,
          departuresScheduled,
          seats,
          passengers,
          loadFactor,
          averageSeats,
          averagePassengers,
          aircraftMix,
        } = item;
        for (const value of [seats, departuresScheduled, passengers])
          if (value !== undefined && (!Number.isSafeInteger(value) || value < 0))
            fail(row + ': invalid traffic totals');
        if (seats === 0 || departuresScheduled === 0) fail(row + ': missing capacity');
        if (
          loadFactor !== undefined &&
          (!seats ||
            passengers === undefined ||
            passengers > seats ||
            loadFactor !== Number((passengers / seats).toFixed(4)))
        )
          fail(row + ': invalid passenger load factor');
        if (averageSeats !== undefined && (!seats || averageSeats !== Number((seats / count).toFixed(1))))
          fail(row + ': invalid average seats');
        if (
          averagePassengers !== undefined &&
          (passengers === undefined || averagePassengers !== Number((passengers / count).toFixed(1)))
        )
          fail(row + ': invalid average passengers');
        if (
          aircraftMix !== undefined &&
          (!aircraftMix ||
            typeof aircraftMix !== 'object' ||
            Array.isArray(aircraftMix) ||
            !Object.keys(aircraftMix).length ||
            Object.entries(aircraftMix).some(
              ([type, n]) => !/^\d{3}$/.test(type) || type === '000' || !Number.isSafeInteger(n) || n <= 0,
            ) ||
            Object.values(aircraftMix).reduce((a, b) => a + b, 0) > count)
        )
          fail(row + ': invalid aircraft mix');
      }
      continue;
    }
    if (!('number' in item)) {
      fail(`${row}: missing flight number`);
      continue;
    }
    const {
      number,
      shares,
      start,
      end,
      days,
      itinerary,
      arrival,
      departure,
      arrivalDayOffset,
      departureTerminal,
      arrivalTerminal,
      aircraftType,
    } = item;
    if (
      arrivalDayOffset !== undefined &&
      (!arrival || !departure || !Number.isInteger(arrivalDayOffset) || arrivalDayOffset < -1 || arrivalDayOffset > 2)
    )
      fail(row + ': invalid arrival day');
    if (
      [departureTerminal, arrivalTerminal].some((t) => t !== undefined && (typeof t !== 'string' || !terminal.test(t)))
    )
      fail(row + ': invalid terminal');
    if (
      source === 'hk' &&
      ((from !== 'HKG' && to !== 'HKG') ||
        (from === 'HKG' && (!departure || arrival || arrivalTerminal)) ||
        (to === 'HKG' && (!arrival || departure || departureTerminal)))
    )
      fail(row + ': expected the Hong Kong side of the leg');
    if (
      aircraftType !== undefined &&
      (typeof aircraftType !== 'string' ||
        !isId(aircraftType) ||
        (directory?.equipment && !directory.equipment.has(aircraftType)))
    )
      fail(row + ': invalid aircraft type');

    if (
      typeof number !== 'string' ||
      !flightNumber.test(number) ||
      (directory && !airline?.iata.includes(number.slice(0, 2)))
    )
      fail(`${row}: invalid flight number ${number}`);
    if (
      periods &&
      typeof number === 'string' &&
      !permits(periods.airlines.codeHistory, number.slice(0, 2), id, region, start, end)
    )
      fail(row + ': airline code outside its assignment');
    if (shares !== undefined && !isList(shares, (n) => typeof n === 'string' && n !== number && flightNumber.test(n)))
      fail(`${row}: invalid codeshare`);
    if (!isDate(start) || !isDate(end) || start > end || start < feed.start || end > feed.end)
      fail(`${row}: invalid dates`);
    if (start === end ? days !== undefined : typeof days !== 'string' || !/^(?=.)1?2?3?4?5?6?7?$/.test(days))
      fail(`${row}: invalid weekdays`);
    if (
      (!arrival && !departure) ||
      [arrival, departure].some((t) => t !== undefined && (typeof t !== 'string' || !clock.test(t)))
    )
      fail(`${row}: invalid local time`);
    if (
      itinerary !== undefined &&
      (!isList(itinerary, (s) => typeof s === 'string' && /^[A-Z]{3}$/.test(s) && (!directory || known.has(s))) ||
        itinerary.length < 3 ||
        !itinerary.includes(from) ||
        itinerary[itinerary.indexOf(from) + 1] !== to)
    )
      fail(`${row}: invalid itinerary`);
  }
}

export function snapshotName(snapshot: FlightSnapshot) {
  const key = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex').slice(0, 16);
  return snapshot.source + '-' + snapshot.end + '-' + key + '.json';
}

export function loadFlights(directory: string, subjects: FlightDirectory, checks: Checks) {
  const folder = join(directory, 'generated/flights');
  const load = (file: string, historical = false) => {
    const feed: FlightSnapshot = JSON.parse(readFileSync(join(folder, file), 'utf8'));
    checkFeed(feed, feed.source, historical ? undefined : subjects, checks);
    const expected = flightSources[feed.source];
    if (
      !expected ||
      feed.dateBasis !== expected.dateBasis ||
      ('airport' in feed ? feed.airport : undefined) !== (feed.source === 'hk' ? 'HKG' : undefined)
    )
      checks.fail(file + ': invalid date basis');
    if (
      !isList(feed.sources, isOfficialSource) ||
      (!historical && expected?.sources.some((url) => !feed.sources.includes(url)))
    )
      checks.fail(file + ': missing flight source');
    if (!isDate(feed.checked) || !['sample', 'partial'].includes(feed.coverage))
      checks.fail(file + ': missing snapshot metadata');
    if (historical ? file !== 'history/' + snapshotName(feed) : file !== feed.source + '.json')
      checks.fail(file + ': unexpected snapshot name');
    return feed;
  };
  const files = readdirSync(folder);
  const flights = files
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((file) => load(file));
  const latest = new Set(flights.map(snapshotName));
  const archive = files.includes('history')
    ? readdirSync(join(folder, 'history'))
        .filter((file) => file.endsWith('.json') && !latest.has(file))
        .sort()
        .map((file) => load('history/' + file, true))
    : [];
  return { flights, archive };
}
