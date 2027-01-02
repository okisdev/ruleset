import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import type { Position } from 'geojson';
import { nameError } from '../../pipeline/src/directory/validation.ts';
import { areaRegions, type AreaFile, type AreaFeature } from '../src/areas.ts';

const base = new URL('../public/areas/', import.meta.url);
const read = (region: string): AreaFile => JSON.parse(readFileSync(new URL(region + '.json', base), 'utf8'));

function contains({ geometry }: AreaFeature, [x, y]: Position) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.some((rings) => {
    let inside = false;
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) {
        const [a, b] = ring[i - 1];
        const [c, d] = ring[i];
        if (b > y !== d > y && x < a + ((c - a) * (y - b)) / (d - b)) inside = !inside;
      }
    }
    return inside;
  });
}

test('each published area has a stable identifier, a label inside its boundary and a usable camera frame', () => {
  assert.deepEqual(
    readdirSync(base)
      .filter((file) => file.endsWith('.json'))
      .sort(),
    Array.from(areaRegions, (region) => region + '.json').sort(),
  );
  const ids = new Set<string>();
  for (const region of areaRegions) {
    const file = read(region);
    assert.equal(file.type, 'FeatureCollection');
    assert.ok(file.features.length);
    for (const feature of file.features) {
      const { id, level, frame, center, subdivision } = feature.properties;
      assert.equal(feature.type, 'Feature');
      assert.equal(feature.properties.region, region);
      assert.match(id, new RegExp('^' + region + '-[a-z0-9-]+$'));
      assert.ok(!ids.has(id), id);
      ids.add(id);
      assert.equal(nameError(feature.properties), undefined, id);
      if (level === 'region' && subdivision) assert.equal(id, region + '-' + subdivision.toLowerCase());
      const [west, south, east, north] = frame;
      assert.ok(west < center[0] && east > center[0] && south < center[1] && north > center[1], id);
      assert.ok(contains(feature, center), id);
      if (level === 'district') assert.match(file.notice, /OpenStreetMap.*ODbL/);
      else assert.match(file.notice, /Natural Earth/);
    }
  }
});

for (const [region, city, count, relation, position] of [
  ['cn', 'shanghai', 16, 1278189, [121.3161, 31.196]],
  ['hk', 'hong-kong', 18, 2558879, [114.156, 22.282]],
  ['jp', 'tokyo', 23, 1758858, [139.6917, 35.6895]],
  ['tw', 'taipei', 12, 2881027, [121.5645, 25.0339]],
  ['us', 'new-york', 5, 2552485, [-73.9855, 40.758]],
] as const) {
  test(`the districts of ${city} name their city and resolve a known point`, () => {
    const { features } = read(region);
    const source = JSON.parse(readFileSync(new URL(`../../data/cities/${region}.json`, import.meta.url), 'utf8'));
    const districts = features.filter((f) => f.properties.level === 'district');
    assert.equal(districts.length, count);
    for (const { properties: area } of districts) {
      assert.equal(area.city, region + '-' + city);
      assert.equal(area.subdivision, source[city].subdivision);
      if (area.subdivision) {
        const parent = features.find(
          (f) => f.properties.level === 'region' && f.properties.subdivision === area.subdivision,
        );
        assert.ok(parent && contains(parent, area.center), area.id);
      }
    }
    const found = districts.filter((f) => contains(f, [...position]));
    assert.deepEqual(
      found.map((f) => f.properties.id),
      [`${region}-${city}-r${relation}`],
    );
  });
}
