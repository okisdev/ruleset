import assert from 'node:assert/strict';
import test from 'node:test';
import { observed } from '../src/refresh/status.ts';

const network = {
  id: 'sg-transit',
  signs: ['sign'],
  live: { status: { format: 'file', source: 'lta' } },
};
const codes = (...values: string[]) => values.map((value) => ({ scheme: 'sign', value }));
const places = [
  { id: 'sg-q1', codes: codes('NS22', 'TE14') },
  { id: 'sg-q2', codes: [...codes('CC1'), { scheme: 'sign', value: 'NS24', to: '2026-12-31' }] },
  { id: 'sg-q3', codes: [{ scheme: 'sign', value: 'NS24', from: '2027-01-01' }] },
];
const updated = '2027-01-01T09:00:00+08:00';
const now = Date.parse(updated);
const row = (Station: string, CrowdLevel: string, EndTime = '2027-01-01T09:05:00+08:00') => ({
  Station,
  StartTime: updated,
  EndTime,
  CrowdLevel,
});
const sample = {
  updated,
  alerts: {
    value: { Message: [{ Content: 'Limited service' }], AffectedSegments: [{ Line: 'NSL' }, { Line: 'SLRT' }] },
  },
  crowding: { value: [row('NS22', 'l'), row('TE14', 'h'), row('NS24', 'm'), row('XX1', 'h')] },
  lifts: { value: [{ StationCode: 'TE14', LiftDesc: 'Exit 7' }] },
};
const read = (input: unknown, at = now) => observed(network, places, input, at).notices;

test('notices name the places of the network and the lines by their signs', () => {
  const until = Date.parse('2027-01-01T09:05:00+08:00');
  assert.deepEqual(observed(network, places, sample, now), {
    updated: now,
    notices: [
      { kind: 'service', lines: ['NS', 'SE', 'SW'], text: { name: 'Limited service' } },
      { kind: 'crowd', place: 'sg-q1', level: 'high', until },
      { kind: 'crowd', place: 'sg-q3', level: 'medium', until },
      { kind: 'lift', place: 'sg-q1', text: { name: 'Exit 7' } },
    ],
  });
});

test('a measurement counts while it holds, and only when it covers half an hour or less', () => {
  const crowds = (input: unknown, at?: number) => read(input, at).filter(({ kind }) => kind === 'crowd');
  assert.deepEqual(crowds(sample, now + 301_000), []);
  const long = { value: [row('NS22', 'h', '2027-01-01T09:31:00+08:00')] };
  assert.deepEqual(crowds({ updated, crowding: long }), []);
});

test('observations of another time, of nothing or without their records are refused', () => {
  for (const at of [now + 600_001, now - 1]) assert.throws(() => read(sample, at), /last ten minutes/);
  assert.equal(read(sample, now + 600_000).length, 2);
  assert.throws(() => read({ updated }), /empty/);
  assert.throws(() => read({ ...sample, lifts: { value: { Link: 'unresolved' } } }), /lack a list/);
  assert.throws(() => read({ ...sample, updated: 'today' }));
});

test('a network with a feed of its own takes no file', () => {
  const live = { status: { format: 'odpt-status', source: 'toei' } };
  assert.throws(() => observed({ ...network, live }, places, sample, now), /takes no observations from a file/);
  assert.throws(() => observed({ id: 'cn-rail' }, places, sample, now), /takes no observations from a file/);
});
