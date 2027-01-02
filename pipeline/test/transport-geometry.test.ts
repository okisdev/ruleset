import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cut,
  detour,
  frameOf,
  Heap,
  inside,
  measure,
  project,
  Sections,
  slice,
  visit,
  Web,
} from '../src/transport/geometry.ts';
import type { Point } from '../src/transport/model.ts';
import { at } from './transport-sample.ts';

const near = (path: Point[] | null, ...ends: Point[]) => {
  assert.ok(path);
  for (const [i, end] of [path[0], path.at(-1)!].entries())
    for (const axis of [0, 1])
      assert.ok(Math.abs(end[axis] - ends[i][axis]) < 2e-5, `${end.join()} is not ${ends[i].join()}`);
};

test('a frame holds its points and nothing beyond', () => {
  const frame = frameOf([at(2, 1), at(0, 3)]);
  assert.deepEqual(frame, [...at(0, 1), ...at(2, 3)]);
  assert.ok(inside(frame, at(0, 1)) && inside(frame, at(1, 2)) && !inside(frame, at(1, 4)));
});

test('a path is cut at the calls of a vehicle, in kilometers along it', () => {
  const path = [at(0), at(2), at(2, 2)];
  const along = measure(path);
  assert.ok(Math.abs(along[1] - 2.058) < 0.01 && Math.abs(along[2] - along[1] - 2.224) < 0.01);
  const { at: where, away } = project(path, along, at(1, 0.1));
  assert.ok(Math.abs(where - 1.029) < 0.01 && Math.abs(away - 0.111) < 0.01);
  assert.deepEqual(slice(path, along, 0, along[1]), [at(0), at(2)]);

  const [first, second] = cut(path, [at(0, 0.05), at(1, 0.05), at(2, 1)], 0.25);
  near(first, at(0), at(1));
  near(second, at(1), at(2, 1));
  assert.deepEqual(second![1], at(2));
});

test('a call that the path does not pass leaves its two sections unknown', () => {
  const path = [at(0), at(4)];
  const [before, after, last] = cut(path, [at(0), at(1, 1), at(2), at(3)], 0.25);
  assert.equal(before, null);
  assert.equal(after, null);
  near(last, at(2), at(3));
});

test('the distances of a source keep a call on its own pass of a road that the bus takes twice', () => {
  const path = [at(0), at(4), at(4, 0.1), at(0, 0.1)];
  const calls = [at(0), at(2, 0.08), at(4, 0.05), at(0, 0.1)];
  const length = (parts: (Point[] | null)[]) => parts.map((part) => part && Math.round(measure(part).at(-1)!));
  assert.deepEqual(length(cut(path, calls, 0.25, [0, 2, 4, 8])), [2, 2, 4]);
  assert.deepEqual(length(cut(path, calls, 0.25)), [6, null, null]);
});

test('equal sections are stored once, and another line or doubt makes another section', () => {
  const sections = new Sections();
  const path = [at(0), at(1)];
  const section = { from: 'a', to: 'b', lines: ['red'], path };
  assert.equal(sections.add(section), 0);
  assert.equal(sections.add({ ...section, path: [at(0), at(1)] }), 0);
  assert.equal(sections.add({ ...section, lines: ['blue'] }), 1);
  assert.equal(sections.add({ ...section, inferred: true }), 2);
  assert.equal(sections.list.length, 3);
});

test('loose pieces of track give the way between two calls and nothing where they do not meet', () => {
  const pieces = [
    [at(2), at(1)],
    [at(0), at(1)],
    [at(1), at(1, 1)],
    [at(6), at(8)],
  ];
  const web = new Web(pieces, [at(0, 0.1), at(2, 0.1), at(1, 1), at(7), at(4)], 0.3);
  near(web.between(0, 1), at(0), at(2));
  near(web.between(1, 0), at(2), at(0));
  near(web.between(0, 2), at(0), at(1, 1));
  assert.equal(web.between(0, 3), null);
  assert.equal(web.between(0, 4), null);
});

test('of two ways between two calls the shorter one is taken', () => {
  const [straight, around] = [
    [at(0), at(2)],
    [at(0), at(1, 1), at(2)],
  ];
  for (const pieces of [
    [straight, around],
    [around, straight],
  ]) {
    const path = new Web(pieces, [at(0), at(2)], 0.1).between(0, 1)!;
    assert.ok(measure(path).at(-1)! < 2.1);
  }
});

test('a way far longer than the distance between two calls is none', () => {
  const around = [[at(0), at(0, 9), at(1, 9), at(1)]];
  assert.equal(new Web(around, [at(0), at(1)], 0.1).between(0, 1), null);
});

test('a queue gives the smallest cost first', () => {
  const queue = new Heap();
  const costs = [5, 1, 4, 1, 9, 2, 6, 5, 3];
  for (const [item, cost] of costs.entries()) queue.push(item, cost);
  const taken = costs.map(() => queue.pop()![1]);
  assert.deepEqual(
    taken,
    costs.toSorted((a, b) => a - b),
  );
  assert.equal(queue.pop(), undefined);
});

test('points without an order are visited along their line, and a list out of order is a detour', () => {
  const points = [at(3), at(0), at(4), at(1), at(2)];
  const order = visit(points).map((i) => points[i][0]);
  assert.deepEqual(
    order[0] < order[1] ? order : order.toReversed(),
    [0, 1, 2, 3, 4].map((x) => at(x)[0]),
  );
  assert.deepEqual(visit([at(0), at(1)]), [0, 1]);
  assert.ok(detour([0, 1, 2, 3, 4].map((x) => at(x))) < 1.001);
  assert.ok(detour([0, 2, 1, 3, 4].map((x) => at(x))) > 1.25);
  assert.equal(detour([at(0), at(0)]), 1);
});
