import assert from 'node:assert/strict';
import test from 'node:test';
import { kilometers } from 'atlas-pipeline/distance';
import type { Point } from 'atlas-pipeline/transport/model';
import { measure, motionOf } from '../src/transport/motion.ts';

const bend: Point[] = [
  [110, 31],
  [110.1, 31.1],
  [110.2, 31],
];
const positions: Point[] = [bend[0], bend[2], [110.4, 31]];
const minute = 60;
/** An arrival and a departure for each call, over midnight. */
const times = [1430, 1430, 1450, 1455, 1500, 1500].map((time) => time * minute);

test('a train follows the bend, stops through its scheduled dwell and skips an unknown link', () => {
  const found = motionOf(times, positions, (index) => (index ? undefined : measure(bend)));
  const at = (time: number) => found(time * minute);
  assert.deepEqual(at(1429.9), { index: 0, status: 'before' });
  assert.deepEqual(at(1430), { index: 0, status: 'stopped', speed: 0, position: positions[0] });
  assert.equal(at(1440).status, 'moving');
  assert.ok(at(1440).position![1] > 31.099);
  assert.ok(at(1440).speed! > at(1431).speed!);
  assert.deepEqual(at(1452), { index: 1, status: 'stopped', speed: 0, position: positions[1] });
  assert.equal(at(1455).status, 'stopped');
  assert.deepEqual(at(1456), { index: 1, status: 'gap' });
  assert.deepEqual(at(1500), { index: 2, status: 'arrived', speed: 0, position: positions[2] });
  assert.deepEqual(at(1500.1), { index: 2, status: 'after' });
});

test('a path without a length and a ride without time are gaps and no standing train', () => {
  assert.equal(measure([bend[0], bend[0]]), undefined);
  assert.equal(measure([bend[0]]), undefined);
  assert.equal(motionOf(times, positions, () => measure([bend[0], bend[0]]))(1440 * minute).status, 'gap');
  const sudden = motionOf([0, 0, 0, 0, 60, 60], positions, () => measure(bend));
  assert.equal(sudden(0).status, 'stopped');
  assert.equal(sudden(0).index, 1);
});

test('a ride begins and ends standing still, covers the whole way and never turns back', () => {
  const sample = measure(bend)!;
  const seconds = 20 * minute;
  const near = (a: Point, b: Point) => kilometers(a, b) < 0.001;
  assert.ok(near(sample(0, seconds).position, bend[0]) && near(sample(1, seconds).position, bend[2]));
  assert.deepEqual([sample(0, seconds).speed, sample(1, seconds).speed], [0, 0]);
  const way = Array.from({ length: 101 }, (_, i) => sample(i / 100, seconds));
  for (const [i, { position }] of way.entries()) if (i) assert.ok(position[0] > way[i - 1].position[0]);
  const length = kilometers(bend[0], bend[1]) + kilometers(bend[1], bend[2]);
  const mean = (length * 3600) / seconds;
  const top = Math.max(...way.map(({ speed }) => speed));
  assert.ok(top > mean && top < 1.3 * mean, `${top} ${mean}`);
  assert.ok(way[25].bearing > 0 && way[25].bearing < 90);
  assert.ok(way[75].bearing > 90 && way[75].bearing < 180);
});
