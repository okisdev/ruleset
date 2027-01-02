import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { loadSource } from '../src/load.ts';
import { data } from '../src/paths.ts';
import { renderNotice } from '../src/publish/notice.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { upstreams } = loadSource(data);
const addresses = globSync(['pipeline/src/refresh/*.ts', 'pipeline/extract/**/*.py', 'web/*.mjs', 'web/*.py'], {
  cwd: root,
}).flatMap((file) =>
  [...readFileSync(root + file, 'utf8').matchAll(/https:\/\/[^\s'"`)>\\]+/g)].map(([address]) => ({ file, address })),
);

test('every address that a command reads belongs to a source with a license', () => {
  assert.ok(addresses.length > 10);
  const unknown = addresses.filter(
    ({ address }) => !upstreams.some(({ reads }) => reads.some((start) => address.startsWith(start))),
  );
  assert.deepEqual(unknown, [], 'Add the source to data/sources.json');
});

test('a source that no command reads any more is not listed as read', () => {
  const unused = upstreams
    .flatMap(({ reads }) => reads)
    .filter((start) => !addresses.some(({ address }) => address.startsWith(start)));
  assert.deepEqual(unused, []);
});

test('the notice names the license, the icons and every source', () => {
  const notice = renderNotice(upstreams);
  assert.match(notice, /creativecommons\.org\/licenses\/by\/4\.0/);
  assert.match(notice, /trademarks of their owners/);
  for (const { name, license } of upstreams) assert.ok(notice.includes(`${name}\n`) && notice.includes(license), name);
});
