import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Airport, PageDirectory, Station } from 'atlas-pipeline/formats';
import { airportsOf, citiesOf, locationsOf, pointKey, pointRoute, type MapPoint } from '../src/page/points.ts';

const base: MapPoint = { name: 'Central', id: '42', region: 'hk', type: 'metro', position: [114.16, 22.28] };

test('coincident places with a shared local ID remain individually selectable', () => {
  const points: MapPoint[] = [
    base,
    { ...base, type: 'railway' },
    { ...base, type: 'light-rail' },
    { ...base, type: 'hotel', brand: 'one' },
    { ...base, type: 'store', brand: 'one' },
    { ...base, type: 'store', brand: 'two' },
    { ...base, type: 'hospital' },
    { ...base, type: 'university' },
  ];
  const { features } = locationsOf(points);
  assert.equal(new Set(features.map((feature) => feature.properties?.code)).size, points.length);
  assert.deepEqual(
    features.map((f) => f.properties?.type),
    points.map((p) => p.type),
  );
  assert.deepEqual(
    features.map((f) => f.properties?.code),
    points.map(pointKey),
  );
  assert.deepEqual(points.map(pointRoute), [
    { place: 'hk', station: '42' },
    { place: 'hk', station: '42' },
    { place: 'hk', station: '42' },
    { place: 'hk', id: 'one', hotel: '42' },
    { place: 'hk', id: 'one', store: '42' },
    { place: 'hk', id: 'two', store: '42' },
    { place: 'hk', hospital: '42' },
    { place: 'hk', university: '42' },
  ]);
});

test('a place or a spot of a network opens there, whatever the directory calls it', () => {
  const network = 'hk-transit';
  for (const type of ['metro', 'bus', 'railway'] as const)
    assert.deepEqual(pointRoute({ ...base, type, network }), { network, stop: '42' });
  assert.deepEqual(pointRoute({ ...base, type: 'spot', network }), { network, spot: '42' });
});

test('a position known only to the city contributes neither a pin nor a cluster member', () => {
  const hospital: MapPoint = { ...base, type: 'hospital', near: true };
  assert.deepEqual(locationsOf([hospital]), locationsOf([]));
  assert.deepEqual(locationsOf([base, hospital]), locationsOf([base]));
});

test('city labels and nearby interchange stops carry stable directory identifiers in all three languages', () => {
  const page: PageDirectory = JSON.parse(readFileSync(new URL('../../dist/page.json', import.meta.url), 'utf8'));
  const { stations }: { stations: Station[] } = JSON.parse(
    readFileSync(new URL('../../dist/latest/catalog/stations/cn.json', import.meta.url), 'utf8'),
  );
  const shanghai = page.cities.find((city) => city.id === 'cn-shanghai')!;
  const [feature] = citiesOf([shanghai]).features;
  assert.equal(feature.properties?.code, shanghai.id);
  for (const key of ['name', 'zh', 'zhHant'] as const) assert.equal(feature.properties?.[key], shanghai[key]);
  const interchange = stations.filter(({ id }) => id === 'cn-aoh' || id === 'cn-q997669');
  assert.equal(interchange.length, 2);
  assert.deepEqual(
    new Set(locationsOf(interchange).features.map((f) => f.properties?.type)),
    new Set(['railway', 'metro']),
  );
  for (const station of interchange) assert.equal(pointRoute(station).station, station.id);
});

test('entrances, gates and facilities keep the source reference in a regional route', () => {
  for (const type of ['entrance', 'gate', 'facility'] as const) {
    assert.deepEqual(pointRoute({ ...base, id: 'osm-99', type }), { place: 'hk', access: 'osm-99' });
  }
});

test('an airport is on the map by its own ID and shows its code, which one without a code does not have', () => {
  const airport = (id: string, iata?: string) =>
    ({
      id,
      ...(iata ? { iata } : {}),
      name: id,
      zh: id,
      zhHant: id,
      type: 'large_airport',
      position: [1, 2],
    }) as unknown as Airport;
  const { features } = airportsOf([airport('hk-kai-tak'), airport('sg-changi', 'SIN')]);
  assert.deepEqual(
    features.map(({ properties }) => [properties?.code, properties?.iata]),
    [
      ['hk-kai-tak', undefined],
      ['sg-changi', 'SIN'],
    ],
  );
});
