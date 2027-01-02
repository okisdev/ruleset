import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { digest, openPinned, pack, saveTo, unpack } from '../archives.ts';
import type { IndoorGraph, StationPlan } from '../formats.ts';
import { cache, data } from '../paths.ts';
import type { LiveStatus } from './live.ts';
import type { Demand, Facilities, Line, Manifest, Network, Operator, Paths, Track, TrackCell } from './model.ts';

export const kept = join(data, 'transport');
export const generated = join(data, 'generated/transport');

export const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8'));
export const readPacked = <T>(file: string): T =>
  JSON.parse(gunzipSync(readFileSync(file), { maxOutputLength: 256 * 1024 * 1024 }).toString());
/** The same content gives the same bytes, so a refresh without news changes no file. */
export function writePacked(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  const content = gzipSync(JSON.stringify(value), { level: 9 });
  content[9] = 255;
  writeFileSync(file, content);
}

export const networkIds = (folder = kept) =>
  readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(folder, entry.name, 'network.json')))
    .map(({ name }) => name)
    .sort();
export const readManifest = (id: string, folder = kept) => readJson<Manifest>(join(folder, id, 'network.json'));
export function readOperators(id: string, folder = kept): Operator[] {
  const file = join(folder, id, 'operators.json');
  return existsSync(file)
    ? Object.entries(readJson<Record<string, Omit<Operator, 'id'>>>(file)).map(([key, entry]) => ({
        id: key,
        ...entry,
      }))
    : [];
}

/** Layers that only some networks have, next to the ones every network fills. */
export interface Extras {
  plans?: Record<string, StationPlan>;
  graphs?: Record<string, IndoorGraph>;
  facilities?: Facilities;
  demand?: Demand;
  /** What `refresh:status` observed, which is of use for some minutes. */
  status?: LiveStatus;
}
export type Stored = Network & Extras;
const parts = ['places', 'patterns', 'links', 'exits', 'fares'] as const;
const layers = ['labels', 'overview', 'spots', 'plans', 'graphs', 'facilities', 'demand'] as const;
const isLaid = ({ role }: Line) => role === 'infrastructure';

/**
 * What is too large for the repository: the track of a network, and the extracts that a refresh turns into the network.
 * One release holds both, and `release.json` has their digests.
 */
export type Archive = 'geometry' | 'extract';
export interface Release {
  versions: Network['versions'];
  counts: Record<string, number>;
  archives: { release: string; files: Partial<Record<Archive, string>> };
}
export interface Folders {
  hand?: string;
  made?: string;
  cached?: string;
}
export const readRelease = (id: string, { made = generated }: Folders = {}) => {
  const file = join(made, id, 'release.json');
  return existsSync(file) ? readJson<Release>(file) : undefined;
};
export const archiveFile = (id: string, name: Archive, sha256: string, { cached = cache }: Folders = {}) =>
  join(cached, `${id}-${name}-${sha256}.jsonl.gz`);
export async function openArchive(id: string, name: Archive, folders: Folders = {}) {
  const { release, files } = readRelease(id, folders)?.archives ?? {
    release: '',
    files: {} as Release['archives']['files'],
  };
  const sha256 = files[name];
  if (!sha256) return undefined;
  return unpack(
    await openPinned({ release, asset: `${name}.jsonl.gz`, file: archiveFile(id, name, sha256, folders), sha256 }),
  );
}

const extracted = /\.(json(\.gz)?|txt)$/;
const packed = /\.json(\.gz)?$/;
/** Packs the extracts of a folder, so that the next refresh starts from the same ones on any machine. */
export function packExtract(folder: string) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && extracted.test(entry.name))
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
    .sort();
  return pack(
    files.map((file): [string, string] => {
      const content = readFileSync(join(folder, file));
      if (file.endsWith('.txt')) return [file, JSON.stringify(content.toString())];
      const text = (file.endsWith('.gz') ? gunzipSync(content) : content).toString().trim();
      return [file.replace(packed, ''), text.includes('\n') ? JSON.stringify(JSON.parse(text)) : text];
    }),
  );
}
export async function restoreExtract(id: string, folder: string, folders: Folders = {}) {
  const extract = await openArchive(id, 'extract', folders);
  if (!extract) throw new Error(`${id} has no extract. Make one in ${folder} first.`);
  for (const [name, text] of extract)
    if (name.endsWith('.txt')) saveTo(join(folder, name), Buffer.from(JSON.parse(text.toString())));
    else saveTo(join(folder, `${name}.json.gz`), gzipSync(text));
}

export const statusFile = (id: string, { made = generated }: Folders = {}) => join(made, id, 'status.json');

export const readPlaces = (id: string, { made = generated }: Folders = {}): Network['places'] => {
  const file = join(made, id, 'places.json.gz');
  return existsSync(file) ? readPacked(file) : [];
};
export async function readNetwork(id: string, folders: Folders = {}): Promise<Stored> {
  const folder = join(folders.made ?? generated, id);
  const part = <T>(name: string, missing: T) => {
    const file = join(folder, `${name}.json.gz`);
    return existsSync(file) ? readPacked<T>(file) : missing;
  };
  const release = readRelease(id, folders);
  if (!release) throw new Error(`${id} has a manifest and no data`);
  const geometry = await openArchive(id, 'geometry', folders);
  const shape = <T>(name: string): T | undefined => {
    const text = geometry?.get(name);
    return text && JSON.parse(text.toString());
  };
  const paths = shape<Paths>('paths');
  const cells = shape<TrackCell[]>('tracks');
  const status = statusFile(id, folders);
  return {
    manifest: readManifest(id, folders.hand),
    operators: readOperators(id, folders.hand),
    versions: release.versions,
    places: part('places', []),
    lines: [...part<Line[]>('infrastructure', []), ...part<Line[]>('services', [])],
    patterns: part('patterns', []),
    links: part('links', []),
    exits: part('exits', []),
    fares: part('fares', []),
    timetables: existsSync(join(folder, 'timetables'))
      ? readdirSync(join(folder, 'timetables'))
          .sort()
          .map((file) => readPacked(join(folder, 'timetables', file)))
      : [],
    ...Object.fromEntries(
      layers.flatMap((name) => {
        const value = part(name, undefined);
        return value === undefined ? [] : [[name, value]];
      }),
    ),
    ...(existsSync(status) ? { status: readJson<LiveStatus>(status) } : {}),
    ...(paths ? { paths } : {}),
    ...(cells ? { tracks: { cells, read: (file: string) => shape<Track[]>(`tracks/${file}`)! } } : {}),
  };
}

/** Stores a network and returns the files that its release has to hold. */
export function writeNetwork(network: Stored, counts: Record<string, number>, extract?: Buffer, folders: Folders = {}) {
  const { id } = network.manifest;
  const folder = join(folders.made ?? generated, id);
  const files: [name: string, value: unknown][] = [
    ...[...parts, ...layers].map((name): [string, unknown] => [name, network[name]]),
    ['infrastructure', network.lines.filter(isLaid)],
    ['services', network.lines.filter((line) => !isLaid(line))],
  ];
  for (const [name, value] of files) {
    const file = join(folder, `${name}.json.gz`);
    if (value && (!Array.isArray(value) || value.length)) writePacked(file, value);
    else rmSync(file, { force: true });
  }
  const names = new Set(network.timetables.map((timetable) => `${timetable.id}.json.gz`));
  if (existsSync(join(folder, 'timetables')))
    for (const file of readdirSync(join(folder, 'timetables')))
      if (!names.has(file)) rmSync(join(folder, 'timetables', file));
  for (const timetable of network.timetables)
    writePacked(join(folder, 'timetables', `${timetable.id}.json.gz`), timetable);

  const { paths, tracks } = network;
  const shapes: [string, string][] = [
    ...(paths ? [['paths', JSON.stringify(paths)] as [string, string]] : []),
    ...(tracks ? [['tracks', JSON.stringify(tracks.cells)] as [string, string]] : []),
    ...(tracks?.cells ?? []).map(({ file }): [string, string] => [
      `tracks/${file}`,
      JSON.stringify(tracks!.read(file)),
    ]),
  ];
  const archives: [Archive, Buffer][] = [
    ...(shapes.length ? [['geometry', pack(shapes)] as [Archive, Buffer]] : []),
    ...(extract ? [['extract', extract] as [Archive, Buffer]] : []),
  ];
  const digests = archives.map(([name, content]): [Archive, string] => [name, digest(content)]);
  for (const [i, [name, content]] of archives.entries()) saveTo(archiveFile(id, name, digests[i][1], folders), content);
  const release: Release = {
    versions: network.versions,
    counts,
    archives: {
      release: `${id}-${digest(Buffer.from(digests.flat().join(' '))).slice(0, 12)}`,
      files: Object.fromEntries(digests),
    },
  };
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'release.json'), `${JSON.stringify(release, null, 2)}\n`);
  return release.archives;
}
