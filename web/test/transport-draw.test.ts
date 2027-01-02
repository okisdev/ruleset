import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pattern, Point, Section } from 'atlas-pipeline/transport/model';
import type { Journey } from 'atlas-pipeline/transport/plan';
import { at, called, line, netOf, place } from '../../pipeline/test/transport-sample.ts';
import { openNetwork, sectionsOf } from '../src/transport/data.ts';
import {
  atHour,
  branchesOf,
  collect,
  drawHubs,
  drawJourney,
  drawOverview,
  drawStretches,
  drawTracks,
  drawTrip,
  drawVolume,
  drawWalks,
  frameAround,
  frameOf,
  hopsOf,
  inView,
  meets,
  pathBetween,
  sectionsIn,
  servicesShown,
  stretchesOf,
} from '../src/transport/draw.ts';
import { serveNetworks } from './published.ts';

type Feature = GeoJSON.Feature;
interface Drawn {
  line?: string;
  color?: string;
  offset?: number;
  sketch?: boolean;
  code?: string;
  rank?: number;
  title?: string;
}
const pathsIn = (features: Feature[]): (Drawn & { path: GeoJSON.Position[] })[] =>
  features.flatMap(({ geometry, properties }) =>
    geometry.type === 'LineString' ? [{ ...properties, path: geometry.coordinates }] : [],
  );
const pinsIn = (features: Feature[]): (Drawn & { position: GeoJSON.Position })[] =>
  features.flatMap(({ geometry, properties }) =>
    geometry.type === 'Point' ? [{ ...properties, position: geometry.coordinates }] : [],
  );

const red = line('red', { color: '#ff0000' });
const blue = line('blue', { mode: 'bus' });
const track = line('track', { role: 'infrastructure', mode: 'rail', color: '#00ff00', places: ['a', 'b', 'c'] });
const through = line('through', { role: 'corridor', over: ['red', 'blue'], places: ['a', 'c'] });
const there: Pattern = { id: 'red.1', lines: ['red'], calls: ['a', 'b', 'c', 'd'], path: [0, 1, null] };
const back: Pattern = { id: 'red.2', lines: ['red'], calls: ['d', 'c', 'b', 'a'] };
const branch: Pattern = { id: 'red.3', lines: ['red'], calls: ['a', 'b', 'e'] };
const bus: Pattern = { id: 'blue.1', lines: ['blue'], calls: ['b', 'e'], color: '#0000ff' };
const net = netOf({
  places: [
    place('whole', 1, 0, { kind: 'complex', ...called('Central Railway Station') }),
    place('a', 0),
    place('b', 1, 0, { parent: 'whole', codes: ['R2', 'B1'].map((value) => ({ scheme: 'sign', value })) }),
    place('c', 2),
    place('d', 3),
    place('e', 1, 1),
    place('lost', 0, 0, { position: undefined }),
  ],
  lines: [red, blue, track, through],
  patterns: [there, back, branch, bus],
});
const sections = new Map<number, Section>([
  [0, { from: 'a', to: 'b', lines: ['red'], path: [at(0), at(0.5, 0.2), at(1)] }],
  [1, { from: 'c', to: 'b', lines: ['red'], path: [at(2), at(1.5, 0.2), at(1)] }],
]);

test('a section is drawn in the direction of travel, and an unknown one is none', () => {
  const hop = hopsOf(there);
  assert.deepEqual([hop('a', 'b'), hop('b', 'a'), hop('c', 'd'), hop('a', 'c')], [0, 0, undefined, undefined]);
  const loop = hopsOf({ id: 'loop', lines: [], calls: ['a', 'b', 'a'], path: [7, 8] });
  assert.deepEqual([loop('a', 'b'), loop('b', 'a')], [7, 8]);
  assert.deepEqual(pathBetween(sections, 1, 'b'), [at(1), at(1.5, 0.2), at(2)]);
  assert.deepEqual(pathBetween(sections, 1, 'c'), sections.get(1)!.path);
  assert.deepEqual([pathBetween(sections, 9, 'a'), pathBetween(sections, undefined, 'a')], [undefined, undefined]);
  assert.deepEqual(
    sectionsIn([
      { pattern: there, calls: ['b', 'c', 'd'] },
      { pattern: back, calls: back.calls },
    ]),
    [1],
  );
});

test('a line follows its track and is a sketch where nobody knows the track', () => {
  const drawn = drawStretches(net, [{ line: red, pattern: there, calls: there.calls }], sections, 'zh-Hant');
  assert.deepEqual(pathsIn(drawn), [
    {
      line: 'red',
      color: '#ff0000',
      offset: 0,
      sketch: false,
      path: [at(0), at(0.5, 0.2), at(1), at(1), at(1.5, 0.2), at(2)],
    },
    { line: 'red', color: '#ff0000', offset: 0, sketch: true, path: [at(2), at(3)] },
  ]);
  const pins = pinsIn(drawn);
  assert.deepEqual(
    pins.map(({ code, rank, title }) => [code, rank, title]),
    [
      ['a', 0, '某站'],
      ['b', 1, '某站'],
      ['c', 2, '某站'],
      ['d', 0, '某站'],
    ],
  );
});

test('lines to compare lie side by side in their own colors', () => {
  const stretches = [red, blue].map((service) => ({ line: service, calls: ['a', 'b'] }));
  const [first, second] = pathsIn(drawStretches(net, stretches, sections, 'en', true));
  assert.deepEqual([first.offset, second.offset], [-1.5, 1.5]);
  assert.equal(first.color, '#ff0000');
  assert.ok(/^#[0-9a-f]{6}$/.test(second.color!) && second.color !== first.color);
  const [own] = pathsIn(drawStretches(net, [{ line: blue, pattern: bus, calls: bus.calls }], sections, 'en'));
  assert.equal(own.color, '#0000ff');
});

test('a place that nobody can put on the map breaks the line', () => {
  const draw = (...calls: string[]) =>
    pathsIn(drawStretches(net, [{ line: red, calls }], sections, 'en')).map(({ path }) => path);
  assert.deepEqual(draw('a', 'lost', 'c'), []);
  assert.deepEqual(draw('a', 'b', 'lost'), [[at(0), at(1)]]);
  assert.deepEqual(draw('a', 'b', 'lost', 'c', 'd'), [
    [at(0), at(1)],
    [at(2), at(3)],
  ]);
});

test('a journey has its rides in the colors of their lines and its walks in none', () => {
  const walk = { kind: 'walk' as const, metres: 1100, seconds: 900, from: 'c', to: 'e' };
  const ride = { line: 'red', pattern: there.id, calls: ['a', 'b', 'c'], index: 0, seconds: 300, kilometers: 2 };
  const journey: Journey = {
    legs: [{ ...ride, basis: 'interval' }, walk, { ...walk, to: 'lost' }],
    seconds: 1200,
    walking: 900,
    rides: 1,
  };
  assert.deepEqual(stretchesOf(net, journey), [{ line: red, pattern: there, calls: ['a', 'b', 'c'] }]);
  const paths = pathsIn(drawJourney(net, journey, sections, 'en'));
  assert.deepEqual(
    paths.map(({ line: id, sketch, path }) => [id, sketch, path.length]),
    [
      ['', true, 2],
      ['red', false, 6],
    ],
  );
});

test('a trip leaves out the parts whose track is unknown', () => {
  const { features } = drawTrip(net, { ...there, calls: ['a', 'b', 'lost', 'd'], path: [0, null, 9] }, sections, 'en');
  assert.deepEqual(
    pathsIn(features).map(({ path }) => path),
    [sections.get(0)!.path],
  );
  assert.deepEqual(
    pinsIn(features).map(({ code, rank }) => [code, rank]),
    [
      ['a', 0],
      ['b', 1],
      ['d', 0],
    ],
  );
});

test('the picture from afar and the tracks close by show the same lines', () => {
  const only = (id: string) => (shown: string) => shown === id;
  const overview: Parameters<typeof drawOverview>[0] = [
    ['red', '#ff0000', 'metro', [[at(0), at(1)]]],
    ['track', undefined, 'rail', [[at(0), at(2)]]],
  ] as never;
  assert.deepEqual(
    drawOverview(overview, () => true).map(({ properties }) => properties),
    [
      { line: 'red', kind: 'intercity', color: '#ff0000' },
      { line: 'track', kind: 'rail' },
    ],
  );
  assert.deepEqual(
    drawOverview(overview, (_, mode) => mode === 'rail').map(({ properties }) => properties?.line),
    ['track'],
  );
  const tracks = [
    { id: 1, mode: 'metro', lines: ['red', 'track'], path: [at(0), at(1)] },
    { id: 2, mode: 'rail', lines: [], path: [at(1), at(2)], use: 'yard' },
  ] as unknown as Parameters<typeof drawTracks>[1];
  assert.deepEqual(
    drawTracks(net, tracks).map(({ properties }) => properties),
    [
      { line: 'red', kind: 'intercity', service: false, color: '#ff0000' },
      { line: '', kind: 'rail', service: true },
    ],
  );
  assert.deepEqual(
    drawTracks(net, tracks, only('track')).map(({ properties }) => properties),
    [{ line: 'track', kind: 'intercity', service: false, color: '#00ff00' }],
  );
});

test('a hub counts the lines of all its stations once, and no corridor', () => {
  const hubs = drawHubs(net, () => true, 'en', false).map(({ properties }) => properties);
  assert.deepEqual(
    hubs.map((hub) => [hub?.code, hub?.rank]),
    [
      ['whole', -3],
      ['a', -2],
      ['c', -2],
      ['e', -2],
    ],
  );
  assert.equal(hubs[0]?.title, 'Central');
  const alone = drawHubs(net, (id) => id === 'blue', 'en', true).map(({ properties }) => properties?.code);
  assert.deepEqual(new Set(alone), new Set(['e', 'whole']));
});

test('passengers are counted by hour for both kinds of day, and an empty place has no circle', () => {
  const bins = Array.from({ length: 48 }, (_, i) => i);
  assert.deepEqual(atHour({ month: '2026-10', places: { a: bins, b: bins.map(() => 0) } }, 8), [
    ['a', 33],
    ['b', 0],
  ]);
  const counts: [string, number][] = [
    ['a', 33],
    ['b', 0],
    ['lost', 5],
    ['nobody', 5],
  ];
  const drawn = drawVolume(net, counts, 'en');
  assert.deepEqual(
    drawn.map(({ properties }) => [properties?.code, properties?.count]),
    [['a', 33]],
  );
});

test('a frame holds everything that is drawn, and nothing has none', () => {
  assert.equal(frameOf([[], []]), undefined);
  assert.equal(frameAround(collect([])), undefined);
  const shape = (geometry: GeoJSON.Geometry): Feature => ({ type: 'Feature', properties: {}, geometry });
  const all = collect([
    shape({ type: 'Point', coordinates: [1, 9] }),
    shape({
      type: 'LineString',
      coordinates: [
        [-2, 3],
        [0, 4],
      ],
    }),
    shape({
      type: 'MultiLineString',
      coordinates: [
        [
          [0, 0],
          [5, 1],
        ],
      ],
    }),
  ]);
  assert.deepEqual(frameAround(all), [-2, 0, 5, 9]);
  const view = { west: 0, south: 0, east: 2, north: 2, zoom: 10 };
  assert.deepEqual([inView([1, 1], view), inView([3, 1], view), inView([1, -1], view)], [true, false, false]);
  assert.deepEqual(
    [meets([1, 1, 5, 5], view), meets([3, 0, 5, 1], view), meets([0, 3, 1, 5], view)],
    [true, false, false],
  );
});

test('the branches of a line are the patterns that add a stretch to the longest one', () => {
  assert.deepEqual(
    branchesOf(net, 'red').map(({ id }) => id),
    ['red.1', 'red.3'],
  );
  assert.deepEqual(branchesOf(net, 'nothing'), []);
});

test('every track of Hong Kong joins its stations, on both branches of a line too', async () => {
  serveNetworks();
  const city = await openNetwork('hk-transit');
  const ends = branchesOf(city, 'hk-east-rail-line').flatMap(({ calls }) => [calls[0], calls.at(-1)]);
  assert.deepEqual(new Set(ends), new Set(['hk-adm', 'hk-low', 'hk-lmc']));
  const found = await sectionsOf(
    'hk-transit',
    city.patterns.flatMap(({ path = [] }) => path.filter((n) => n !== null)),
  );
  assert.equal(found.size, city.entry.counts.sections);
  for (const { from, to, path } of found.values())
    for (const [id, [x, y]] of [
      [from, path[0]],
      [to, path.at(-1)!],
    ] as [string, Point][]) {
      const [u, v] = city.place(id)!.position!;
      assert.ok(Math.hypot(u - x, v - y) < 0.003, `${from} ${to}`);
    }
  for (const end of ['hk-low', 'hk-lmc']) {
    const pattern = city.patternsOf('hk-east-rail-line').find(({ calls }) => calls.at(-1) === end)!;
    const number = hopsOf(pattern)('hk-shs', end);
    assert.ok(pathBetween(found, number, 'hk-shs')!.length > 4, end);
  }
});

test('the map leaves out buses and lines that do not run at present until they are asked for', () => {
  const net = netOf({
    places: [place('a', 0), place('b', 1)],
    lines: [
      line('metro', { mode: 'metro' }),
      line('bus', { mode: 'bus' }),
      line('ferry', { mode: 'ferry', suspended: true }),
      line('track', { mode: 'metro', role: 'infrastructure' }),
    ],
    patterns: [],
  });
  const ids = (mode?: Parameters<typeof servicesShown>[1]) => servicesShown(net, mode).map(({ id }) => id);
  assert.deepEqual(ids(), ['metro']);
  assert.deepEqual(ids('bus'), ['bus']);
  assert.deepEqual(ids('ferry'), []);
});

test('a walk is a line to its other end, which says how far it is', () => {
  const net = netOf({ places: [place('a', 0), place('b', 1), place('lost', 0, 0, { position: undefined })] });
  const walks = ['b', 'lost', 'nobody'].map((to) => ({ from: 'a', to, metres: 120 }));
  const drawn = drawWalks(net, walks, 'zh-Hant', (metres) => `${metres} m`);
  assert.deepEqual(
    pathsIn(drawn).map(({ path, sketch }) => [path, sketch]),
    [[[at(0), at(1)], true]],
  );
  assert.deepEqual(
    pinsIn(drawn).map(({ code, title, position }) => [code, title, position]),
    [['b', '某站 120 m', at(1)]],
  );
});
