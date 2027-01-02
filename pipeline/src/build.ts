import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { isTerritory } from './directory/territories.ts';
import { loadSource } from './load.ts';
import { openTable, type PlaceSnapshot, type Snapshot, type StoreSnapshot } from './networks/snapshot.ts';
import { splitNames } from './page-names.ts';
import { data, live, page, published } from './paths.ts';
import { organizationFiles } from './organizations.ts';
import { buildArtifacts } from './publish/artifacts.ts';
import { mapFiles } from './publish/map.ts';
import { buildNetworks } from './publish/networks.ts';
import { buildNumbers } from './publish/numbers.ts';
import { buildPage } from './publish/page.ts';
import { groundFiles } from './publish/ground.ts';
import { transportNames } from './publish/transport-names.ts';
import { liveKeys, networksOf, transportFiles } from './publish/transport.ts';
import { stationFiles } from './stations.ts';
import { readStores, storeFiles } from './stores.ts';
import { loadTransport } from './transport/load.ts';

type Files = Map<string, string | Buffer>;

const pathsIn = (directory: string) =>
  (existsSync(directory) ? readdirSync(directory, { recursive: true, withFileTypes: true }) : [])
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/'));

/** Makes the directory hold exactly these files. */
export function writeFiles(directory: string, files: Files) {
  for (const path of pathsIn(directory)) if (!files.has(path)) rmSync(join(directory, path));
  for (const [path, content] of files) {
    const file = join(directory, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

/** The files that are missing, different or not part of the build. */
export function staleFiles(directory: string, files: Files) {
  const strays = pathsIn(directory).filter((path) => !files.has(path));
  const stale = [...files].filter(([path, content]) => {
    const file = join(directory, path);
    return !existsSync(file) || !readFileSync(file).equals(Buffer.from(content));
  });
  return [...stale.map(([path]) => path), ...strays];
}

async function build(check: boolean) {
  const source = loadSource(data);
  const pinned = (name: string) => JSON.parse(readFileSync(join(data, `generated/networks/${name}.json`), 'utf8'));
  const snapshot: Snapshot = pinned('snapshot');
  const placed: PlaceSnapshot = pinned('places');
  const chains: StoreSnapshot = JSON.parse(readFileSync(join(data, 'generated/stores.json'), 'utf8'));
  const [country, network, holder, place, store] = await Promise.all([
    openTable(snapshot, 'country'),
    openTable(snapshot, 'network'),
    openTable(snapshot, 'holder'),
    openTable(placed, 'place'),
    openTable(chains, 'store'),
  ]);
  const { brands } = source.directory;
  const [networks, ground] = await Promise.all([
    loadTransport({ brands, stations: source.stations.all, cities: source.subjects.cities }),
    groundFiles(),
  ]);
  const joined = networksOf(networks);
  const listed = new Set(source.stations.all.map(({ id }) => id));
  const stores = readStores(store, brands, isTerritory);
  const files: Files = new Map([
    ...mapFiles(source, stores),
    ...ground,
    ...transportFiles(networks, brands, { stations: listed, served: source.served }),
    ...transportNames(networks, listed),
    ...storeFiles(stores),
    ...buildArtifacts(source),
    ...buildNumbers(source),
    ...Object.entries(source.organizations).flatMap(([name, entries]) => [...organizationFiles(name, entries)]),
    ...stationFiles(source.stations, joined),
    ...buildNetworks(source, { country, network, holder, place }),
  ]);
  const { directory, lists: names } = splitNames(buildPage(source, stores, files));
  const shown: Files = new Map([
    ['directory.json', JSON.stringify(directory)],
    ...[...names].map(([tag, list]): [string, string] => [`names/${tag}.json`, JSON.stringify(list)]),
  ]);
  const keys = JSON.stringify(liveKeys(networks));
  if (check) {
    const stale = [
      ...staleFiles(published, files).map((path) => `latest/${path}`),
      ...staleFiles(page, shown).map((path) => `page/${path}`),
      ...(existsSync(live) && readFileSync(live, 'utf8') === keys ? [] : [basename(live)]),
    ];
    for (const path of stale) console.error(`out of date: dist/${path}`);
    if (stale.length) throw new Error('Rebuild dist/ with pnpm build.');
  } else {
    writeFiles(published, files);
    writeFiles(page, shown);
    writeFileSync(live, keys);
  }

  const { lists, unclassified } = source.routing;
  if (unclassified.length) {
    console.log(`Names in service lists that no brand claims (${unclassified.length}):`);
    for (const name of unclassified) console.log(`  ${name}`);
  }
  console.log(
    `${lists.length} lists, ${brands.length} brands, ${source.directory.owners.length} owners, ${brands.flatMap(({ domains }) => domains).length} domains, ${files.size} files.`,
  );
}

if (import.meta.main) {
  try {
    await build(process.argv.includes('--check'));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
