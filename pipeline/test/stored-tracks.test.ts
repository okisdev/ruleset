import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { kilometers } from '../src/distance.ts';
import { inside } from '../src/transport/geometry.ts';
import { networkIds, readNetwork, readRelease, type Stored } from '../src/transport/store.ts';

const networks: Stored[] = [];
before(async () => {
  for (const id of networkIds()) if (readRelease(id)?.counts.tracks) networks.push(await readNetwork(id));
});

test('every track is in one file, inside its frame and under lines of its network', () => {
  assert.ok(networks.length);
  for (const { manifest, lines, tracks } of networks) {
    const known = new Set(lines.map(({ id }) => id));
    const seen = new Set<number>();
    for (const { file, frame, total } of tracks!.cells) {
      const rows = tracks!.read(file);
      assert.equal(rows.length, total, `${manifest.id} ${file}`);
      const wrong = rows.filter(
        ({ id, lines: on, path }) =>
          seen.has(id) ||
          path.length < 2 ||
          !on.every((line) => known.has(line)) ||
          !path.every((at) => inside(frame, at)),
      );
      assert.deepEqual(wrong.slice(0, 3), [], `${manifest.id} ${file}`);
      for (const { id } of rows) seen.add(id);
    }
  }
});

test('most Chinese trains have track between all their calls, and none is faster than its track is long', () => {
  const { paths, patterns, timetables } = networks.find(({ manifest }) => manifest.id === 'cn-rail')!;
  const lengths = paths!.sections.map(({ path }) =>
    path.slice(1).reduce((sum, at, i) => sum + kilometers(at, path[i]), 0),
  );
  const callsOf = new Map(patterns.map(({ id, calls }) => [id, calls.length]));
  for (const { id, trips, profiles } of timetables) {
    let [whole, steps, missing] = [0, 0, 0];
    for (const [, pattern, , profile] of trips) {
      const path = paths!.patterns[pattern] ?? Array.from({ length: callsOf.get(pattern)! - 1 }, () => null);
      const gaps = path.filter((at) => at === null).length;
      [whole, steps, missing] = [whole + (gaps ? 0 : 1), steps + path.length, missing + gaps];
      for (const [i, at] of path.entries()) {
        if (at === null) continue;
        const hours = (profiles[profile][2 * i + 2] - profiles[profile][2 * i + 1]) / 3600;
        assert.ok(
          lengths[at] > 0 && lengths[at] <= hours * 401,
          `${id} ${pattern} ${i}: ${lengths[at]} km in ${hours} h`,
        );
      }
    }
    assert.ok(whole >= trips.length * 0.65, `${id}: ${whole} of ${trips.length} trains have all their track`);
    assert.ok(missing <= steps * 0.12, `${id}: ${missing} of ${steps} steps have no track`);
  }
});
