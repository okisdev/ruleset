import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Station } from 'atlas-pipeline/formats';
import { pairError } from '../../pipeline/src/directory/validation.ts';
import { accessBounds, readAccess, type AccessFile } from '../src/access.ts';

const load = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));

test('access points stay inside their coverage and link to real stations or airports', () => {
  const ids = new Set<string>();
  const { airports } = load('../../dist/latest/catalog/airports.json');
  for (const [region, [west, south, east, north]] of Object.entries(accessBounds)) {
    const { stations }: { stations: Station[] } = load(`../../dist/latest/catalog/stations/${region}.json`);
    const { points, notice }: AccessFile = load(`../public/access/${region}.json`);
    assert.match(notice, /OpenStreetMap contributors.*ODbL/);
    assert.ok(points.some((p) => p.station));
    assert.ok(points.some((p) => p.kind === 'gate'));
    assert.ok(points.some((p) => p.kind === 'facility' && p.terminal));
    for (const p of points) {
      assert.match(p.id, /^osm-\d+$/);
      assert.ok(!ids.has(p.id));
      ids.add(p.id);
      assert.equal(p.source, 'https://www.openstreetmap.org/node/' + p.id.slice(4));
      const [x, y] = p.position;
      assert.ok(x >= west && x <= east && y >= south && y <= north, p.id);
      assert.ok(p.names.en);
      assert.equal(pairError(p.names), undefined, p.id);
      if (p.kind === 'entrance') {
        assert.ok(!p.airport && !p.terminal);
        if (p.station) {
          const parent = stations.find((s) => s.id === p.station);
          assert.ok(parent, p.id);
          const [lon, lat] = parent.position;
          assert.ok(Math.hypot((x - lon) * Math.cos((y * Math.PI) / 180), y - lat) < 0.01, p.id);
        }
      } else {
        assert.ok(
          airports.some((a: { id: string; region: string }) => a.id === p.airport && a.region === region),
          p.id,
        );
        if (p.kind === 'gate') assert.ok(p.ref);
        if (p.kind === 'facility') assert.ok(p.terminal);
      }
    }
  }
});

test('regional reads are bounded, reject malformed files and retry after a failure', async (t) => {
  const origin = 'https://atlas.harisfox.com';
  Object.defineProperty(globalThis, 'location', { value: { origin }, configurable: true });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'location');
  });
  const pending = [
    new Response(null, { status: 503 }),
    Response.json({ notice: 'OSM', points: [{}] }),
    new Response(new Uint8Array(2 * 1024 * 1024 + 1)),
    Response.json({ notice: 'OSM', points: [] }),
  ];
  const mock = t.mock.method(globalThis, 'fetch', async (req: Request) => {
    assert.equal(req.url, origin + '/access/hk.json');
    assert.equal(req.redirect, 'manual');
    return pending.shift()!;
  });
  for (const region of ['constructor', '../hk', 'ca']) assert.deepEqual((await readAccess(region)).points, []);
  assert.equal(mock.mock.callCount(), 0);
  await assert.rejects(readAccess('hk'), { kind: 'unavailable' });
  await assert.rejects(readAccess('hk'), /Invalid access data/);
  await assert.rejects(readAccess('hk'), { kind: 'too_large' });
  assert.deepEqual(await readAccess('hk'), { notice: 'OSM', points: [] });
  assert.equal(mock.mock.callCount(), 4);
});

test('Hong Kong street entrances resolve to an unambiguous MTR stop and keep the exit code', () => {
  const { points }: AccessFile = load('../public/access/hk.json');
  for (const [id, ref] of [
    ['osm-6132030464', 'B3'],
    ['osm-6132030465', 'B2'],
    ['osm-8821676012', 'A'],
  ]) {
    const p = points.find((point) => point.id === id);
    assert.equal(p?.station, 'hk-suw');
    assert.equal(p?.ref, ref);
  }
  assert.ok(points.some((p) => p.kind === 'entrance' && !p.station));
});
