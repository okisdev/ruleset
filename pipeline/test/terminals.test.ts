import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { validation } from '../src/directory/validation.ts';
import { data } from '../src/paths.ts';
import { loadStations } from '../src/stations.ts';
import { airlines } from '../src/subjects/airlines.ts';
import { airports } from '../src/subjects/airports.ts';
import { cities } from '../src/subjects/cities.ts';
import { stations } from '../src/subjects/stations.ts';
import { checkTerminals, type Terminal } from '../src/subjects/terminals.ts';

const rows: Terminal[] = JSON.parse(readFileSync(join(data, 'travel/terminals.json'), 'utf8'));
const terminal = (id: string) => rows.find((row) => row.id === id)!;

test('terminal references resolve in the passenger airline, airport and combined station catalogs', () => {
  const checks = validation();
  const known = { institutions: new Map(), cities: new Map() };
  const places = cities.load(data, checks, known);
  known.cities = new Map(places.map((city) => [city.id, city]));
  const listed = stations.load(data, checks, known);
  const stops = loadStations(data, listed, places, checks).all;
  const codes = airports.load(data, checks, known);
  const carriers = airlines.load(data, checks, known).filter((airline) => !airline.cargo);
  checks.finish();
  checkTerminals(
    rows,
    new Set(codes.map((airport) => airport.id)),
    new Set(stops.map((stop) => stop.id)),
    new Set(carriers.map((airline) => airline.id)),
  );
});

test('Narita separates domestic and international check-in and shares the train station for T2 and T3', () => {
  const [one, two, three] = ['nrt-t1', 'nrt-t2', 'nrt-t3'].map(terminal);
  const eva = one.checkIn.find(({ brand }) => brand === 'eva-air')!;
  assert.deepEqual([eva.floor, eva.wing], ['4F', 'South Wing']);
  assert.deepEqual(one.stations, ['jp-q906732']);
  assert.deepEqual(two.stations, ['jp-q841454']);
  assert.deepEqual(three.stations, two.stations);
  assert.deepEqual([one.walkMinutes, two.walkMinutes, three.walkMinutes], [5, 5, 10]);
  const jal = two.checkIn.filter(({ brand }) => brand === 'jal');
  assert.deepEqual(Object.fromEntries(jal.map(({ service, floor }) => [service, floor])), {
    domestic: '1F',
    international: '3F',
  });
  const ride = (from: Terminal, to: Terminal) =>
    from.transfers.find((route) => route.to === to.id && route.mode === 'shuttle')?.minutes;
  assert.deepEqual([ride(two, three), ride(three, two)], [6, 3]);
});

test('terminal links distinguish rail access, boarding and travel to another airport', () => {
  assert.deepEqual(terminal('hkg-t1').stations, ['hk-air']);
  const hk = terminal('hkg-t2');
  assert.ok(hk.checkIn.some(({ brand }) => brand === 'hk-express'));
  assert.ok(hk.transfers.some(({ to, area }) => to === 'hkg-t1' && area === 'airside'));
  assert.equal(terminal('sin-t4').stationVia, 'sin-t2');
  assert.ok(terminal('tpe-t2').checkIn.some(({ brand, floor }) => brand === 'eva-air' && floor === '3F'));
  assert.ok(terminal('sha-t2').transfers.some(({ to, area }) => to === 'pvg-t1' && area === 'landside'));
  for (const airport of ['icn', 'sha', 'tpe']) {
    assert.notDeepEqual(terminal(airport + '-t1').stations, terminal(airport + '-t2').stations);
  }
});

const base: Terminal = {
  id: 'abc-t1',
  airport: 'ABC',
  terminal: 'T1',
  stations: ['rail'],
  checkIn: [{ brand: 'airline', floor: '1F' }],
  transfers: [],
  map: 'https://example.org/map',
  sources: ['https://example.org/guide'],
  checked: '2026-12-01',
};
const check = (...entries: Terminal[]) =>
  checkTerminals(entries, new Set(['ABC', 'DEF']), new Set(['rail']), new Set(['airline']));
const second: Terminal = {
  ...base,
  id: 'abc-t2',
  terminal: 'T2',
  transfers: [{ to: base.id, mode: 'walk', area: 'landside' }],
};
const route = { to: second.id, area: 'landside', mode: 'walk', minutes: 5, maxMinutes: 10 } as const;

test('terminal IDs, references and dated evidence are required and unique', () => {
  check(base);
  assert.throws(() => check(), /nonempty array/);
  assert.throws(() => check(base, base), /duplicate terminal/);
  for (const [change, error] of [
    [{ id: 'abc-t2' }, /terminal ID/],
    [{ terminal: 1 }, /terminal ID/],
    [{ airport: 'ZZZ' }, /unknown airport/],
    [{ stations: ['absent'] }, /station/],
    [{ stations: ['rail', 'rail'] }, /station/],
    [{ walkMinutes: 0 }, /station walk/],
    [{ checkIn: [] }, /check-in/],
    [{ checkIn: [{ brand: 'unknown', floor: '2F' }] }, /unknown brand/],
    [{ checkIn: [{ brand: 'airline', floor: ' ' }] }, /check-in location/],
    [{ checkIn: [...base.checkIn, ...base.checkIn] }, /duplicate check-in/],
    [{ checked: '2026-02-29' }, /checked/],
    [{ sources: [] }, /sources/],
    [{ sources: ['https://www.iata.org/'] }, /sources/],
    [{ sources: ['http://example.org/'] }, /sources/],
    [{ map: 'https://user@example.org/map' }, /invalid map/],
    [{ map: 'javascript:void(0)' }, /invalid map/],
    [{ sources: ['https://example.org/path?api_key='] }, /sources/],
    [{ sources: ['https://data.gov.tw/dataset/7869'] }, /notice/],
    [{ departure: '1F' }, /unknown key/],
  ] as [object, RegExp][])
    assert.throws(() => check({ ...base, ...change }), error);
});

test('a connecting station needs a landside route and travel times need ordered positive whole minutes', () => {
  const via = { ...base, stationVia: second.id, transfers: [route] };
  check(via, second);
  assert.throws(() => check(via, { ...second, transfers: [] }), /station connection/);
  assert.throws(() => check(via), /transfer destination/);
  assert.throws(() => check({ ...via, walkMinutes: 5 }, second), /station walk/);
  assert.throws(() => check({ ...via, transfers: [{ ...route, area: 'airside' }] }, second), /station connection/);
  assert.throws(() => check({ ...via, transfers: [route, route] }, second), /duplicate transfer/);
  const other = { ...base, airport: 'DEF', id: 'def-t1' };
  assert.throws(
    () => check({ ...base, transfers: [{ ...route, area: 'airside', to: other.id }] }, other),
    /transfer destination/,
  );
  for (const change of [
    { to: base.id },
    { minutes: -1 },
    { minutes: 2.5 },
    { minutes: undefined },
    { maxMinutes: 4 },
    { mode: 'unknown' },
  ])
    assert.throws(
      () => check({ ...base, transfers: [{ ...route, ...change } as Terminal['transfers'][number]] }, second),
      /transfer/,
    );
});
