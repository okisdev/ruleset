import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { digest } from '../src/archives.ts';
import { assetErrors } from '../src/publish/check-assets.ts';
import { fill, temporary } from './transport-sample.ts';

const root = temporary();
const [built, assets] = ['dist', 'assets'].map((name) => join(root, name));
const map = { bytes: 5, chunk: 3, digest: digest(Buffer.from('abcde')), file: (i: number) => `ground/${i}.bin` };
const files = {
  'catalog/transport/index.json': { networks: [{ id: 'xx-city' }] },
  'catalog/transport/xx-city/places.json': ['central'],
  'catalog/transport/xx-city/timetables/regular/0.json': ['trip'],
};
const errors = (networks = ['xx-city'], most?: number) =>
  assetErrors(built, assets, networks, map as Parameters<typeof assetErrors>[3], most);

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  fill(built, files);
  fill(join(assets, 'latest'), { ...files, 'ground/0.bin': 'abc', 'ground/1.bin': 'de' });
});

test('assets with every file of the build and the whole map have no error', () => {
  assert.deepEqual(errors(), []);
});

test('a file that is missing, empty or another one is an error', () => {
  const name = 'catalog/transport/xx-city/timetables/regular/0.json';
  const file = join(assets, 'latest', name);
  rmSync(file);
  assert.deepEqual(errors(), [`${name} is not the one of the build`]);
  for (const text of ['', '["other"]']) {
    fill(join(assets, 'latest'), { [name]: text });
    assert.deepEqual(errors(), [`${name} is not the one of the build`]);
  }
});

test('a file above 14 MiB is an error although it is the one of the build', () => {
  const name = 'catalog/transport/xx-city/places.json';
  const text = 'x'.repeat(14 * 1024 * 1024);
  for (const folder of [built, join(assets, 'latest')]) fill(folder, { [name]: text });
  assert.deepEqual(errors(), []);
  for (const folder of [built, join(assets, 'latest')]) fill(folder, { [name]: `${text}x` });
  assert.deepEqual(errors(), [`${name} has 14680065 bytes`]);
});

test('a network that the build left out is an error, and so is a map with a gap', () => {
  assert.deepEqual(errors(['xx-city', 'xx-town']), ['xx-town is not in catalog/transport/index.json']);
  rmSync(join(assets, 'latest/ground/1.bin'));
  assert.deepEqual(errors(), ['The street map is not complete']);
});

test('more files than a Worker can have are an error', () => {
  assert.deepEqual(errors(['xx-city'], 5), []);
  assert.deepEqual(errors(['xx-city'], 4), ['5 files are more than the 4 that a Worker can have']);
});
