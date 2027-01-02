import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { MapCell, MapPoint, Viewport } from 'atlas-pipeline/formats';
import { called } from '../../pipeline/test/transport-sample.ts';
import { viewportReader } from '../src/search/viewport.ts';

const directory = {
  brands: [
    { id: 'tea', type: 'cafe', ...called('Tea', '茶'), domains: [], regions: ['hk'] },
    { id: 'inn', type: 'lodging', ...called('Inn', '旅店'), domains: [], regions: ['hk'] },
  ],
  stores: { tea: { hk: 1 } },
  hotels: { inn: { hk: 1 } },
  groups: { group: ['inn'] },
};
const view: Viewport = { west: 113, east: 115, north: 23, south: 21, zoom: 12 };
const landmark: MapCell = { id: '0000000000000001', layer: 'landmarks', west: 114, east: 114, north: 22, south: 22 };
const business: MapCell = { ...landmark, id: '0000000000000002', layer: 'businesses' };
const train: MapPoint = { id: 'hk-1', region: 'hk', type: 'metro', ...called('Central'), position: [114, 22] };
const signal = new AbortController().signal;
const reader = () => viewportReader(directory, 'https://example.org');
function serve(t: TestContext, files: Record<string, unknown>) {
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async ({ url }: Request) => {
    const key = new URL(url).pathname.split('/').at(-1)!.replace('.json', '');
    paths.push(key);
    return key in files ? Response.json(files[key]) : new Response(null, { status: 404 });
  });
  return paths;
}

test('a map asks only for visible cells, respects category and brand, and reuses files on a pan', async (t) => {
  const paths = serve(t, {
    index: [landmark, business, { ...business, id: '0000000000000003', west: -120, east: -118 }],
    [landmark.id]: [
      train,
      { ...train, id: 'clinic', type: 'hospital' },
      { ...train, id: 'school', type: 'university' },
      { ...train, near: true },
    ],
    [business.id]: [
      { ...train, id: 'cafe', type: 'store', brand: 'tea', ...called('North') },
      { ...train, id: 'hotel', type: 'hotel', brand: 'inn' },
      { ...train, id: 'south', type: 'hotel', brand: 'inn', position: [114, 20] },
      { ...train, id: 'macau', type: 'store', region: 'mo', brand: 'tea' },
    ],
  });
  const read = reader();
  assert.equal(await read({ ...view, zoom: 9 }, {}, signal), undefined);
  assert.deepEqual(await read(view, { id: 'constructor' }, signal), []);
  assert.equal(paths.length, 0);
  const ids = async (route: Parameters<typeof read>[1], zoom = 12) =>
    (await read({ ...view, zoom }, route, signal))?.map((p) => p.id);
  assert.deepEqual(await ids({}, 10), ['hk-1', 'clinic', 'school']);
  assert.deepEqual(paths, ['index', landmark.id]);
  assert.deepEqual(await ids({ kind: 'public', type: 'education' }), ['school']);
  assert.deepEqual(await ids({ station: 'hk-1' }), ['hk-1']);
  assert.deepEqual(await ids({ kind: 'travel', type: 'railway' }), ['hk-1']);
  assert.deepEqual(await ids({ place: 'hk', kind: 'food' }, 10), ['cafe']);
  assert.deepEqual(await ids({ id: 'group' }), ['hotel']);
  assert.deepEqual(await ids({ id: 'inn', hotel: 'hotel' }), ['hk-1', 'hotel']);
  assert.deepEqual(await ids({ place: 'hk' }), ['hk-1', 'clinic', 'school', 'cafe', 'hotel']);
  const [shop] = (await read({ ...view, west: 114 }, { id: 'tea', place: 'hk' }, signal))!;
  assert.deepEqual(shop.names, called('Tea · North', '茶 · North').names);
  assert.deepEqual(paths, ['index', landmark.id, business.id]);
});

test('both sides of the date line stay selectable in another world copy', async (t) => {
  const cells = [179, -179, 0].map((x, i) => ({ ...landmark, id: String(i).padStart(16, '0'), west: x, east: x }));
  const paths = serve(t, {
    index: cells,
    ...Object.fromEntries(cells.map((c) => [c.id, [{ ...train, position: [c.east, 22] }]])),
  });
  const read = reader();
  for (const [west, east] of [
    [178, -178],
    [178, 182],
    [-182, -178],
    [538, 542],
  ])
    assert.equal((await read({ ...view, west, east }, {}, signal))?.length, 2);
  assert.deepEqual(paths, ['index', cells[0].id, cells[1].id]);
});

test('a missing cell drops its index, so retry loads the replacement without mixing versions', async (t) => {
  const files: Record<string, unknown> = { index: [landmark] };
  const paths = serve(t, files);
  const read = reader();
  await assert.rejects(read(view, {}, signal));
  const fresh = { ...landmark, id: '0000000000000011' };
  files.index = [fresh];
  files[fresh.id] = [train];
  assert.deepEqual(await read(view, {}, signal), [train]);
  assert.deepEqual(paths, ['index', landmark.id, 'index', fresh.id]);
});

test('a cancelled viewport stops outstanding requests and does not poison the next view', async (t) => {
  const controller = new AbortController();
  let cancelled = false;
  const mock = t.mock.method(globalThis, 'fetch', async ({ signal }: Request) => {
    signal.addEventListener('abort', () => {
      cancelled = true;
    });
    controller.abort();
    return new Promise<Response>(() => {});
  });
  const read = reader();
  await assert.rejects(read(view, {}, controller.signal), { kind: 'cancelled' });
  assert.ok(cancelled);
  mock.mock.mockImplementation(async () => Response.json([]));
  assert.deepEqual(await read(view, {}, signal), []);
});

test('a view covering too many dense cells falls back before asking for them', async (t) => {
  const paths = serve(t, {
    index: Array.from({ length: 41 }, (_, i) => ({ ...landmark, id: String(i).padStart(16, '0') })),
  });
  assert.equal(await reader()(view, {}, signal), undefined);
  assert.deepEqual(paths, ['index']);
});

test('a slow cell does not hide the overlap, and a failed cell does not erase its neighbours', async (t) => {
  const extra = { ...business, id: '0000000000000003' };
  const late = Promise.withResolvers<Response>();
  const fresh = Promise.withResolvers<Response>();
  const arrived = Promise.withResolvers<void>();
  const batches: string[][] = [];
  const read = reader();
  const shop = { ...train, type: 'store', brand: 'tea', id: 'shop' };
  t.mock.method(globalThis, 'fetch', async ({ url }: Request) => {
    if (url.includes('index')) return Response.json([landmark, business, extra]);
    if (url.includes(landmark.id)) return Response.json([train]);
    if (url.includes(business.id)) return late.promise;
    return fresh.promise;
  });
  await read({ ...view, zoom: 10 }, {}, signal);
  const pending = read(view, {}, signal, (points) => {
    batches.push(points.map((p) => p.id));
    if (points.length === 2) arrived.resolve();
  });
  assert.deepEqual(batches, [['hk-1']]);
  fresh.resolve(Response.json([shop]));
  await arrived.promise;
  assert.deepEqual(batches.at(-1), ['hk-1', 'shop']);
  late.resolve(new Response(null, { status: 404 }));
  await assert.rejects(pending);
  assert.deepEqual(batches.at(-1), ['hk-1', 'shop']);
  assert.deepEqual(await read(view, { station: train.id }, signal), [train]);
});

test('only a bounded fringe is warmed after visible files, and offscreen rows never enter the results', async (t) => {
  const edge = [115.1, 115.2, 115.3, 115.6].map((west, i) => ({
    ...landmark,
    id: String(i + 3).padStart(16, '0'),
    west,
    east: west,
  }));
  const ready = Promise.withResolvers<void>();
  const paths: string[] = [];
  const read = reader();
  t.mock.method(globalThis, 'fetch', async ({ url }: Request) => {
    const key = new URL(url).pathname.split('/').at(-1)!.split('.')[0];
    paths.push(key);
    const cell = edge.find((c) => c.id === key);
    if (cell === edge[1]) ready.resolve();
    if (cell) return Response.json([{ ...train, id: key, position: [cell.west, 22] }]);
    return Response.json(key === 'index' ? [landmark, ...edge] : [train]);
  });
  assert.deepEqual(await read(view, {}, signal), [train]);
  await ready.promise;
  assert.deepEqual(paths, ['index', landmark.id, edge[0].id, edge[1].id]);
});

test('a constrained connection avoids speculation and uses at most two reads', async (t) => {
  Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true });
  t.after(() => {
    Reflect.deleteProperty(navigator, 'connection');
  });
  const cells = Array.from({ length: 5 }, (_, i) => ({ ...landmark, id: String(i).padStart(16, '0') }));
  const edge = { ...landmark, id: '0000000000000006', west: 115.1, east: 115.2 };
  let active = 0,
    high = 0,
    requests = 0;
  t.mock.method(globalThis, 'fetch', async ({ url }: Request) => {
    if (url.includes('index')) return Response.json([...cells, edge]);
    ++requests;
    high = Math.max(high, ++active);
    await new Promise<void>((resolve) => setImmediate(resolve));
    --active;
    return Response.json([train]);
  });
  assert.equal((await reader()(view, {}, signal))?.length, 5);
  assert.equal(high, 2);
  assert.equal(requests, 5);
});

test('an interrupted batch never delivers a late file into the next selection', async (t) => {
  const read = reader();
  const controller = new AbortController();
  const entered = Promise.withResolvers<void>();
  const late = Promise.withResolvers<Response>();
  const batches: MapPoint[][] = [];
  t.mock.method(globalThis, 'fetch', async ({ url }: Request) => {
    if (url.includes('index')) return Response.json([landmark, business]);
    if (url.includes(landmark.id)) return Response.json([train]);
    entered.resolve();
    return late.promise;
  });
  await read({ ...view, zoom: 11 }, {}, signal);
  const pending = read(view, {}, controller.signal, (points) => batches.push(points));
  await entered.promise;
  controller.abort();
  late.resolve(Response.json([{ ...train, id: 'stale' }]));
  await assert.rejects(pending);
  assert.deepEqual(batches, [[train]]);
  assert.deepEqual(await read(view, { place: 'tw', station: 'tw-1' }, signal), []);
});

test('panning into a pending fringe file reuses the download even after the previous view aborts', async (t) => {
  const edge = { ...landmark, id: '0000000000000003', west: 115.1, east: 115.2 };
  const started = Promise.withResolvers<void>();
  const held = Promise.withResolvers<Response>();
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async ({ url }: Request) => {
    if (url.includes('index')) return Response.json([landmark, edge]);
    if (url.includes(landmark.id)) return Response.json([train]);
    ++attempts;
    started.resolve();
    return held.promise;
  });
  const old = new AbortController();
  const read = reader();
  await read(view, {}, old.signal);
  await started.promise;
  old.abort();
  const next = read({ ...view, west: 115, east: 116 }, {}, signal);
  held.resolve(Response.json([{ ...train, position: [115.1, 22] }]));
  assert.equal((await next)?.length, 1);
  assert.equal(attempts, 1);
});

test('district queries do not warm adjacent files, and invalid IDs or payloads cannot fill the cache', async (t) => {
  const edge = { ...landmark, id: '0000000000000003', west: 115.1, east: 115.2 };
  const files: Record<string, unknown> = { index: [landmark, edge], [landmark.id]: [train] };
  const paths = serve(t, files);
  await reader()(view, { area: 'district' }, signal);
  assert.deepEqual(paths, ['index', landmark.id]);
  const read = reader();
  files.index = [{ ...landmark, id: 'invalid' }];
  await assert.rejects(read(view, {}, signal));
  assert.equal(paths.length, 3);
  files.index = [landmark];
  files[landmark.id] = [{ ...train, position: [null, 'bad'] }];
  await assert.rejects(read(view, {}, signal));
  files[landmark.id] = [train];
  assert.deepEqual(await read(view, {}, signal), [train]);
});
