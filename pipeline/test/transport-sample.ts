import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after } from 'node:test';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { Named } from '../src/formats.ts';
import { Identities } from '../src/transport/identity.ts';
import { accept, type Draft, rename, resolveDraft } from '../src/transport/import.ts';
import type { Calendar, Line, NetworkEntry, Place, Point, Timetable } from '../src/transport/model.ts';
import { Net, type NetParts } from '../src/transport/net.ts';
import type { Stored } from '../src/transport/store.ts';
import { type Known, validate } from '../src/transport/validate.ts';

/** A point some hundredths of a degree from a corner of the sample: about a kilometer for each. */
export const at = (x: number, y = 0): Point => [
  Math.round((114 + x / 100) * 1e5) / 1e5,
  Math.round((22.3 + y / 100) * 1e5) / 1e5,
];
export const called = (en: string, zh?: string, zhHant = zh): Pick<Named, 'names'> => ({
  names: { en, ...(zh && { 'zh-Hans': zh, 'zh-Hant': zhHant }) },
});
export const place = (id: string, x: number, y = 0, rest: Partial<Place> = {}): Place => ({
  id,
  kind: 'station',
  ...called(`${id} Station`, '某站'),
  position: at(x, y),
  ...rest,
});
export const line = (id: string, rest: Partial<Line> = {}): Line => ({
  id,
  role: 'service',
  mode: 'metro',
  ...called(`${id} Line`, '某线', '某線'),
  operators: [],
  ...rest,
});
export const daily = (from: string, to = from, rest: Partial<Calendar> = {}): Calendar => ({
  days: Array.from({ length: 7 }, () => true),
  from,
  to,
  ...rest,
});
export const timetable = (rest: Partial<Timetable>): Timetable => ({
  id: 'book',
  source: 'city',
  version: '1',
  from: '2027-01-01',
  to: '2027-12-31',
  calendars: [daily('2027-01-01', '2027-12-31')],
  profiles: [],
  trips: [],
  ...rest,
});
export const netOf = ({ entry = {}, ...parts }: Omit<NetParts, 'entry'> & { entry?: Partial<NetworkEntry> }) =>
  new Net({ entry: { capabilities: [], signs: ['sign'], ...entry } as unknown as NetworkEntry, ...parts });

const weekdays = [true, true, true, true, true, false, false];
const signed = (value: string) => ({ codes: [{ scheme: 'sign', value }] });

/** A small city with something in every layer, which validates without an error. */
export const city = (): Stored => ({
  manifest: {
    id: 'xx-city',
    ...called('Sample City', '样本市', '樣本市'),
    regions: ['xx'],
    timezone: 'Asia/Hong_Kong',
    language: 'en',
    currency: 'HKD',
    frame: [113.9, 22.2, 114.2, 22.5],
    signs: ['sign'],
    sources: [
      { id: 'city', name: 'City', url: 'https://example.com/', license: 'Open' },
      { id: 'map', name: 'Map', url: 'https://example.org/', license: 'Shared', shareAlike: true },
    ],
    layers: {
      places: 'city',
      labels: 'map',
      infrastructure: 'city',
      services: 'city',
      patterns: 'city',
      links: 'map',
      exits: 'map',
      paths: 'map',
      tracks: 'map',
      spots: 'map',
      overview: 'map',
      plans: 'city',
      graphs: 'city',
      facilities: 'city',
      demand: 'city',
    },
    live: {
      boards: { format: 'city-board', source: 'city', scheme: 'board' },
      trains: { format: 'city-trains', source: 'city', scheme: 'track' },
      status: { format: 'city-news', source: 'city' },
    },
    adapter: 'city',
    identifiedBy: ['sign', 'track'],
    numbers: '^R\\d+$',
    supplement: ['high-speed'],
    guides: [
      {
        ...called('First trains', '首班车', '首班車'),
        address: {
          en: 'https://example.com/en?at={code}',
          'zh-Hans': 'https://example.com/zh?at={code}',
          'zh-Hant': 'https://example.com/zh?at={code}',
        },
        schemes: ['sign'],
      },
    ],
  },
  operators: [
    { id: 'metro', color: '#102030', url: 'https://example.com/metro', status: 'https://example.com/status' },
    { id: 'bus' },
  ],
  versions: { city: { version: '2027-01-01', digest: 'a'.repeat(64) }, map: { version: '2026-12-31' } },
  places: [
    place('museums', 2.1, 0, { kind: 'complex', note: 'Two gates' }),
    place('central', 0, 0, {
      operators: ['metro'],
      city: 'xx-city',
      subdivision: 'xx-01',
      riders: { year: 2025, daily: 900 },
      codes: [
        { scheme: 'sign', value: 'R1' },
        { scheme: 'board', value: 'RED-CEN' },
        { scheme: 'board', value: 'OLD-CEN', to: '2026-01-01' },
      ],
    }),
    place('park', 1, 0, {
      ...signed('R2'),
      names: { ...called('park Station', '某站').names, ja: '公園駅' },
      local: ['ja'],
    }),
    place('museum', 2, 0, { ...signed('R3'), parent: 'museums' }),
    place('harbour', 3, 0, signed('R4')),
    place('airport', 4, 0, signed('R5')),
    place('museum-north', 2.2, 0.1, { ...signed('G1'), parent: 'museums' }),
    place('beach', 5, 0),
    place('cape', 6, 0),
    place('gate', 2.3, 0.2, { kind: 'stop', road: 'Gate Road' }),
    place('hill', 2.3, 2.2, { kind: 'stop' }),
    place('lake', 2.3, 4.2, { kind: 'stop' }),
  ],
  labels: { park: { reading: 'こうえん', codes: [{ scheme: 'sign', value: 'R02' }] } },
  lines: [
    line('track', {
      role: 'infrastructure',
      mode: 'rail',
      operators: ['metro'],
      places: ['central', 'park', 'museum', 'harbour', 'airport'],
      kilometers: 4.1,
    }),
    line('red', {
      operators: ['metro'],
      sign: 'R',
      color: '#ff0000',
      over: ['track'],
      codes: [{ scheme: 'track', value: 'RED' }],
    }),
    line('green', { operators: ['metro'] }),
    line('shore', { mode: 'bus', operators: ['bus'], sign: '7' }),
    line('coast', { role: 'corridor', operators: ['metro'], over: ['red', 'green'] }),
  ],
  patterns: [
    {
      id: 'red.1',
      lines: ['red'],
      calls: ['central', 'park', 'museum', 'harbour', 'airport'],
      towards: 'Airport',
      bound: 'cape',
      distance: [0, 1, 2, 3, 4],
    },
    { id: 'green.1', lines: ['green'], calls: ['airport', 'beach', 'cape'], ...called('Coast', '海岸') },
    { id: 'shore.1', lines: ['shore'], calls: ['gate', 'hill', 'lake'] },
  ],
  timetables: [
    {
      id: 'regular',
      source: 'city',
      version: '2027-01-01',
      from: '2027-01-01',
      to: '2027-12-31',
      calendars: [
        { ...daily('2027-01-01', '2027-12-31', { days: [...weekdays] }), ...called('Weekdays', '平日') },
        daily('2027-01-01', '2027-12-31', { days: weekdays.map((day) => !day), added: ['2027-02-08'] }),
      ],
      profiles: [
        [0, 0, 120, 150, 270, 300, 420, 450, 600, 600],
        [0, 0, 120, 120, 300, 300],
      ],
      trips: [
        ['r1', 'red.1', 0, 0, 21_600, ['R101'], 'local'],
        ['r2', 'red.1', 0, 0, 86_100, ['R103'], 'local'],
        ['', 'green.1', 1, 1, 30_000],
      ],
      headways: { 'shore.1': [[0, 21_600, 36_000, 300, 600]] },
      windows: { 'shore.1': [[0, [21_600, 21_900, null], [86_000, 86_700, null]]] },
      kinds: { local: called('Local', '普通').names },
    },
  ],
  paths: {
    sections: [
      { from: 'central', to: 'park', lines: ['red'], path: [at(0), at(0.5, 0.1), at(1)] },
      { from: 'park', to: 'museum', lines: ['red'], path: [at(1), at(2)], inferred: true },
    ],
    patterns: { 'red.1': [0, 1, null, null] },
  },
  tracks: {
    cells: [{ file: '0', frame: [114, 22.3, 114.02, 22.301], total: 1 }],
    read: () => [{ id: 7, mode: 'metro', lines: ['red'], path: [at(0), at(2)], tunnel: true }],
  },
  spots: [{ id: 9, kind: 'depot', ...called('Depot', '车辆段', '車輛段'), position: at(1, 1) }],
  overview: [['red', '#ff0000', 'metro', [[at(0), at(4)]]]],
  links: [
    { from: 'museum', to: 'museum-north', kind: 'transfer', metres: 200, seconds: 240, paid: false },
    { from: 'museum-north', to: 'gate', kind: 'walk', metres: 150, exit: 'A', oneWay: true },
  ],
  exits: [{ place: 'museum', ref: 'A', position: at(2, 0.1), stepFree: true }],
  fares: [
    {
      id: 'rail',
      source: 'city',
      currency: 'HKD',
      from: '2027-01-01',
      products: ['adult', 'child'],
      lines: ['red'],
      zones: { central: '1', museum: '2', airport: '3' },
      pairs: { '1:2': 0, '1:3': 1 },
      rates: [
        [500, null],
        [900, 450],
      ],
    },
    { id: 'coast', source: 'city', currency: 'HKD', products: ['adult'], operators: ['metro'], flat: [200] },
    { id: 'bus', source: 'city', currency: 'HKD', products: ['adult'], boarding: { shore: [330] } },
  ],
  plans: {
    museum: {
      station: 'museum',
      asOf: '20270101',
      floors: [
        { ...called('Ground', '地面'), ordinal: 0, rings: [[at(2), at(2.1), at(2, 0.1)]], units: [], facilities: [] },
      ],
    },
  },
  graphs: {
    museum: {
      nodes: [
        [...at(2), 0],
        [...at(2.1), 0],
      ],
      links: [[0, 1, 100, 0, 0, 1]],
      anchors: { '0/0': 0 },
      gates: [1],
    },
  },
  facilities: {
    kinds: { lift: { en: 'Lift', 'zh-Hant': '升降機' } },
    places: { museum: [['lift', { en: 'Exit A', 'zh-Hant': 'A 出口' }]] },
  },
  demand: { month: '2026-10', places: { central: Array.from({ length: 48 }, (_, hour) => hour) } },
});

export const knownTo = ({ places, lines, operators }: Stored) =>
  ({
    identities: new Set([...places, ...lines].map(({ id }) => id)),
    brands: new Set(operators.map(({ id }) => id)),
    places: new Set<string>(),
    cities: new Set(['xx-city']),
    subdivisions: new Set(['xx-01']),
  }) satisfies Known;

/** Takes a draft all the way to a network, as an accepted refresh does. */
export function finished(draft: Draft) {
  const resolved = resolveDraft(draft, new Identities([]));
  const { ids, identities } = accept(resolved, draft.manifest.regions[0], '2027-01-01', new Set());
  const network = rename(draft, ids, identities);
  const cities = new Set(network.places.flatMap((place) => place.city ?? []));
  const subdivisions = new Set(network.places.flatMap((place) => place.subdivision ?? []));
  assert.deepEqual(validate(network, { ...knownTo(network), cities, subdivisions }), []);
  return { network, ids };
}

/** Writes each file of a folder as JSON, packed when its name says so. */
export function fill(folder: string, files: Record<string, unknown>) {
  for (const [name, value] of Object.entries(files)) {
    const file = join(folder, name);
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, name.endsWith('.gz') ? gzipSync(text) : text);
  }
}
export function temporary() {
  const folder = mkdtempSync(join(tmpdir(), 'atlas-'));
  after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
/**
 * Puts the data and the cache of the pipeline in a folder of the test. Modules keep the first paths they see, so a test
 * imports what reads them after this and never statically.
 */
export async function sandbox() {
  const root = temporary();
  const paths = join(root, 'paths.mjs');
  writeFileSync(
    paths,
    ['data', 'published', 'page', 'live', 'cache']
      .map((name) => `export const ${name} = ${JSON.stringify(join(root, name))};\n`)
      .join(''),
  );
  registerHooks({
    resolve: (specifier, context, next) =>
      specifier.endsWith('/paths.ts')
        ? { url: pathToFileURL(paths).href, shortCircuit: true }
        : next(specifier, context),
  });
  const { kept } = await import('../src/transport/store.ts');
  if (!kept.startsWith(root)) throw new Error('The store was imported before its folder was set');
  return root;
}
