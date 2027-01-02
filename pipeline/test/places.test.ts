import assert from 'node:assert/strict';
import test from 'node:test';
import { cityReader, placeFiles, type RawPlace, rawChunks } from '../src/networks/places.ts';
import { cellsOf, newest, placeReader } from '../src/refresh/places.ts';
import { subdivisionReader } from '../src/refresh/subdivisions.ts';

const taipei: RawPlace = ['tw', 'TPE', 'Taipei', 121.56, 25.05];
const osaka: RawPlace = ['jp', '27', 'Osaka', 135.5, 34.69];
const range = (family: 4 | 6, first: bigint, last: bigint, place?: RawPlace) => ({ family, first, last, place });

test('stretches join, and a gap has no place', () => {
  assert.deepEqual(
    [
      ...rawChunks([
        range(4, 256n, 511n, taipei),
        range(4, 512n, 767n, taipei),
        range(4, 1024n, 1279n, osaka),
        range(6, 0n, 1n),
      ]),
    ],
    [
      {
        family: 4,
        places: [taipei, osaka],
        rows: [
          ['0', null],
          ['000001', 0],
          ['000003', null],
          ['000004', 1],
        ],
      },
      { family: 6, places: [], rows: [['0', null]] },
    ],
  );
});

test('a table that overlaps or puts IPv6 first is refused', () => {
  assert.throws(() => [...rawChunks([range(4, 0n, 9n), range(4, 9n, 12n)])], /overlap/);
  assert.throws(() => [...rawChunks([range(6, 0n, 9n), range(4, 0n, 12n)])], /IPv4 come first/);
});

test('each chunk starts with the place it was cut in', () => {
  const ranges = Array.from({ length: 7000 }, (_, index) =>
    range(4, BigInt(index), BigInt(index), index % 2 ? taipei : osaka),
  );
  const chunks = [...rawChunks(ranges)];
  assert.deepEqual(
    chunks.map(({ rows }) => rows.length),
    [3000, 3000, 1000],
  );
  assert.deepEqual(
    chunks.map(({ places, rows }) => places[rows[0][1]!]),
    [osaka, osaka, osaka],
  );
  const index = JSON.parse(
    placeFiles(chunks.map((chunk) => JSON.stringify(chunk)).join('\n'), []).get('places/index.json')!,
  );
  assert.deepEqual([index[4].length, index[6].length], [3, 0]);
  assert.match(index.notice, /DB-IP/);
});

test('a place is a city by its name or by being inside it, and never the nearest large one', () => {
  const at = cityReader([
    { id: 'kr-ansan', region: 'kr', names: { en: 'Ansan' }, position: [126.84, 37.33] },
    { id: 'hk-hong-kong', region: 'hk', names: { en: 'Hong Kong' }, position: [114.1831, 22.3069] },
    { id: 'fj-labasa', region: 'fj', names: { en: 'Labasa' }, position: [179.9, -16.4] },
  ]);
  assert.equal(at('kr', 'Anyang-si (Deokcheon-ro)', [126.936, 37.3881]), undefined);
  assert.equal(at('kr', 'Ansan (Danwon)', [126.74, 37.3]), 'kr-ansan');
  assert.equal(at('hk', 'Central', [114.16, 22.2836]), 'hk-hong-kong');
  assert.equal(at('cn', 'Central', [114.16, 22.2836]), undefined);
  assert.equal(at('fj', 'Labasa', [-179.9, -16.4]), 'fj-labasa');
});

const square = (iso: string, name: string, west: number) => ({
  properties: { iso_3166_2: iso, name },
  geometry: {
    type: 'Polygon' as const,
    coordinates: [
      [
        [west, 0],
        [west + 1, 0],
        [west + 1, 1],
        [west, 1],
        [west, 0],
      ] as [number, number][],
    ],
  },
});

test('a subdivision goes by the point, and off its coast by its name', () => {
  const at = subdivisionReader([
    square('AU-QLD', 'Queensland', 10),
    square('AU-NSW', 'New South Wales', 11),
    square('-99-X01~', 'Disputed', 12),
  ]);
  assert.equal(at('au', [10.5, 0.5]), 'QLD');
  assert.equal(at('au', [11.5, 0.5], 'Queensland'), 'NSW');
  assert.equal(at('au', [20, 0.5], 'New south wales'), 'NSW');
  assert.equal(at('au', [20, 0.5]), undefined);
  assert.equal(at('nz', [10.5, 0.5]), undefined);
});

test('a line of the source becomes a range with a place', () => {
  assert.deepEqual(cellsOf('1,"a, ""b""",,c'), ['1', 'a, "b"', '', 'c']);
  const read = placeReader(() => 'QLD');
  assert.deepEqual(read('1.0.0.0,1.0.0.255,OC,AU,Queensland,"South Brisbane",-27.4767,153.017'), {
    family: 4,
    first: 1n << 24n,
    last: (1n << 24n) + 255n,
    place: ['au', 'QLD', 'South Brisbane', 153.017, -27.4767],
  });
  assert.equal(read('0.0.0.0,0.255.255.255,ZZ,ZZ,,,0,0').place, undefined);
  for (const line of [
    '<html>',
    '1.0.0.9,1.0.0.1,OC,AU,Q,X,1,2',
    '1.0.0.0,1.0.0.1,OC,AU,Q,X,north,2',
    '1.0.0.0,1.0.0.1,OC,AU,Q,X,1,2,3',
  ])
    assert.throws(() => read(line), /Not a range/, line);
});

test('only a missing release falls back to the previous month', async (t) => {
  const requests: string[] = [];
  const mock = t.mock.method(globalThis, 'fetch', async (input: Request) => {
    requests.push(input.url);
    return requests.length === 1 ? new Response(null, { status: 404 }) : new Response('older');
  });
  const found = await newest();
  assert.equal(found.content.toString(), 'older');
  assert.equal(requests.length, 2);
  assert.notEqual(requests[0], requests[1]);
  assert.ok(requests[1].includes(found.month));
  mock.mock.mockImplementation(async () => new Response('HTTP 404', { status: 503 }));
  await assert.rejects(newest(), { kind: 'unavailable' });
  assert.equal(mock.mock.callCount(), 3);
});
