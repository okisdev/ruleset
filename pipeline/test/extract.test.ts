import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { fill, temporary } from './transport-sample.ts';

const folder = fileURLToPath(new URL('../extract/', import.meta.url));
/** Calls a function of a release script, which needs nothing but Python, and returns its answer or its error. */
function call(region: string, expression: string, input: unknown, setup = ''): unknown {
  const code = `
import json, sys
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(folder + region)})
import release
x = json.load(sys.stdin)
${setup}
try:
    print(json.dumps(${expression}))
except (ValueError, OSError) as error:
    print(json.dumps({"error": str(error)}))
`;
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };
  return JSON.parse(
    execFileSync('python3', ['-c', code], { input: JSON.stringify(input), env, timeout: 30_000 }).toString(),
  );
}

const feed = (id: string, rest = {}) => ({ id, sha256: 'a', matchedStations: 10, trips: 100, fares: 200, ...rest });
const stored = [feed('toei'), feed('gtfs-ise')];
const retained = (now: object[], before: object[] = stored) =>
  call('japan', 'release.check_retention(x["now"], x["before"])', { now, before });

test('Japanese feeds may lose a tenth of the stations and fares and a fifth of the trips', () => {
  assert.deepEqual(retained(stored), []);
  const least = { sha256: 'b', matchedStations: 9, trips: 80, fares: 180 };
  assert.deepEqual(retained([feed('toei'), feed('gtfs-ise', least)]), ['gtfs-ise']);
  for (const less of [{ matchedStations: 8 }, { trips: 79 }, { fares: 179 }])
    assert.match(JSON.stringify(retained([feed('toei'), feed('gtfs-ise', less)])), /error.*gtfs-ise fell from/);
});

test('a flat fare has no pairs to lose, and a feed that is gone or new is refused', () => {
  const flat = [feed('toei', { fares: 1 })];
  assert.deepEqual(retained([feed('toei', { fares: 0 })], flat), []);
  for (const now of [[feed('toei')], [...stored, feed('gtfs-new')]])
    assert.match(JSON.stringify(retained(now)), /Feed set changed/);
});

const hongkong = () => ({
  points: { 'hk-tst': { name: 'Tsim Sha Tsui' } },
  patterns: [{ id: 'TWL.1' }],
  surface: {
    points: { 'td-1': {} },
    patterns: [{ id: '1.1' }],
    frequencies: { '1.1': Array.from({ length: 2800 }, () => [0, 360, 420, 300]) },
  },
  fares: { rail: { pairs: { '1:2': 0 }, rates: [[500]] } },
});
const reviewed = (now: object) =>
  JSON.stringify(call('hongkong', 'release.check(x["now"], x["before"])', { now, before: hongkong() }));

test('new prices and intervals of Hong Kong pass, and new stops, lines or pairs wait for a person', () => {
  const now = hongkong();
  now.fares.rail.rates = [[550]];
  now.surface.frequencies['1.1'][0] = [0, 360, 420, 240];
  assert.equal(reviewed(now), 'null');
  assert.match(reviewed({ ...now, points: { 'hk-new': {} } }), /Review MTR identities/);
  assert.match(reviewed({ ...now, patterns: [] }), /Review MTR identities/);
  assert.match(reviewed({ ...now, surface: { ...now.surface, points: {} } }), /Review tram stops/);
  assert.match(reviewed({ ...now, fares: { rail: { pairs: {}, rates: [] } } }), /Review changed fare coverage/);
  now.surface.frequencies['1.1'].pop();
  assert.match(reviewed(now), /Incomplete tram service/);
});

test('the facilities of Hong Kong need their 36 kinds and 95 stations', () => {
  const tables = (kinds: number, stations: number) => {
    const source = temporary();
    const codes = Array.from({ length: kinds }, (_, i) => `K${i}`);
    fill(source, {
      'barrier_free_facility_category.csv': [
        'Item_Code,Facility_En,Facility_Zh',
        ...codes.map((code) => `${code},Lift,升降機`),
      ].join('\n'),
      'barrier_free_facilities.csv': [
        'Station_No,Key,Value,AJTextEn,AJTextZh',
        ...Array.from({ length: 99 }, (_, station) =>
          codes.map((code) => `${station},${code},${station < stations ? 'Y' : 'N'},Exit A,A 出口`),
        ).flat(),
      ].join('\n'),
    });
    return JSON.stringify(call('hongkong', 'len(release.facilities(Path(x))["stations"])', source));
  };
  assert.equal(tables(36, 95), '95');
  assert.match(tables(36, 94), /Incomplete accessibility data/);
  assert.match(tables(35, 95), /Incomplete accessibility data/);
});

/** Answers each request with the next one of `x["answers"]`: a status, or null for a connection that broke. */
const feeds = `
import io
from urllib.error import HTTPError, URLError
release.time.sleep = lambda seconds: None
answers = iter(x["answers"])
asked = []
class Response(io.BytesIO):
    status = 200
    url = x["url"]
def urlopen(*args, **options):
    asked.append(1)
    answer = next(answers)
    if answer is None:
        raise URLError("EOF occurred")
    if answer != 200:
        raise HTTPError(x["url"], answer, "refused", {}, None)
    return Response(b"ok")
release.urlopen = urlopen
`;

test('a feed is asked again when its connection breaks or it is busy, and not when it refuses', () => {
  const url = 'https://feed.example/file';
  for (const region of ['japan', 'hongkong']) {
    const fetched = (answers: (number | null)[]) =>
      JSON.stringify(call(region, '[release.fetch(x["url"], 9).decode(), len(asked)]', { url, answers }, feeds));
    assert.equal(fetched([200]), '["ok",1]');
    assert.equal(fetched([null, 503, 429, 200]), '["ok",4]');
    assert.match(fetched([null, null, null, null, 200]), /error.*EOF occurred/);
    assert.match(fetched([404, 200]), /error.*404/);
  }
});
