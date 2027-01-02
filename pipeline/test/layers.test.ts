import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src', import.meta.url));

/** What each folder must not know about. Routing reads the directory, never the other way round. */
const closed: Record<string, string[]> = {
  directory: ['routing', 'publish', 'refresh'],
  subjects: ['routing', 'publish', 'refresh'],
  networks: ['routing', 'publish', 'refresh'],
  routing: ['publish', 'refresh'],
  transport: ['routing', 'publish', 'refresh'],
  publish: ['refresh'],
};

test('no folder imports from one that builds on it', () => {
  for (const [folder, above] of Object.entries(closed)) {
    const files = readdirSync(join(root, folder), { recursive: true }).map(String);
    assert.ok(files.length, folder);
    for (const file of files.filter((name) => name.endsWith('.ts'))) {
      const path = join(root, folder, file);
      for (const [, target] of readFileSync(path, 'utf8').matchAll(/from '(\.[^']+)'/g)) {
        const [layer] = relative(root, join(dirname(path), target)).split('/');
        assert.ok(!above.includes(layer), `${folder}/${file} imports ${target}`);
      }
    }
  }
});
