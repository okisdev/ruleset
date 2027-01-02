import assert from 'node:assert/strict';
import test from 'node:test';
import { validation } from '../src/directory/validation.ts';
import { type AirportStation, servedAirports } from '../src/subjects/airport-stations.ts';
import { load, sample } from './sample.ts';

const terminals = [
  { airport: 'hk-one', terminal: 'T1', stations: ['hk-air'] },
  { airport: 'hk-one', terminal: 'T2', stations: ['hk-air', 'hk-bus'] },
];
function served(...rows: AirportStation[]) {
  const checks = validation();
  const found = servedAirports(rows, terminals, new Set(['hk-one', 'hk-two']), checks);
  checks.finish();
  return Object.fromEntries(found);
}

test('a place serves the airport of its terminals, and a row adds one that no terminal names', () => {
  assert.deepEqual(
    served({ place: 'hk-pier', airport: 'hk-two', terminals: ['Pier'] }, { place: 'hk-tram', airport: 'hk-two' }),
    {
      'hk-air': { airport: 'hk-one', terminals: ['T1', 'T2'] },
      'hk-bus': { airport: 'hk-one', terminals: ['T2'] },
      'hk-pier': { airport: 'hk-two', terminals: ['Pier'] },
      'hk-tram': { airport: 'hk-two' },
    },
  );
});

test('a row that repeats a place or names an unknown airport is refused', () => {
  const row = { place: 'hk-pier', airport: 'hk-two' };
  for (const [rows, message] of [
    [[row, row], /hk-pier is missing or stands twice/],
    [[{ ...row, place: 'hk-air' }], /hk-air is missing or stands twice/],
    [[{ ...row, place: '' }], /is missing or stands twice/],
    [[{ ...row, airport: 'HKG' }], /unknown airport HKG/],
    [[{ ...row, terminals: [] }], /terminals are distinct names/],
    [[{ ...row, terminals: ['1', '1'] }], /terminals are distinct names/],
    [[{ ...row, walk: 5 }], /unknown key walk/],
  ] as [AirportStation[], RegExp][])
    assert.throws(() => served(...rows), message);
});

test('the directory knows which airport a place serves', () => {
  const rows = [{ place: 'hk-adm', airport: 'hk-hong-kong-airport' }];
  const source = load({ ...sample(), 'travel/airport-stations.json': rows });
  assert.deepEqual([...source.served], [['hk-adm', { airport: 'hk-hong-kong-airport' }]]);
});
