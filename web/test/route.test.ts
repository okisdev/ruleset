import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import type { Route } from '../src/page/route.ts';

/** As much of a browser as the address needs. */
const entries: { url: string; state: unknown }[] = [];
const location = { pathname: '/', search: '' };
const go = (state: unknown, url: string) => {
  const [pathname, search] = url.split('?');
  Object.assign(location, { pathname, search: search ? `?${search}` : '' });
  return { url, state };
};
const history = {
  get state() {
    return entries.at(-1)?.state ?? null;
  },
  pushState: (state: unknown, _: string, url: string) => void entries.push(go(state, url)),
  replaceState: (state: unknown, _: string, url: string) => void entries.splice(-1, 1, go(state, url)),
};
for (const [name, value] of Object.entries({ location, history, addEventListener: () => {} }))
  Object.defineProperty(globalThis, name, { value, configurable: true });
const { hrefOf, markNow, push, replace, routeNow, within } = await import('../src/page/route.ts');
beforeEach(() => {
  entries.splice(0, entries.length, go(null, '/'));
});

test('an address holds the parts of a route in one order and reads back the same', () => {
  const route: Route = {
    day: '2027-01-02',
    at: '12:04',
    stop: 'hk-hok',
    network: 'hk-transit',
    line: 'hk-airport-express',
  };
  const href = hrefOf(route);
  assert.equal(href, '/?network=hk-transit&stop=hk-hok&line=hk-airport-express&at=12%3A04&day=2027-01-02');
  push(route);
  assert.deepEqual(routeNow(), route);
  const words: Route = { q: '香港 & 10+1?' };
  push(words);
  assert.deepEqual(routeNow(), words);
  assert.equal(hrefOf({}), '/');
  assert.equal(hrefOf({ place: '', id: undefined }), '/');
});

test('only the parts of a route are read from an address', () => {
  go(null, '/?network=sg-transit&utm_source=x&transit=sg&stop=&constructor=1');
  assert.deepEqual(routeNow(), { network: 'sg-transit' });
});

test('every part of an open network survives the address', () => {
  const route: Route = Object.fromEntries(
    'network stop to operator line pattern trip lines layer sort run exit spot at day'
      .split(' ')
      .map((part) => [part, part]),
  );
  push(route);
  assert.deepEqual(routeNow(), route);
});

test('another view of a network keeps its day and time and nothing else', () => {
  const route: Route = { network: 'cn-rail', day: '2027-01-02', at: '08:00', stop: 'cn-vnp', trip: 'G3', place: 'cn' };
  assert.deepEqual(within(route, { line: 'a' }), { network: 'cn-rail', day: '2027-01-02', at: '08:00', line: 'a' });
  assert.deepEqual(within(route, { trip: 'G1', day: undefined }), {
    network: 'cn-rail',
    day: undefined,
    at: '08:00',
    trip: 'G1',
  });
  assert.equal(hrefOf(within(route, { day: undefined, at: undefined })), '/?network=cn-rail');
});

test('the history gets an entry for each new page, and none for the one that is open', () => {
  push({ place: 'hk' });
  push({ place: 'hk' });
  assert.equal(entries.length, 2);
  push({ place: 'hk', id: 'mtr' }, { found: true });
  assert.deepEqual([entries.length, markNow()], [3, { found: true }]);
  replace({ place: 'jp' }, { at: 'brand mtr' });
  assert.deepEqual([entries.length, entries.at(-1)!.url, markNow()], [3, '/?place=jp', { at: 'brand mtr' }]);
  push({});
  assert.deepEqual([entries.at(-1)!.url, markNow()], ['/', {}]);
});
