import assert from 'node:assert/strict';
import test from 'node:test';
import type { NetworkEntry } from 'atlas-pipeline/transport/model';
import { line, netOf, place } from '../../pipeline/test/transport-sample.ts';
import type { OpenView } from '../src/page/transport/view.ts';
import { openView } from '../src/page/views.ts';
import { en } from '../src/page/words/en.ts';

/** As much of a browser as the address needs. */
Object.assign(globalThis, { addEventListener: () => {} });
const { viewsOf } = await import('../src/page/transport/views.ts');

const sample = (part: Partial<NetworkEntry>) =>
  netOf({
    entry: { layers: {}, live: {}, capabilities: [], counts: { services: 1 }, timetables: [], ...part },
    places: [place('a', 0, 0), place('b', 1, 0)],
    lines: [line('one')],
    patterns: [{ id: 'one.1', lines: ['one'], calls: ['a', 'b'] }],
  });
const keysOf = (part: Partial<NetworkEntry>, more: Partial<OpenView> = {}) => {
  const net = sample(part);
  const view = { net, stop: net.place('a'), places: ['a'], status: {}, live: false, ...more } as unknown as OpenView;
  return viewsOf({ view, route: { network: 'net', stop: 'a', layer: 'around' } }, en).map(({ key }) => key);
};
const timetable = (part: object) =>
  [
    { id: 't', from: '2027-01-01', to: '2027-12-31', trips: 9, shards: 1, ...part },
  ] as unknown as NetworkEntry['timetables'];

test('a stop has a view for what the data can tell, and no other', () => {
  assert.deepEqual(keysOf({}), ['lines', 'around']);
  assert.deepEqual(keysOf({ timetables: timetable({}) }), ['board', 'lines', 'around']);
  assert.deepEqual(keysOf({ timetables: timetable({ only: ['b'] }) }), ['lines', 'around']);
  assert.deepEqual(keysOf({ timetables: timetable({ trips: 0 }) }), ['lines', 'around']);
  assert.deepEqual(keysOf({}, { live: true }), ['board', 'lines', 'around']);
  assert.deepEqual(keysOf({ capabilities: ['demand', 'facilities'] }), ['lines', 'around', 'inside', 'demand']);
});

test('the first view is the address of the stop itself, and a view that is not there opens the first', () => {
  const net = sample({});
  const route = { network: 'net', stop: 'a', day: '2027-01-02', layer: 'around' };
  const view = { net, stop: net.place('a'), places: ['a'], status: {}, live: false } as unknown as OpenView;
  const views = viewsOf({ view, route }, en);
  assert.deepEqual(
    views.map(({ to }) => to.layer),
    [undefined, 'around'],
  );
  assert.ok(views.every(({ to }) => to.stop === 'a' && to.day === '2027-01-02'));
  assert.equal(openView(views, route), 'around');
  assert.equal(openView(views, { layer: 'demand' }), 'lines');
  assert.equal(openView([], {}), '');
});

test('notices of an operator are a view that stands out while something is wrong', () => {
  const live = { status: { format: 'x', scheme: 'code' } } as unknown as NetworkEntry['live'];
  const statusOf = (notices: object[]) => {
    const net = sample({ live, capabilities: ['status'] });
    const view = {
      net,
      stop: net.place('a'),
      places: ['a'],
      status: { value: { updated: 1, notices } },
      live: false,
    } as unknown as OpenView;
    return viewsOf({ view, route: {} }, en).find(({ key }) => key === 'status');
  };
  assert.deepEqual([statusOf([])?.count, statusOf([])?.dot], [undefined, false]);
  const wrong = statusOf([{ kind: 'service' }, { kind: 'service', normal: true }, { kind: 'lift', place: 'b' }]);
  assert.deepEqual([wrong?.count, wrong?.dot], [1, true]);
});
