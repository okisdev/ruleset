import { readdirSync, readFileSync } from 'node:fs';
import type { PageDirectory } from 'atlas-pipeline/formats';
import { addNames } from 'atlas-pipeline/page-names';
import type { NetworkEntry } from 'atlas-pipeline/transport/model';

const latest = new URL('../../dist/latest/', import.meta.url);

/** A file of the last build. */
export const published = (path: string) => JSON.parse(readFileSync(new URL(path, latest), 'utf8'));
/** The directory of the page with its names in every language. */
export function directoryNow(): PageDirectory {
  const directory: PageDirectory = published('../page/directory.json');
  for (const file of readdirSync(new URL('../page/names/', latest)))
    addNames(directory, file.slice(0, -'.json'.length), published(`../page/names/${file}`));
  return directory;
}

Object.defineProperty(globalThis, 'location', {
  value: { origin: 'https://example.com', pathname: '/', search: '' },
  configurable: true,
});
/** Stands in for the site, which has the last build or some files of a test. Lists what was asked for. */
export function serve(files?: Record<string, unknown>) {
  const asked: string[] = [];
  globalThis.fetch = async (request) => {
    const path = new URL((request as Request).url).pathname.replace(/^\/latest\//, '');
    asked.push(path);
    if (files) return path in files ? Response.json(files[path]) : new Response(null, { status: 404 });
    return new Response(readFileSync(new URL(path, latest)));
  };
  return asked;
}
const root = 'catalog/transport/';
/** Makes the loader read its index again, as it does after a file that is missing. */
export async function forget() {
  const { linksOf } = await import('../src/transport/data.ts');
  serve({});
  await linksOf({ id: 'gone', counts: { links: 1 } } as unknown as NetworkEntry).catch(() => undefined);
}
/** The same for the files of networks, by the path below their folder. */
export function serveNetworks(files?: Record<string, unknown>) {
  const asked = serve(
    files && Object.fromEntries(Object.entries(files).map(([path, file]) => [root + path + '.json', file])),
  );
  return () => asked.splice(0).map((path) => path.replace(root, '').replace('.json', ''));
}
