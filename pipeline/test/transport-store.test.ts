import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { digest, openPinned, pack, saveTo, unpack } from '../src/archives.ts';
import {
  networkIds,
  packExtract,
  readNetwork,
  readPlaces,
  readRelease,
  restoreExtract,
  statusFile,
  type Stored,
  writeNetwork,
} from '../src/transport/store.ts';
import { countsOf } from '../src/transport/validate.ts';
import { city, fill, temporary } from './transport-sample.ts';

/** Answers every download with one body and remembers the addresses. */
function serve(t: TestContext, body: string | Buffer) {
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    asked.push(input instanceof Request ? input.url : String(input));
    return new Response(new Uint8Array(Buffer.from(body)));
  });
  return asked;
}
const filesOf = (folder: string) =>
  readdirSync(folder, { recursive: true })
    .map(String)
    .filter((file) => statSync(join(folder, file)).isFile())
    .sort();
const bytesOf = (folder: string) =>
  Object.fromEntries(filesOf(folder).map((file) => [file, digest(readFileSync(join(folder, file)))]));

test('an archive gives back every part, and the same parts give the same bytes', () => {
  const parts: [string, string][] = [
    ['paths', '{"a":"公園\\t\\n"}'],
    ['tracks/0', '[]'],
    ['odd\tname\n', '1'],
  ];
  const content = pack(parts);
  assert.deepEqual(
    [...unpack(content)].map(([name, text]) => [name, text.toString()]),
    parts,
  );
  assert.deepEqual(pack(parts), content);
  assert.equal(content[9], 255);
  assert.equal(digest(content), createHash('sha256').update(content).digest('hex'));
});

test('something else than an archive is refused', () => {
  for (const text of ['"a" 1\n', '"a"\t1', '"a"\t1\n2\n"b"\t3\n'])
    assert.throws(() => unpack(gzipSync(text)), /Not an archive/, text);
  assert.throws(() => unpack(Buffer.from('<html>')), /incorrect header/);
});

test('a pinned file comes from the cache without a download when its digest is right', async (t) => {
  const file = join(temporary(), 'table');
  saveTo(file, Buffer.from('pinned'));
  const asked = serve(t, 'other');
  const content = await openPinned({ release: 'r', asset: 'a', file, sha256: digest(Buffer.from('pinned')) });
  assert.equal(content.toString(), 'pinned');
  assert.deepEqual(asked, []);
});

test('a pinned file with a wrong digest is fetched again from its release', async (t) => {
  const file = join(temporary(), 'table');
  saveTo(file, Buffer.from('spoiled'));
  const asked = serve(t, 'pinned');
  const content = await openPinned({ release: 'city-1', asset: 'x.gz', file, sha256: digest(Buffer.from('pinned')) });
  assert.equal(content.toString(), 'pinned');
  assert.equal(readFileSync(file, 'utf8'), 'pinned');
  assert.deepEqual(asked, ['https://github.com/okisdev/atlas/releases/download/city-1/x.gz']);
});

test('a download with a wrong digest is refused and replaces nothing', async (t) => {
  const folder = temporary();
  const file = join(folder, 'table');
  saveTo(file, Buffer.from('spoiled'));
  serve(t, 'forged');
  await assert.rejects(openPinned({ release: 'r', asset: 'a', file, sha256: digest(Buffer.from('pinned')) }), {
    kind: 'broken',
  });
  assert.deepEqual(filesOf(folder), ['table']);
  assert.equal(readFileSync(file, 'utf8'), 'spoiled');
});

function stored(network: Stored = city(), extract?: Buffer) {
  const root = temporary();
  const folders = { hand: join(root, 'hand'), made: join(root, 'made'), cached: join(root, 'cached') };
  fill(join(folders.hand, network.manifest.id), {
    'network.json': network.manifest,
    'operators.json': Object.fromEntries(network.operators.map(({ id, ...rest }) => [id, rest])),
  });
  return { folders, archives: writeNetwork(network, countsOf(network), extract, folders) };
}
const plain = ({ tracks, ...network }: Stored) => ({ ...network, tracks: tracks?.cells });

test('a network comes back from its folders as it was written', async () => {
  const { folders, archives } = stored();
  const network = await readNetwork('xx-city', folders);
  assert.deepEqual(plain(network), plain(city()));
  assert.deepEqual(network.tracks!.read('0'), city().tracks!.read('0'));
  assert.deepEqual(readPlaces('xx-city', folders), city().places);
  assert.deepEqual(networkIds(folders.hand), ['xx-city']);

  const release = readRelease('xx-city', folders)!;
  assert.deepEqual(release.counts, countsOf(city()));
  assert.deepEqual(release.archives, archives);
  assert.match(archives.release, /^xx-city-[0-9a-f]{12}$/);
  assert.deepEqual(filesOf(folders.cached), [`xx-city-geometry-${archives.files.geometry}.jsonl.gz`]);
});

test('track stays out of the repository', () => {
  const { folders } = stored();
  const files = filesOf(join(folders.made, 'xx-city'));
  assert.ok(files.includes('infrastructure.json.gz') && files.includes('timetables/regular.json.gz'));
  assert.ok(!files.some((file) => /paths|tracks/.test(file)));
});

test('a refresh without news changes no byte and names the same release', () => {
  const { folders, archives } = stored(city(), pack([['network', '{}']]));
  const before = bytesOf(folders.made);
  assert.deepEqual(writeNetwork(city(), countsOf(city()), pack([['network', '{}']]), folders), archives);
  assert.deepEqual(bytesOf(folders.made), before);
  const moved = city();
  moved.paths!.sections[0].path[1] = [114.006, 22.302];
  assert.notEqual(writeNetwork(moved, countsOf(moved), undefined, folders).release, archives.release);
});

test('what a network no longer has leaves no file behind', async () => {
  const { folders } = stored();
  const { demand: _, plans: __, graphs: ___, ...rest } = city();
  const less: Stored = { ...rest, exits: [], timetables: [{ ...city().timetables[0], id: 'winter' }] };
  writeNetwork(less, countsOf(less), undefined, folders);
  const files = filesOf(join(folders.made, 'xx-city'));
  assert.ok(!files.some((file) => /demand|plans|graphs|exits|regular/.test(file)), files.join());
  assert.deepEqual(plain(await readNetwork('xx-city', folders)), plain(less));
});

test('what was observed last is part of the network, and an import leaves it alone', async () => {
  const { folders } = stored();
  const status = { updated: 1, notices: [{ kind: 'lift' as const, place: 'museum' }] };
  writeFileSync(statusFile('xx-city', folders), JSON.stringify(status));
  writeNetwork(city(), countsOf(city()), undefined, folders);
  assert.deepEqual((await readNetwork('xx-city', folders)).status, status);
});

test('a network whose track has a wrong digest does not load', async (t) => {
  const { folders, archives } = stored();
  writeFileSync(join(folders.cached, `xx-city-geometry-${archives.files.geometry}.jsonl.gz`), 'spoiled');
  const asked = serve(t, 'forged');
  await assert.rejects(readNetwork('xx-city', folders), { kind: 'broken' });
  assert.deepEqual(asked, [`https://github.com/okisdev/atlas/releases/download/${archives.release}/geometry.jsonl.gz`]);
});

test('a manifest without data is an error and not an empty network', async () => {
  const { folders } = stored();
  fill(join(folders.hand, 'xx-town'), { 'network.json': {} });
  await assert.rejects(readNetwork('xx-town', folders), /xx-town has a manifest and no data/);
});

test('the extracts of a folder come back on another machine with the same content', async () => {
  const from = temporary();
  const trips = 'trip_id,name\r\n1,"北, 南"\r\n';
  const files = { 'network.json.gz': { a: ['公園'] }, 'paths/2027/part-0.json.gz': [1, 2], 'codes.json': { b: 1 } };
  fill(from, { ...files, 'trips.txt': trips, 'notes.md': 'no extract' });
  const extract = packExtract(from);
  const { folders } = stored(city(), extract);
  const to = temporary();
  await restoreExtract('xx-city', to, folders);
  assert.deepEqual(filesOf(to), ['codes.json.gz', 'network.json.gz', 'paths/2027/part-0.json.gz', 'trips.txt']);
  const read = (file: string) => JSON.parse(gunzipSync(readFileSync(join(to, file))).toString());
  assert.deepEqual(
    [read('codes.json.gz'), read('network.json.gz'), read('paths/2027/part-0.json.gz')],
    [files['codes.json'], files['network.json.gz'], files['paths/2027/part-0.json.gz']],
  );
  assert.equal(readFileSync(join(to, 'trips.txt'), 'utf8'), trips);
  assert.deepEqual(packExtract(to), extract);
});

test('an extract that is written over several lines can be read back', async () => {
  const from = temporary();
  fill(from, { 'network.json': JSON.stringify({ a: [1, 2] }, null, 2) });
  const { folders } = stored(city(), packExtract(from));
  const to = temporary();
  await restoreExtract('xx-city', to, folders);
  assert.deepEqual(JSON.parse(gunzipSync(readFileSync(join(to, 'network.json.gz'))).toString()), { a: [1, 2] });
});

test('a network without an extract says where one has to be made', async () => {
  const { folders } = stored();
  const to = join(temporary(), 'xx-city');
  await assert.rejects(restoreExtract('xx-city', to, folders), /xx-city has no extract. Make one in .*xx-city first/);
  assert.ok(!existsSync(to));
});
