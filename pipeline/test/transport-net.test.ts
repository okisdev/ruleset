import assert from 'node:assert/strict';
import test from 'node:test';
import { walks } from '../src/transport/adapters/common.ts';
import type { Link } from '../src/transport/model.ts';
import { waysFrom } from '../src/transport/net.ts';
import { city, line, netOf, place } from './transport-sample.ts';

const { manifest, places, labels, operators, lines, patterns } = city();
const net = netOf({
  entry: { signs: manifest.signs, capabilities: ['map', 'plan'] },
  places,
  labels,
  operators: operators.map((operator) => ({ ...operator, name: operator.id, zh: operator.id, zhHant: operator.id })),
  lines,
  patterns,
});
const ids = (entries: { id: string }[]) => entries.map(({ id }) => id);

test('a place leads to its parts and to the whole that holds it', () => {
  assert.deepEqual(net.members('museums'), ['museums', 'museum', 'museum-north']);
  assert.deepEqual(net.members('park'), ['park']);
  assert.equal(net.whole('museum-north')?.id, 'museums');
  assert.equal(net.whole('park')?.id, 'park');
  assert.equal(net.whole('nowhere'), undefined);
});

test('names of a language or of an object are no identifiers', () => {
  assert.equal(net.place('constructor'), undefined);
  assert.equal(net.line('toString'), undefined);
  assert.equal(net.place(), undefined);
});

test('a place knows the services that call and the infrastructure under them', () => {
  assert.deepEqual(ids(net.linesAt(['airport'])), ['red', 'green']);
  assert.deepEqual(ids(net.linesAt(net.members('museums'), 'infrastructure')), ['track']);
  assert.deepEqual(net.linesAt(['museum-north']), []);
  assert.deepEqual(ids(net.over('red')), ['coast']);
  assert.deepEqual(ids(net.over('track')), ['red']);
  assert.deepEqual(ids(net.patternsOf('red')), ['red.1']);
});

test('a list that calls twice at one place gives two calls', () => {
  const loop = netOf({
    places: [place('a', 0), place('b', 1), place('c', 2)],
    lines: [line('bus')],
    patterns: [{ id: 'bus.1', lines: ['bus'], calls: ['a', 'b', 'c', 'b'] }],
  });
  assert.deepEqual(
    loop.callsAt(['b']).map(({ pattern, index }) => [pattern.id, index]),
    [
      ['bus.1', 1],
      ['bus.1', 3],
    ],
  );
});

test('labels of another source join the codes of a place without changing the place', () => {
  const park = net.place('park')!;
  assert.equal(park.reading, 'こうえん');
  assert.deepEqual(net.signs(park), ['R2', 'R02']);
  assert.deepEqual(places.find(({ id }) => id === 'park')!.codes, [{ scheme: 'sign', value: 'R2' }]);
});

test('signs and codes are the current ones, in the order of the manifest', () => {
  const two = netOf({ entry: { signs: ['sign', 'stop'] }, places: [] });
  const codes = [
    { scheme: 'stop', value: '83139' },
    { scheme: 'sign', value: 'A1', to: '2025-01-01' },
  ];
  assert.deepEqual(two.signs({ codes }), ['83139']);
  assert.deepEqual(two.signs({ codes: [...codes, { scheme: 'sign', value: 'B1' }] }), ['B1']);
  assert.equal(two.code({ codes }, 'sign'), undefined);
  assert.equal(net.code(net.place('central')!, 'board'), 'RED-CEN');
});

test('a code finds the place that has it now before the one that had it', () => {
  const moved = netOf({
    places: [
      place('before', 0, 0, { codes: [{ scheme: 'sign', value: 'X1', to: '2026-01-01' }] }),
      place('now', 1, 0, { codes: [{ scheme: 'sign', value: 'X1' }] }),
    ],
  });
  assert.deepEqual(ids(moved.withCode('x1')), ['now', 'before']);
  assert.deepEqual(moved.withCode('x2'), []);
});

test('a link leads back with its doors in the other order, unless it is one way', () => {
  const links: Link[] = [
    { from: 'a', to: 'b', kind: 'walk', metres: 100, exit: 'A', entry: 'B' },
    { from: 'a', to: 'c', kind: 'walk', metres: 200, exit: 'C', oneWay: true },
  ];
  const ways = waysFrom(links);
  assert.deepEqual(ways.get('a'), links);
  assert.deepEqual(ways.get('b'), [{ from: 'b', to: 'a', kind: 'walk', metres: 100, exit: 'B', entry: 'A' }]);
  assert.equal(ways.get('c'), undefined);
});

test('two rows become one link only when the way back is the same way', () => {
  assert.deepEqual(
    walks([
      ['a', 'b', 100, 'A', 'B'],
      ['b', 'a', 100, 'B', 'A'],
      ['c', 'd', 100],
      ['d', 'c', 140],
      ['e', 'f', 100, 'A'],
      ['f', 'e', 100, 'A'],
      ['g', 'h', 100],
    ]),
    [
      { from: 'a', to: 'b', kind: 'walk', metres: 100, exit: 'A', entry: 'B' },
      { from: 'c', to: 'd', kind: 'walk', metres: 100, oneWay: true },
      { from: 'd', to: 'c', kind: 'walk', metres: 140, oneWay: true },
      { from: 'e', to: 'f', kind: 'walk', metres: 100, oneWay: true, exit: 'A' },
      { from: 'f', to: 'e', kind: 'walk', metres: 100, oneWay: true, exit: 'A' },
      { from: 'g', to: 'h', kind: 'walk', metres: 100, oneWay: true },
    ],
  );
});
