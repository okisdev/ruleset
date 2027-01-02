import assert from 'node:assert/strict';
import test from 'node:test';
import type { PageCity } from 'atlas-pipeline/formats';
import { called } from '../../pipeline/test/transport-sample.ts';
import type { Area, AreaFile } from '../src/areas.ts';
import { areasAt, areasForMap, citiesIn, inArea, readAreas, regionOf } from '../src/page/area-map.ts';
import { en } from '../src/page/words/en.ts';
import { zhHans } from '../src/page/words/zh-hans.ts';
import { zhHant } from '../src/page/words/zh-hant.ts';

const state: Area = {
  id: 'us-ny',
  region: 'us',
  subdivision: 'NY',
  level: 'region',
  ...called('New York', '纽约州', '紐約州'),
  frame: [-80, 40, -72, 45],
  center: [-75, 43],
};
const district: Area = {
  ...state,
  id: 'us-new-york-manhattan',
  city: 'us-new-york',
  level: 'district',
  ...called('Manhattan', '曼哈顿', '曼克頓'),
};
const ny: PageCity = {
  id: 'us-new-york',
  region: 'us',
  ...called('New York', '纽约', '紐約'),
  subdivision: 'NY',
  position: [-74, 40.7],
};
const file = (...rows: Area[]): AreaFile => ({
  type: 'FeatureCollection',
  notice: 'sample',
  features: rows.map((properties) => ({
    type: 'Feature',
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-80, 40],
          [-72, 40],
          [-72, 45],
          [-80, 45],
          [-80, 40],
        ],
      ],
    },
  })),
});

test('a city joins its parent only by territory and subdivision, a district only by its listed city', () => {
  const other = { ...ny, id: 'us-buffalo', ...called('Buffalo') };
  const abroad = { ...ny, id: 'ca-example', region: 'ca' };
  const unassigned = { ...ny, id: 'us-example', subdivision: undefined };
  const cities = [ny, other, abroad, unassigned];
  assert.deepEqual(citiesIn(state, cities), [ny, other]);
  assert.deepEqual(citiesIn(district, cities), [ny]);
  assert.deepEqual(citiesIn({ ...state, subdivision: undefined }, cities), []);
  const data = file(district, state);
  assert.equal(regionOf(ny, data), state);
  assert.equal(regionOf(abroad, data), undefined);
  assert.equal(regionOf(unassigned, data), undefined);
  assert.deepEqual(areasAt(data), [state]);
  assert.deepEqual(areasAt(data, ny.id), [district]);
  assert.deepEqual(areasAt(data, other.id), []);
  assert.deepEqual(areasAt(file(district)), [district]);
});

test('a single label uses the reviewed center and names, even for an area with several parts', () => {
  const areas = file(state);
  areas.features[0].geometry = {
    type: 'MultiPolygon',
    coordinates: [
      [
        [
          [-80, 40],
          [-72, 40],
          [-72, 45],
          [-80, 45],
          [-80, 40],
        ],
      ],
    ],
  };
  const [shape, name] = areasForMap(areas, en).features;
  assert.equal(shape.geometry, areas.features[0].geometry);
  assert.deepEqual(name.geometry, { type: 'Point', coordinates: state.center });
  assert.equal(name.properties?.id, shape.properties?.id);
  assert.deepEqual(
    [en, zhHans, zhHant].map((words) => areasForMap(areas, words).features[1].properties?.title),
    ['New York', '纽约州', '紐約州'],
  );
  assert.deepEqual(areasForMap(undefined, en).features, []);
});

test('unsupported area requests stay local and a failed shard can be requested again', async (t) => {
  const origin = 'https://example.org';
  Object.defineProperty(globalThis, 'location', { value: { origin }, configurable: true });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'location');
  });
  const responses = [
    new Response(null, { status: 503 }),
    Response.json(file({ ...state, region: 'fr' })),
    Response.json(file({ ...state, names: { ...state.names, en: '' } })),
    Response.json(file(state)),
  ];
  const mock = t.mock.method(globalThis, 'fetch', async (req: Request) => {
    assert.equal(req.url, origin + '/areas/us.json');
    return responses.shift()!;
  });
  await assert.rejects(readAreas('../us'), /Unknown area/);
  assert.equal(mock.mock.callCount(), 0);
  await assert.rejects(readAreas('us'), { kind: 'unavailable' });
  await assert.rejects(readAreas('us'), /Invalid area/);
  await assert.rejects(readAreas('us'), /Invalid area/);
  assert.deepEqual(await readAreas('us'), file(state));
  assert.equal(mock.mock.callCount(), 4);
});

test('district results respect holes and separate islands inside a shared frame', () => {
  const area = file(district).features[0];
  const ring = (left: number, bottom: number, size: number) => [
    [left, bottom],
    [left + size, bottom],
    [left + size, bottom + size],
    [left, bottom + size],
    [left, bottom],
  ];
  area.geometry = { type: 'MultiPolygon', coordinates: [[ring(-80, 40, 4), ring(-79, 41, 1)], [ring(-74, 40, 1)]] };
  assert.ok(inArea(area, [-79.5, 40.5]));
  assert.ok(inArea(area, [-73.5, 40.5]));
  for (const lon of [-81, -78.5, -75]) assert.equal(inArea(area, [lon, 41.5]), false);
});
