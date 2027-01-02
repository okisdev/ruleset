import assert from 'node:assert/strict';
import test from 'node:test';
import type { MapCell, MapPoint, Station } from '../src/formats.ts';
import { mapFiles } from '../src/publish/map.ts';
import { called } from './transport-sample.ts';

const source = {
  stations: { all: [] as Station[], places: new Map() },
  hotels: new Map([
    [
      'inn',
      [{ id: 'h1', ...called('Bay Hotel'), region: 'hk', city: 'Hong Kong', position: [114, 22] as [number, number] }],
    ],
  ]),
  organizations: {
    hospitals: {
      all: [
        {
          id: 'clinic',
          region: 'hk',
          place: 'Hong Kong',
          ...called('Clinic'),
          position: [114, 22] as [number, number],
          near: true as const,
        },
      ],
      places: new Map(),
    },
    universities: { all: [], places: new Map() },
  },
};

test('a dense city splits into bounded cells, retaining even coincident records exactly once', () => {
  const all = Array.from({ length: 5000 }, (_, i): Station => ({
    id: 'hk-' + i,
    region: 'hk',
    position: [114, 22 + (i % 5) / 10],
    type: 'metro',
    ...called('Metro', '地铁', '地鐵'),
  }));
  const files = mapFiles({ ...source, stations: { all, places: new Map() } }, new Map());
  const cells: MapCell[] = JSON.parse(files.get('catalog/map/index.json')!);
  const ids = cells.flatMap((cell) => {
    const data = files.get('catalog/map/' + cell.id + '.json')!;
    const rows: MapPoint[] = JSON.parse(data);
    assert.ok(rows.length <= 2048);
    for (const {
      position: [x, y],
    } of rows)
      assert.ok(x >= cell.west && x <= cell.east && y >= cell.south && y <= cell.north);
    return rows.map((row) => row.id);
  });
  assert.deepEqual(ids.sort(), [...all.map((station) => station.id), 'h1'].sort());
  assert.equal(cells.filter((c) => c.layer === 'businesses').length, 1);
});

test('the map index excludes city-only estimates and refuses a corrupt store coordinate', () => {
  const files = mapFiles(source, new Map());
  assert.ok(![...files.values()].join('').includes('clinic'));
  const invalid = new Map([['store', new Map([['hk', [{ id: 'x', position: [22, 114] as [number, number] }]]])]]);
  assert.throws(() => mapFiles(source, invalid), /Invalid store position/);
});
