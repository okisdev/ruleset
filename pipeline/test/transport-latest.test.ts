import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { fill, sandbox } from './transport-sample.ts';

const root = await sandbox();
const { extractors, renew } = await import('../src/refresh/transport-latest.ts');
const { Unmatched } = await import('../src/refresh/transport.ts');
const { digest } = await import('../src/archives.ts');
const { packExtract } = await import('../src/transport/store.ts');

const id = 'xx-city';
const folder = join(root, 'cache/transport', id);
const release = join(root, 'data/generated/transport', id);
const textOf = (name: string) => readFileSync(join(folder, name), 'utf8');
/** What an extractor does that finds other fares. */
const raise = async (open: () => Promise<string>) => writeFileSync(join(await open(), 'fares.json'), '[200]');

beforeEach((t) => {
  for (const name of ['data', 'cache']) rmSync(join(root, name), { recursive: true, force: true });
  fill(folder, { 'fares.json': [100], 'network/lines.json': ['red'] });
  fill(release, { 'release.json': { archives: { files: { extract: digest(packExtract(folder)) } } } });
  (t as { mock: typeof test.mock }).mock.method(console, 'log', () => {});
});
const refused = async () => assert.fail('The network was refreshed');

test('a source without news opens no extract, and an extract without news refreshes no network', async () => {
  rmSync(folder, { recursive: true });
  await renew(id, async () => {}, refused);
  assert.ok(!existsSync(folder));
  fill(folder, { 'fares.json': [100], 'network/lines.json': ['red'] });
  await renew(
    id,
    async (open) => {
      await open();
    },
    refused,
  );
  assert.deepEqual(readdirSync(join(root, 'cache/transport')), [id]);
});

test('news take the place of the extract before the network is made from them', async () => {
  let seen = '';
  await renew(id, raise, async () => {
    seen = textOf('fares.json');
  });
  assert.equal(seen, '[200]');
  assert.equal(textOf('network/lines.json'), '["red"]');
  assert.deepEqual(readdirSync(join(root, 'cache/transport')), [id]);
});

test('an extract that is older than the network catches up with it, and the network stays', async () => {
  fill(folder, { 'fares.json': [50] });
  await renew(id, async (open) => fill(await open(), { 'fares.json': [100] }), refused);
  assert.equal(textOf('fares.json'), '[100]');
});

test('an extractor that fails halfway leaves the extract as it was', async () => {
  const half = async (open: () => Promise<string>) => {
    await raise(open);
    throw new Error('Review changed fare coverage');
  };
  await assert.rejects(renew(id, half, refused), /Review changed fare coverage/);
  assert.equal(textOf('fares.json'), '[100]');
  assert.deepEqual(readdirSync(join(root, 'cache/transport')), [id]);
});

test('something that nobody has named yet keeps the stored network with a warning, and every other error stops', async (t) => {
  const said: string[] = [];
  t.mock.method(console, 'warn', (text: string) => said.push(text));
  const claim = { kind: 'station', name: 'Harbour', operators: [], codes: [] };
  const review = [{ key: 'h', reason: 'unknown', candidates: [], claim, proposal: 'Harbour' }] as ConstructorParameters<
    typeof Unmatched
  >[2];
  const unmatched = async () => {
    throw new Unmatched(id, 'review.tsv', review);
  };
  const before = process.env.GITHUB_ACTIONS;
  t.after(() => (before === undefined ? delete process.env.GITHUB_ACTIONS : (process.env.GITHUB_ACTIONS = before)));
  process.env.GITHUB_ACTIONS = 'true';
  await renew(id, raise, unmatched);
  assert.match(said.join(), /^::warning title=xx-city::xx-city keeps the release it has\. .*station Harbour/);
  assert.equal(textOf('fares.json'), '[200]');
  await assert.rejects(
    renew(id, raise, async () => {
      throw new Error('places fell from 100 to 20');
    }),
    /places fell/,
  );
});

test('every network that is checked each day has a manifest', () => {
  for (const name of Object.keys(extractors))
    assert.ok(existsSync(new URL(`../../data/transport/${name}/network.json`, import.meta.url)), name);
});
