import assert from 'node:assert/strict';
import test from 'node:test';
import type { IndoorGraph } from 'atlas-pipeline/formats';
import { indoorPath } from '../src/search/indoor.ts';
import { graphOf, planOf } from '../src/transport/data.ts';
import { serveNetworks } from './published.ts';

test('step free and gate preferences never reverse a one way edge or invent a path', () => {
  const graph: IndoorGraph = {
    nodes: [
      [0, 0, 0],
      [1, 0, 1],
      [1, 0, 2],
      [1, 1, 0],
    ],
    links: [
      [0, 1, 10, 3, 1, 0],
      [1, 2, 10, 0, 0, 0],
      [0, 3, 20, 0, 0, 0],
      [3, 2, 20, 1, 0, 0],
    ],
    anchors: { a: 0, b: 2 },
    gates: [1],
  };
  assert.equal(indoorPath(graph, 'a', 'b', 'short')?.metres, 2);
  assert.equal(indoorPath(graph, 'a', 'b', 'stepFree')?.metres, 4);
  assert.equal(indoorPath(graph, 'a', 'b', 'outsideGates')?.metres, 4);
  assert.equal(indoorPath(graph, 'b', 'a', 'short'), undefined);
  assert.equal(indoorPath(graph, 'a', 'constructor', 'short'), undefined);
});

test('the plan and the ways of a station name its places alike, on every floor', async () => {
  const asked = serveNetworks();
  const [plan, graph] = await Promise.all([planOf('hk-transit', 'hk-suw'), graphOf('hk-transit', 'hk-suw')]);
  assert.deepEqual(asked(), ['hk-transit/plans/hk-suw', 'hk-transit/graphs/hk-suw']);
  const choices = plan.floors.flatMap(({ facilities }, floor) =>
    facilities.map((facility, i) => ({ ...facility, id: `${floor}/${i}` })),
  );
  assert.ok(Object.keys(graph.anchors).every((id) => choices.some((choice) => choice.id === id)));
  const way = indoorPath(
    graph,
    choices.find(({ ref }) => ref === 'A')!.id,
    choices.find(({ kind }) => kind === 'platform')!.id,
    'short',
  );
  assert.ok(way && way.metres > 10 && way.steps.some(({ kind }) => kind > 0));
});
