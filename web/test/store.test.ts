import assert from 'node:assert/strict';
import test from 'node:test';
import type { PageDirectory } from 'atlas-pipeline/formats';
import { directoryStore } from '../src/page/store.ts';

const whole = () =>
  ({
    types: {},
    brands: [{ id: 'tea', names: { en: 'Tea' } }],
    transport: [],
    cities: [],
    airports: [],
  }) as unknown as PageDirectory;

/** A store over files that arrive when a test says so, and what was asked for. */
function open(files: Record<string, unknown>) {
  const asked: string[] = [];
  const read = (name: string) => () => {
    asked.push(name);
    const file = files[name];
    return file ? Promise.resolve(file) : Promise.reject(new Error(name));
  };
  const store = directoryStore(
    read('directory') as () => Promise<PageDirectory>,
    (tag) => (tag === 'en' ? undefined : (read(tag) as () => Promise<[string]>)),
    [],
  );
  const title = (tag: string) => store.now().directory?.brands[0].names[tag];
  return { store, asked, title };
}

test('a language joins the directory as a new one, and nothing is asked for twice', async () => {
  const { store, asked, title } = open({ directory: whole(), ko: ['차'], ja: ['茶'] });
  const seen: unknown[] = [];
  store.subscribe(() => seen.push(store.now().directory));
  await Promise.all([store.add('en'), store.add('ko'), store.add('ko')]);
  await store.add('ja');
  assert.deepEqual([title('en'), title('ko'), title('ja')], ['Tea', '차', '茶']);
  assert.deepEqual(asked.toSorted(), ['directory', 'ja', 'ko']);
  assert.equal(new Set(seen).size, seen.length);
  assert.deepEqual(
    [store.has('ko'), store.has('en'), store.lacks('en'), store.lacks('ja')],
    [true, false, false, false],
  );
});

test('the directory stands without the names of a language, which a later try brings', async () => {
  const files: Record<string, unknown> = { directory: whole() };
  const { store, title } = open(files);
  await assert.rejects(store.add('ko'), /ko/);
  assert.deepEqual([title('en'), store.now().failed, store.lacks('ko')], ['Tea', undefined, true]);
  files.ko = ['차'];
  await store.add('ko');
  assert.equal(title('ko'), '차');
});

test('without the directory the page has failed, until a later try brings it', async () => {
  const files: Record<string, unknown> = { ko: ['차'] };
  const { store, title } = open(files);
  await assert.rejects(store.add('ko'), /directory/);
  assert.equal(store.now().failed, true);
  files.directory = whole();
  await store.add('ko');
  assert.deepEqual([title('ko'), store.now().failed], ['차', undefined]);
});
