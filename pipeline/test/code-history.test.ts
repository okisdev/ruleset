import assert from 'node:assert/strict';
import test from 'node:test';
import { permits } from '../src/subjects/code-history.ts';
import { load, sample } from './sample.ts';
import { called } from './transport-sample.ts';

const id = 'hk-hong-kong-airport';
const old = {
  kind: 'iata',
  code: 'HKG',
  id: null,
  name: 'Kai Tak',
  region: 'hk',
  end: '1998-07-05',
  checked: '2026-12-30',
  sources: ['https://example.com/'],
};
const current = {
  kind: 'iata',
  code: 'HKG',
  id,
  region: 'hk',
  start: '1998-07-06',
  checked: '2026-12-30',
  sources: ['https://example.com/'],
};
const read = (airports: unknown[]) => load({ ...sample(), 'code-history.json': { airports, airlines: [] } });
test('current lookup stays unique while a reused identifier has multiple dated holders', () => {
  const { assignments, subjects } = read([old, current]);
  assert.deepEqual(assignments.airports.codeConflicts, [{ kind: 'iata', code: 'HKG' }]);
  assert.deepEqual(
    subjects.airports.map((a) => a.iata),
    ['HKG'],
  );
  assert.deepEqual(assignments.airports.codeHistory, [old, current]);
  assert.deepEqual(
    read([{ ...current, code: 'ABC', start: undefined, end: '1998-07-05' }]).assignments.airports.codeConflicts,
    [],
  );
});
test('invalid code periods, holders, sources and overlapping airport dates are rejected', () => {
  for (const [changed, message] of [
    [{ start: '1998-07-04' }, /overlapping assignments for HKG/],
    [{ start: '2026-02-29' }, /invalid period/],
    [{ start: '2026-12-31', end: '2026-12-30' }, /invalid period/],
    [{ id: 'hk-none' }, /unknown holder/],
    [{ id: 'HKG' }, /unknown holder/],
    [{ code: 'XX' }, /invalid code/],
    [{ kind: 'icao' }, /invalid code/],
    [{ region: 'us' }, /unknown holder/],
    [{ checked: '' }, /missing evidence/],
    [{ sources: [] }, /missing evidence/],
  ] as [object, RegExp][])
    assert.throws(() => read([old, { ...current, ...changed }]), message);
  assert.throws(() => read([{ ...old, name: undefined }]), /unknown holder/);
});
test('a former airport is an entry of its own, and its code belongs to the one that has it now', () => {
  const files = sample();
  const { iata: _, icao: __, brand: ___, ...rest } = files['airports/hk.json']['hong-kong-airport'];
  files['airports/hk.json']['kai-tak-airport'] = { ...rest, status: 'closed', ...called('Kai Tak Airport') };
  const before = { ...old, id: 'hk-kai-tak-airport', name: undefined };
  const { assignments, subjects } = load({
    ...files,
    'code-history.json': { airports: [before, current], airlines: [] },
  });
  assert.deepEqual(
    subjects.airports.map(({ id: key, iata, status }) => [key, iata, status]),
    [
      [id, 'HKG', undefined],
      ['hk-kai-tak-airport', undefined, 'closed'],
    ],
  );
  const rows = assignments.airports.codeHistory;
  assert.equal(permits(rows, 'HKG', 'hk-kai-tak-airport', 'hk', '1998-07-01', '1998-07-02'), true);
  assert.equal(permits(rows, 'HKG', 'hk-kai-tak-airport', 'hk', '2026-07-01', '2026-07-02'), false);
  assert.equal(permits(rows, 'HKG', id, 'hk', '2026-07-01', '2026-07-02'), true);
  assert.throws(
    () =>
      load({
        ...files,
        'code-history.json': { airports: [{ ...before, end: undefined, start: '1925-01-24' }], airlines: [] },
      }),
    /open assignment must match a current holder/,
  );
});

test('an airport has its own valid IANA zone', () => {
  const fixture = sample();
  const open = fixture['airports/hk.json']['hong-kong-airport'];
  assert.equal(load(fixture).subjects.airports[0].timezone, 'Asia/Hong_Kong');
  for (const timezone of [undefined, 'Asia/Nowhere', 'GMT+0800'])
    assert.throws(
      () => load({ ...fixture, 'airports/hk.json': { 'hong-kong-airport': { ...open, timezone } } }),
      /time zone/,
    );
});

test('same day handovers cannot silently select a present holder', () => {
  const rows = read([old, { ...current, start: old.end }]).assignments.airports.codeHistory;
  assert.equal(permits(rows, 'HKG', id, undefined, old.end, old.end), false);
  assert.equal(permits(rows, 'HKG', id, undefined, '1998-07-04', '1998-07-06'), false);
  assert.equal(permits(rows, 'HKG', id, undefined, '1998-07-06', '1998-07-07'), true);
});
