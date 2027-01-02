import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { published } from '../paths.ts';
import { streets } from '../tile-archive.ts';
import type { TransportIndex } from '../transport/model.ts';
import { networkIds, readJson } from '../transport/store.ts';

const mostFiles = 20_000;
const mostBytes = 14 * 1024 * 1024;
const transport = 'catalog/transport';

const filesIn = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)));

/** What keeps the assets of the Worker from holding every file of the networks and the whole street map. */
export function assetErrors(
  built: string,
  assets: string,
  networks: string[],
  map = streets,
  most = mostFiles,
): string[] {
  const errors: string[] = [];
  const total = filesIn(assets).length;
  if (total > most) errors.push(`${total} files are more than the ${most} that a Worker can have`);

  const index = readJson<TransportIndex>(join(built, transport, 'index.json'));
  const listed = new Set(index.networks.map(({ id }) => id));
  for (const id of networks) if (!listed.has(id)) errors.push(`${id} is not in ${transport}/index.json`);
  for (const name of filesIn(join(built, transport))) {
    const file = join(assets, 'latest', transport, name);
    const content = existsSync(file) ? readFileSync(file) : undefined;
    if (!content?.length || !content.equals(readFileSync(join(built, transport, name))))
      errors.push(`${transport}/${name} is not the one of the build`);
    else if (content.length > mostBytes) errors.push(`${transport}/${name} has ${content.length} bytes`);
  }

  const ground = createHash('sha256');
  for (let start = 0; start < map.bytes; start += map.chunk) {
    const file = join(assets, 'latest', map.file(start / map.chunk));
    if (existsSync(file)) ground.update(readFileSync(file));
  }
  if (ground.digest('hex') !== map.digest) errors.push('The street map is not complete');
  return errors;
}

if (import.meta.main) {
  const assets = fileURLToPath(new URL('../../../web/.cloudflare/output/v1/workers/default/assets/', import.meta.url));
  const errors = assetErrors(published, assets, networkIds());
  for (const error of errors.slice(0, 50)) console.error(error);
  if (errors.length) {
    console.error(`${errors.length} errors`);
    process.exitCode = 1;
  } else console.log(`${filesIn(assets).length} of ${mostFiles} asset files.`);
}
