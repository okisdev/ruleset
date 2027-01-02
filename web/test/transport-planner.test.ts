import assert from 'node:assert/strict';
import test from 'node:test';
import { serviceDay } from 'atlas-pipeline/service-day';
import { isRide, type Journey } from 'atlas-pipeline/transport/plan';
import { line, place } from '../../pipeline/test/transport-sample.ts';
import { openNetwork } from '../src/transport/data.ts';
import type { PlanQuery } from '../src/transport/planner.ts';
import { forget, serveNetworks } from './published.ts';

type Listener = (message: { data: PlanQuery }) => void;
const worker = globalThis as unknown as { addEventListener: unknown; postMessage: unknown };
let listener: Listener;
let settle: (journeys: Journey[] | null) => void;
worker.addEventListener = (_: string, own: Listener) => {
  listener = own;
};
worker.postMessage = (journeys: Journey[] | null) => settle(journeys);
await import('../src/transport/planner.ts');
const ask = (data: PlanQuery) =>
  new Promise<Journey[] | null>((resolve) => {
    settle = resolve;
    listener({ data });
  });
const ridesOf = (journeys: Journey[] | null) => journeys!.map(({ legs }) => legs.filter(isRide));

test('a journey through a city has clock times from the timetables of its hours', async () => {
  const asked = serveNetworks();
  const city = await openNetwork('sg-transit');
  const [{ from }] = city.entry.timetables;
  const time = 10 * 3600;
  const query = { network: 'sg-transit', from: 'sg-stop-83139', to: 'sg-stop-09023', date: serviceDay(from, 10), time };
  const journeys = await ask(query);
  assert.ok(journeys?.length);
  for (const { start, end, seconds } of journeys) {
    assert.ok(start! >= time && end! > start!);
    assert.ok(seconds > 15 * 60 && seconds < 2 * 3600, String(seconds));
  }
  assert.ok(asked().some((path) => path.endsWith('/hours')));
});

test('a journey over a network that is known in part has estimates and no clock times', async () => {
  serveNetworks();
  const japan = await openNetwork('jp-rail');
  const station = (local: string) =>
    japan.places.find((entry) => entry.local === local && entry.operators?.includes('jr-central'))!.id;
  const journeys = await ask({
    network: 'jp-rail',
    from: station('東京駅'),
    to: station('新大阪駅'),
    date: '2027-01-04',
    time: 36_000,
  });
  assert.ok(ridesOf(journeys).some((rides) => rides.length === 1 && japan.line(rides[0].line)?.mode === 'high-speed'));
  for (const { start, end, seconds } of journeys!) {
    assert.deepEqual([start, end], [undefined, undefined]);
    assert.ok(seconds > 100 * 60 && seconds < 200 * 60, String(seconds));
  }
});

test('a network that does not load is no answer, and neither is a stop that is not there', async () => {
  const query = { from: 'a', to: 'b', date: '2027-01-04', time: 36_000 };
  serveNetworks();
  assert.equal(await ask({ ...query, network: 'nowhere' }), null);
  assert.deepEqual(await ask({ ...query, network: 'hk-transit' }), []);
});

test('nobody is sent on a line that does not run at present', async () => {
  const patterns = ['ferry', 'bridge'].map((id) => ({ id: `${id}.1`, lines: [id], calls: ['a', 'b'], both: true }));
  const entry = { id: 'harbour', counts: { services: 2 }, layers: {}, timetables: [], capabilities: [] };
  const files = {
    index: { networks: [entry] },
    'harbour/places': [place('a', 0), place('b', 3)],
    'harbour/operators': [],
    'harbour/services': [line('ferry', { mode: 'ferry', suspended: true }), line('bridge')],
    'harbour/patterns': patterns,
  };
  await forget();
  serveNetworks(files);
  const journeys = await ask({ network: 'harbour', from: 'a', to: 'b', date: '2027-01-04', time: 36_000 });
  assert.deepEqual(new Set(ridesOf(journeys).flatMap((rides) => rides.map((ride) => ride.line))), new Set(['bridge']));
});
