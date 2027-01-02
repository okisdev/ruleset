import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Station } from '../src/formats.ts';
import type { AdapterContext } from '../src/transport/adapters/common.ts';
import { at, called, city, fill, finished, sandbox, temporary } from './transport-sample.ts';

await sandbox();
const { cr } = await import('../src/transport/adapters/cr.ts');
const { list } = await import('../src/transport/adapters/list.ts');
const { mlit } = await import('../src/transport/adapters/mlit.ts');
const { mtr } = await import('../src/transport/adapters/mtr.ts');
const { kept } = await import('../src/transport/store.ts');

const station = (id: string, zh: string, position: Station['position'], rest: Partial<Station> = {}): Station => ({
  id,
  region: id.slice(0, 2),
  type: 'railway',
  ...called(`${id.slice(3)} Station`, zh),
  position,
  ...rest,
});
const signs = (...schemes: string[]) => ({ signs: schemes, identifiedBy: schemes, live: undefined, guides: undefined });
const sources = (...ids: string[]) => ids.map((id) => ({ id, name: id, url: 'https://example.com/', license: 'Open' }));
const byId = <T extends { id: string }>(entries: T[]) => new Map(entries.map((entry) => [entry.id, entry]));

fill(join(kept, 'cn-mini'), {
  'network.json': {
    ...city().manifest,
    ...signs('cr-telegraph'),
    id: 'cn-mini',
    regions: ['cn'],
    identifiedBy: ['cr-telegraph', 'osm'],
    language: 'zh-Hans',
    frame: [73, 16, 136, 54],
    begins: { '2026-12-20': '2026-12-05', '2027-01-01': '2026-12-28' },
    sources: sources('cr', 'positions', 'osm'),
    layers: {
      places: 'positions',
      infrastructure: 'osm',
      patterns: 'cr',
      paths: 'osm',
      tracks: 'osm',
      spots: 'osm',
      overview: 'osm',
    },
  },
  'operators.json': {},
  'aliases.json': { 'UUH/': 'UUH', EII: 'JGK' },
  'stations.json': { XJA: 'hk-wek' },
});
const days = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => new Date(Date.UTC(2026, 11, from + i)).toISOString().slice(0, 10));
const stop = (code: string, name: string, position?: number[], pinyin = code) => ({ code, name, pinyin, position });
/** Two editions of a feed with one night train, which the map knows a part of. */
const china = (): Record<string, any> => {
  const stops = [
    stop('VNP', '北京南', at(0)),
    stop('JGK', '济南西', at(1)),
    stop('EII', '济南西', at(1, 0.1)),
    stop('UUH/', '徐州东', at(2)),
    stop('XJA', '香港西九龙', at(3)),
    stop('AAA', '春山', undefined, 'Chunshan'),
    stop('BBB', '春山', undefined, 'Chunshan'),
  ];
  const trip = {
    id: 'night',
    numbers: ['K1', 'K4'],
    service: 'S1',
    stops: [
      ['VNP', 1380, 1380],
      ['EII', 1430, 1445],
      ['UUH/', 1500, 1510],
      ['AAA', 1560, 1560],
    ],
  };
  const feed = { digest: 'a'.repeat(64), coordinatesDigest: 'b'.repeat(64), stops };
  return {
    'editions/2026-12-20.json.gz': {
      ...feed,
      version: '2026-12-20',
      start: '2026-12-05',
      end: '2027-03-10',
      stops: stops.map((entry) => (entry.code === 'VNP' ? { ...entry, name: '永定门' } : entry)),
      days: { S1: days(5, 40) },
      trips: [trip],
    },
    'editions/2027-01-01.json.gz': {
      ...feed,
      version: '2027-01-01',
      start: '2026-12-17',
      end: '2027-01-20',
      days: { S1: days(20, 51), S2: days(17, 20) },
      trips: [trip, { ...trip, id: 'over', numbers: ['G9'], service: 'S2' }],
    },
    'paths/2026-12-20/paths-0.json.gz': {
      segments: [{ from: 'VNP', to: 'EII', lines: ['r1'], path: [at(0), at(1)], confidence: 'relation' }],
      trips: { night: [0, null, null] },
    },
    'paths/2027-01-01/paths-0.json.gz': {
      segments: [
        { from: 'EII', to: 'UUH/', lines: [], path: [at(1), at(2)], confidence: 'inferred' },
        { from: 'VNP', to: 'EII', lines: ['r1'], path: [at(0), at(1)], confidence: 'relation' },
      ],
      trips: { night: [1, 0, null] },
    },
    'network/network.json.gz': {
      date: '2026-12-31',
      lines: [
        {
          id: 'r1',
          name: 'Beijing-Shanghai Line',
          zh: '京沪线',
          zhHant: '京滬線',
          kind: 'conventional',
          stops: ['cn-uuh', 'cn-xja', 'cn-vnp', 'cn-jgk'],
          distance: 2.1,
        },
      ],
      cells: [{ file: 'tracks-0', frame: [114, 22, 115, 23], total: 1 }],
    },
    'network/tracks-0.json.gz': [
      {
        id: 7,
        kind: 'high-speed',
        lines: ['r1'],
        path: [at(0), at(1)],
        usage: 'main',
        electrified: 'yes',
        speed: '350',
      },
    ],
    'network/locations.json.gz': [
      { id: 1, name: 'East Depot', zh: '东动车所', zhHant: '東動車所', type: 'yard', code: '', position: at(1) },
      {
        id: 2,
        name: 'East Junction at the depot',
        zh: '东动车所线路所',
        zhHant: '東動車所線路所',
        type: 'junction',
        code: 'QQQ',
        position: at(1),
      },
    ],
    'network/overview.json.gz': [['r1', [[at(0), at(1)]]]],
  };
};
const chinese = {
  stations: [
    station('cn-vnp', '北京南站', [114.02, 22.32], { code: 'VNP', city: 'cn-beijing' }),
    station('hk-wek', '香港西九龙站', at(3)),
    station('cn-metro', '地铁站', at(8), { code: 'AAA', type: 'metro' }),
    station('hk-tram', '电车站', at(8), { code: 'BBB' }),
  ],
  cities: [],
} as unknown as AdapterContext;
const chinaFrom = (files = china(), known = chinese) => {
  const folder = temporary();
  fill(folder, files);
  return cr('cn-mini', folder, known);
};

test('each Chinese station is one place, whatever the codes and names of its editions', () => {
  const { places, proposals } = chinaFrom();
  const found = byId(places);
  assert.deepEqual([...found.keys()].sort(), ['AAA', 'BBB', 'JGK', 'UUH', 'VNP', 'XJA']);
  const codes = (key: string) => found.get(key)!.codes!.map(({ value }) => value);
  assert.deepEqual(codes('JGK'), ['JGK', 'EII']);
  assert.deepEqual(codes('UUH'), ['UUH']);
  assert.deepEqual([found.get('VNP')!.names['zh-Hans'], found.get('VNP')!.aliases], ['北京南站', ['永定门站']]);
  assert.deepEqual([proposals.get('VNP'), proposals.get('UUH')], ['=cn-vnp', '=cn-uuh']);
});

test('a name alone joins no stations and gives no position', () => {
  const found = byId(chinaFrom().places);
  const [a, b] = [found.get('AAA')!, found.get('BBB')!];
  assert.deepEqual(
    [a.names['zh-Hans'], b.names['zh-Hans'], a.position, b.position],
    ['春山站', '春山站', undefined, undefined],
  );
  assert.equal(found.get('UUH')!.position![0], at(2)[0]);
});

test('a position that the directory and the timetable do not agree on is none', () => {
  const { position, city: where } = byId(chinaFrom().places).get('VNP')!;
  assert.deepEqual([position, where], [undefined, 'cn-beijing']);
});

test('West Kowloon is the station of Hong Kong in the Chinese network as well', () => {
  const { network, ids } = finished(chinaFrom());
  assert.equal(ids.get('XJA'), 'hk-wek');
  assert.equal(byId(network.places).get('hk-wek')!.codes![0].value, 'XJA');
  assert.throws(
    () => chinaFrom(china(), { ...chinese, stations: [chinese.stations[0]] }),
    /the directory has no station hk-wek/,
  );
});

test('a code that stands for another station now is refused', () => {
  const renamed = china();
  renamed['editions/2027-01-01.json.gz'].stops[0].name = '上海';
  renamed['editions/2026-12-20.json.gz'].stops[0].name = '上海';
  assert.throws(() => chinaFrom(renamed), /VNP is 北京南站 in the directory and 上海 in the timetable/);
  const moved = china();
  moved['editions/2027-01-01.json.gz'].stops[2].position = at(5);
  assert.throws(() => chinaFrom(moved), /JGK is in two places/);
});

test('two codes that one edition gives different names are not joined as one station', () => {
  const files = china();
  for (const edition of ['2026-12-20', '2027-01-01']) {
    const { stops } = files[`editions/${edition}.json.gz`];
    Object.assign(stops[2], { name: '其他', position: undefined });
  }
  assert.throws(() => chinaFrom(files), /JGK/);
});

test('an edition ends the day before the next one begins and keeps the days it has', () => {
  const { timetables } = chinaFrom();
  assert.deepEqual(
    timetables.map(({ id, from, to, calendars }) => [id, from, to, calendars.map((day) => [day.from, day.to])]),
    [
      ['2026-12-20', '2026-12-05', '2026-12-27', [['2026-12-05', '2026-12-27']]],
      ['2027-01-01', '2026-12-28', '2027-01-20', [['2026-12-28', '2027-01-20']]],
    ],
  );
  assert.deepEqual(
    timetables[1].trips.map(([id]) => id),
    ['night'],
  );
  const early = china();
  early['editions/2027-01-01.json.gz'].start = '2026-12-30';
  assert.throws(() => chinaFrom(early), /the releases overlap at 2027-01-01/);
});

test('a night train keeps its seconds over midnight, and a section without track stays unknown', () => {
  const { network } = finished(chinaFrom());
  const [before, after] = network.timetables;
  const [id, pattern, , profile, start, numbers, kind] = after.trips[0];
  assert.deepEqual([id, start, numbers, kind], ['night', 1380 * 60, ['K1', 'K4'], 'K']);
  assert.deepEqual(after.profiles[profile], [0, 0, 3000, 3900, 7200, 7800, 10_800, 10_800]);
  const { sections, patterns } = network.paths!;
  assert.deepEqual(byId(network.patterns).get(pattern)!.calls, ['cn-vnp', 'cn-jgk', 'cn-uuh', 'cn-aaa']);
  const track = (at: string) =>
    patterns[at].map((part) =>
      part === null ? null : `${sections[part].from}>${sections[part].to}${sections[part].inferred ? '?' : ''}`,
    );
  assert.deepEqual(track(pattern), ['cn-vnp>cn-jgk', 'cn-jgk>cn-uuh?', null]);
  assert.deepEqual(track(before.trips[0][1]), ['cn-vnp>cn-jgk', null, null]);
  assert.equal(sections.length, 2);
});

test('the Chinese map gives a line its stations in order, its track and its depots', () => {
  const { network } = finished(chinaFrom());
  const [line] = network.lines;
  assert.deepEqual([line.role, line.mode], ['infrastructure', 'rail']);
  const along = ['cn-jgk', 'cn-uuh', 'hk-wek'];
  assert.ok([along.join(), along.toReversed().join()].includes(line.places!.join()), line.places!.join());
  const [track] = network.tracks!.read('0');
  assert.deepEqual(
    [track.mode, track.lines, track.use, track.power, track.speed],
    ['high-speed', [line.id], 'main', 'yes', '350'],
  );
  assert.deepEqual(
    network.spots!.map(({ kind, code }) => [kind, code]),
    [
      ['depot', undefined],
      ['junction', 'QQQ'],
    ],
  );
});

fill(join(kept, 'hk-mini'), {
  'network.json': {
    ...city().manifest,
    ...signs('mtr-station', 'mtr-light-rail', 'mtr-line', 'mtr-route', 'td-stop', 'td-route', 'cr-telegraph'),
    id: 'hk-mini',
    regions: ['hk'],
    sources: sources('mtr', 'td', 'map'),
    layers: {
      places: 'mtr',
      services: 'mtr',
      patterns: 'mtr',
      links: 'map',
      exits: 'map',
      paths: 'map',
      plans: 'map',
      graphs: 'map',
      facilities: 'mtr',
    },
  },
  'operators.json': {
    mtr: { codes: [{ scheme: 'operator-name', value: 'MTR' }] },
    'hk-tramways': { codes: [{ scheme: 'operator-name', value: 'Hong Kong Tramways' }] },
  },
});
const point = (name: string, code: string, x: number, y: number, rest: object = {}) => ({
  name,
  zh: '某',
  zhHant: '某',
  codes: [code],
  arrivalCode: code,
  position: at(x, y),
  ...rest,
});
const mtrLine = (line: string, mode: string, name = line) => ({
  line,
  mode,
  name,
  zh: '某线',
  zhHant: '某綫',
  operator: 'MTR',
  color: '#008387',
});
const hongkong = (): Record<string, any> => ({
  'points.json.gz': {
    'hk-awe': point('AsiaWorld-Expo', 'AWE', 0, 0, { fareIds: { AEL: '56' } }),
    'hk-air': point('Airport', 'AIR', 1, 0, { fareIds: { AEL: '47' } }),
    'hk-kow': point('Kowloon', 'KOW', 2, 0, { fareIds: { AEL: '45', TCL: '40' } }),
    'hk-hok': point('Hong Kong', 'HOK', 3, 0, { fareIds: { AEL: '44', TCL: '39' } }),
    'hk-rac': point('Racecourse', 'RAC', 4, 0, { special: true, fareIds: { TCL: '70' } }),
    'hk-001': point('Tuen Mun Ferry Pier', '1', 0, 3, { fareIds: { 507: '1' } }),
    'hk-010': point('Melody Garden', '10', 1, 3, { fareIds: { 507: '10' } }),
  },
  'patterns.json.gz': [
    {
      ...mtrLine('AEL', 'metro', 'Airport Express'),
      id: 'AEL.DT',
      stops: ['hk-awe', 'hk-air', 'hk-kow', 'hk-hok'],
      direction: 'Hong Kong',
    },
    {
      ...mtrLine('TCL', 'metro', 'Tung Chung Line'),
      id: 'TCL.DT',
      stops: ['hk-kow', 'hk-hok'],
      direction: 'Hong Kong',
    },
    {
      ...mtrLine('507', 'light-rail', 'Light Rail 507'),
      id: '507.1',
      stops: ['hk-001', 'hk-010'],
      direction: 'Melody Garden',
    },
  ],
  'surface.json.gz': {
    points: {
      'td-99101': { name: 'Whitty Street', zh: '屈地街', zhHant: '屈地街', position: at(0, 5), codes: ['99101'] },
      'td-99102': { name: 'Water Street', zh: '水街', zhHant: '水街', position: at(1, 5), codes: ['99102'] },
    },
    patterns: [
      {
        id: '4001.1',
        line: '4001',
        mode: 'tram',
        operator: 'Hong Kong Tramways',
        color: '#287768',
        baseFare: 330,
        stops: ['td-99101', 'td-99102'],
        direction: 'Water Street',
        name: 'Whitty Street → Water Street',
        zh: '屈地街 → 水街',
        zhHant: '屈地街 → 水街',
      },
    ],
    calendars: [
      { days: [0, 1, 1, 1, 1, 1, 0], start: '2026-01-01', end: '2099-12-31', exceptions: { '2027-01-01': 2 } },
    ],
    frequencies: { '4001.1': [[0, 360, 420, 480]] },
  },
  'release.json.gz': {
    version: '2027-01-02',
    facilities: {
      categories: { VJ1: ['Guide Paths', '引導徑'] },
      stations: { 40: [['VJ1', 'Concourse', '大堂']], 99: [] },
    },
    sources: {},
  },
  'fares.json.gz': {
    rail: { pairs: { '40:39': 0 }, rates: [[490, 500, 250, 250, 250, 200, 250, 200, 200]] },
    airport: { pairs: { '44:47': 0 }, rates: [[12_000, 12_500, 6000, 6250, null, 6000, 6250, null, null]] },
    light: { pairs: { '1:10': 0 }, rates: [[510, 550, 260, 280, 260, 260, 280, 260, 260]] },
  },
  'links.json.gz': [
    ['hk-wek', 'hk-kow', 300, 'A', 'C1'],
    ['hk-kow', 'hk-wek', 300, 'C1', 'A'],
  ],
  'exits.json.gz': [['hk-kow', 'C1', at(2, 0.1)]],
  'rail.json.gz': { 'TCL/hk-kow/hk-hok': [at(2), at(3)] },
  'indoor.json.gz': {},
  'pedestrian.json.gz': {},
});
const hongkongFrom = () => {
  const folder = temporary();
  fill(folder, hongkong());
  return mtr('hk-mini', folder, {
    stations: [station('hk-wek', '香港西九龙站', at(2.3, 0.1))],
    cities: [],
  } as unknown as AdapterContext);
};

test('a station of Hong Kong has a board for each line, and codes of fares that stay apart', () => {
  const { network } = finished(hongkongFrom());
  const places = byId(network.places);
  const codes = (id: string, scheme: string) =>
    places.get(id)!.codes!.flatMap((code) => (code.scheme === scheme ? [code.value] : []));
  assert.deepEqual(codes('hk-kow', 'mtr-board'), ['AEL-KOW', 'TCL-KOW']);
  assert.deepEqual(codes('hk-rac', 'mtr-board'), ['TCL-RAC']);
  assert.deepEqual(codes('hk-001', 'mtr-board'), ['LR-1']);
  assert.deepEqual([codes('hk-kow', 'mtr-fare-airport'), codes('hk-kow', 'mtr-fare-rail')], [['45'], ['40']]);
  assert.ok(places.get('hk-rac')!.occasional);
  assert.equal(places.get('hk-tram-whitty-street')!.kind, 'stop');
});

test('the Airport Express sells no ride between two stations of the city', () => {
  const { patterns } = hongkongFrom();
  const closed = (id: string) => patterns.find((pattern) => pattern.id === id)!.closed;
  assert.deepEqual(closed('AEL.DT'), [[2, 3]]);
  assert.equal(closed('TCL.DT'), undefined);
});

test('the border station stands in the Hong Kong network under its one identifier', () => {
  const { network } = finished(hongkongFrom());
  const west = byId(network.places).get('hk-wek')!;
  assert.ok(west.border);
  assert.deepEqual(west.codes, [{ scheme: 'cr-telegraph', value: 'XJA' }]);
  assert.deepEqual(network.links, [
    { from: 'hk-kow', to: 'hk-wek', kind: 'walk', metres: 300, exit: 'C1', entry: 'A' },
  ]);
});

test('fares of Hong Kong keep their groups, and a product that is not sold has no price', () => {
  const { network } = finished(hongkongFrom());
  const fares = byId(network.fares);
  assert.deepEqual(fares.get('rail')!.zones, { 'hk-kow': '40', 'hk-hok': '39', 'hk-rac': '70' });
  assert.deepEqual(fares.get('airport')!.lines, ['hk-airport-express']);
  const { products, rates } = fares.get('airport')!;
  assert.equal(rates![0][products.indexOf('student-card')], null);
  assert.deepEqual(fares.get('tram')!.boarding, { 'hk-tram-route-4001': [330] });
  assert.deepEqual(network.facilities, {
    kinds: { VJ1: { en: 'Guide Paths', 'zh-Hant': '引導徑' } },
    places: { 'hk-kow': [['VJ1', { en: 'Concourse', 'zh-Hant': '大堂' }]] },
  });
});

test('trams have posted intervals and no trips that nobody announced', () => {
  const [trams] = hongkongFrom().timetables;
  assert.deepEqual(trams.trips, []);
  assert.deepEqual(trams.headways, { '4001.1': [[0, 21_600, 25_200, 480]] });
  assert.deepEqual(trams.calendars[0].days, [true, true, true, true, true, false, false]);
  assert.deepEqual(trams.calendars[0].removed, ['2027-01-01']);
});

const jp = (name: string, zh: string) => ({ name, zh, zhHant: zh });
fill(join(kept, 'jp-mini'), {
  'network.json': {
    ...city().manifest,
    ...signs('sign'),
    id: 'jp-mini',
    regions: ['jp'],
    language: 'ja',
    currency: 'JPY',
    timezone: 'Asia/Tokyo',
    identifiedBy: ['n02', 'osm', 'route', 'atlas', 'bus'],
    sources: sources('n02', 's12', 'osm', 'feed'),
    layers: {
      places: 'n02',
      labels: 'osm',
      infrastructure: 'n02',
      services: 'osm',
      patterns: 'osm',
      links: 'osm',
      exits: 'osm',
      paths: 'osm',
      tracks: 'osm',
      overview: 'osm',
      plans: 'osm',
      graphs: 'osm',
    },
  },
  'operators.json': {
    'east-railway': {
      codes: [
        { scheme: 'atlas', value: 'east' },
        { scheme: 'n02', value: '東鉄道' },
      ],
    },
    'west-railway': {
      codes: [
        { scheme: 'atlas', value: 'west' },
        { scheme: 'n02', value: '西鉄道' },
      ],
    },
  },
  'holidays.json': { to: '2027-12-31', dates: ['2027-01-11', '2027-02-11'] },
  'names.json': {
    kinds: { Local: called('Local', '普通').names },
    stations: { '東鉄道/二': called('Ni Station', '二站').names },
    hubs: {},
    lines: {},
    services: { r9: called('Express Line', '特急线', '特急線').names },
    routes: {},
    calendars: { Weekday: called('Weekdays', '平日').names, Holiday: called('Holidays', '假日').names },
  },
});
const east = (n: number, local: string, x: number, rest: object = {}) => ({
  ...jp(`East ${n} Station`, `东${n}站`),
  id: `e${n}`,
  operator: 'east',
  local: `${local}駅`,
  n02Codes: [`00${n}`],
  prefecture: 'jp-13',
  position: at(x),
  modes: ['rail'],
  ...rest,
});
const west = (n: number, local: string, x: number, y: number) => ({
  ...east(n, local, x),
  id: `w${n}`,
  operator: 'west',
  position: at(x, y),
  n02Codes: [`10${n}`],
});
const service = (id: string, stops: string[], rest: object = {}) => ({
  ...jp('Main Line', '本线'),
  id: `svc-east-${id}`,
  operator: 'east',
  local: '本線',
  mode: 'rail',
  color: '#ff0000',
  stops,
  ...rest,
});
const japan = (): Record<string, any> => ({
  'directory.json.gz': {
    stations: [
      east(1, '一', 0, { ridership: 500, ridershipYear: 2024 }),
      east(2, '二', 1),
      east(3, '三', 2),
      east(4, '四', 3),
      east(5, '五', 4),
      west(3, '三', 2.1, 0.1),
      west(6, '六', 2.1, 2),
      west(7, '七', 2.1, 4),
    ],
    lines: [
      {
        ...jp('East Main Line', '东本线'),
        id: 'east:main',
        operator: 'east',
        local: '東本線',
        mode: 'rail',
        color: '#ff0000',
        lengthKm: 4.1,
        stations: ['e1', 'e4', 'e2', 'e5', 'e3'],
      },
      {
        ...jp('West Line', '西线'),
        id: 'west:line',
        operator: 'west',
        local: '西線',
        mode: 'subway',
        color: '#0000ff',
        lengthKm: 4.3,
        stations: ['w3', 'w6', 'w7'],
      },
    ],
    hubs: [],
  },
  'network/station-meta.json.gz': { e1: { kana: 'いち', codes: ['E01'] }, lost: { kana: 'x' } },
  'network/network.json.gz': {
    date: '2027-01-01',
    sha256: 'c'.repeat(64),
    cells: [{ file: 'tracks-0', frame: [114, 22, 115, 23], total: 1 }],
  },
  'network/tracks-0.json.gz': [
    {
      id: 5,
      mode: 'subway',
      services: ['svc-east-r1', 'svc-east-r3'],
      path: [at(0), at(1)],
      voltage: '1500',
      tunnel: true,
      bridge: false,
    },
  ],
  'network/services.json.gz': [
    service('r1', ['e1', 'e2', 'w3', 'e4', 'e5'], {
      tiers: [{ ...jp('Rapid', '快速'), local: '快速', stops: ['e5', 'e3', 'e1'] }],
    }),
    service('r2', ['e5', 'w6', 'w7'], { ...jp('Cross Line', '跨线'), local: '直通線' }),
    service('r3', ['e1', 'e2'], { local: '東貨物線' }),
    service('r9', ['e1', 'e5'], { name: 'エクスプレス', local: '特急線' }),
  ],
  'network/through.json.gz': [
    {
      ...jp('East and Cross', '直通'),
      id: 'joint',
      local: '直通',
      operators: ['east', 'west'],
      services: ['svc-east-r1', 'svc-east-r2', 'svc-east-r3'],
      note: 'Trains run through',
    },
  ],
  'network/service-shapes-0.json.gz': {
    'svc-east-r1': [
      [at(0), at(2)],
      [at(4), at(2)],
    ],
  },
  'network/overview.json.gz': [
    ['svc-east-r1', '#ff0000', 'rail', [[at(0), at(4)]]],
    ['svc-east-r3', '#ff0000', 'rail', []],
  ],
  'schedules/index.json.gz': {},
  'schedules/feed.json.gz': {
    id: 'feed',
    operator: 'east',
    version: '2026-12-01',
    sha256: 'd'.repeat(64),
    calendars: [
      { id: 'wd', label: 'Weekday', local: '平日', days: [1, 1, 1, 1, 1, 0, 0] },
      { id: 'hd', label: 'Holiday', local: '休日', days: [0, 0, 0, 0, 0, 1, 1] },
    ],
    stops: Object.fromEntries(
      ['e1', 'e2', 'e3', 'e4', 'e5'].map((key) => [
        `f-${key}`,
        { name: key, local: key, station: key, position: at(0) },
      ]),
    ),
    routes: [{ id: '1', name: 'Main', local: '本線', service: 'svc-east-r1' }],
    profiles: [
      [
        ['f-e1', 0, 0],
        ['f-e2', 2, 3],
        ['f-e2', 5, 6],
        ['f-e3', 8, 8],
      ],
    ],
    runs: [
      [0, 0, 0, 1430, 'Local', 'f-e3', '101'],
      [0, 1, 0, 600, 'Local', 'f-e3'],
    ],
  },
  'fares/feed.json.gz': {
    feed: 'feed',
    operator: 'east',
    issued: '2026-10-01',
    keys: ['f-e1', 'f-e2', 'f-e3'],
    pairs: {
      0: [
        [1, 200, 190],
        [2, 260, 250],
      ],
      1: [[0, 200, 190]],
    },
  },
  'access/exits.json.gz': {
    e1: [{ position: at(0, 0.1), ref: 'A1', local: '北口', wheelchair: false, elevator: true }],
  },
  'access/walks.json.gz': [
    { from: 'e3', to: 'w3', metres: 150, minutes: 4, source: 'osm', separateGates: true, stepFree: false },
    { from: 'e5', to: 'w7', metres: 900, minutes: 15, source: 'hand', separateGates: false },
  ],
});
const japanese = (id: string, zh: string, ja: string, position: Station['position'], rest?: Partial<Station>) => {
  const { names, ...entry } = station(id, zh, position, rest);
  return { ...entry, names: { ...names, ja }, local: ['ja'] };
};
const japanFrom = () => {
  const folder = temporary();
  fill(folder, japan());
  return finished(
    mlit('jp-mini', folder, {
      stations: [
        japanese('jp-san', '三站', '三駅', at(2.05), { city: 'jp-tokyo' }),
        japanese('jp-ichi', '一站', '一駅', at(0)),
      ],
      cities: [],
    } as unknown as AdapterContext),
  );
};

test('stations of two operators under one name are parts of the directory station and never one', () => {
  const { network, ids } = japanFrom();
  const places = byId(network.places);
  const parts = [ids.get('e3')!, ids.get('w3')!].map((id) => places.get(id)!);
  assert.notEqual(parts[0].id, parts[1].id);
  assert.deepEqual(
    parts.map(({ parent, operators }) => [parent, operators]),
    [
      ['jp-san', ['east-railway']],
      ['jp-san', ['west-railway']],
    ],
  );
  assert.deepEqual([places.get('jp-san')!.kind, places.get('jp-san')!.operators], ['complex', undefined]);
  assert.deepEqual([ids.get('e1'), places.get('jp-ichi')!.parent], ['jp-ichi', undefined]);
  assert.deepEqual(places.get('jp-ichi')!.riders, { year: 2024, daily: 500 });
  assert.deepEqual(network.labels, { 'jp-ichi': { reading: 'いち', codes: [{ scheme: 'sign', value: 'E01' }] } });
  assert.deepEqual(places.get(ids.get('e2')!)!.names, { ...called('Ni Station', '二站').names, ja: '二駅' });
});

test('a service calls at the stations of its own operator, in the order of the track', () => {
  const { network, ids } = japanFrom();
  const calls = (id: string) => network.patterns.find((pattern) => pattern.id === `${ids.get('svc-east-r1')}.${id}`)!;
  const along = ['e1', 'e2', 'e3', 'e4', 'e5'].map((key) => ids.get(key)!);
  assert.deepEqual(calls('1').calls, along);
  assert.deepEqual([calls('2').names!.en, calls('2').calls], ['Rapid', [along[0], along[2], along[4]]]);
  const track = network.lines.find(({ id }) => id === ids.get('east:main'))!;
  assert.deepEqual(track.places!.toSorted(), along.toSorted());
  assert.ok([along.join(), along.toReversed().join()].includes(track.places!.join()));
});

test('a service refers to a statutory line only when it runs along it', () => {
  const { network, ids } = japanFrom();
  const over = (key: string) => network.lines.find(({ id }) => id === ids.get(key))!.over;
  assert.deepEqual(over('svc-east-r1'), [ids.get('east:main')]);
  assert.deepEqual(over('svc-east-r2'), undefined);
  assert.deepEqual(over('corridor:joint'), [ids.get('svc-east-r1'), ids.get('svc-east-r2')]);
});

test('freight lines are no service, and a name by hand stands in for one in kana', () => {
  const { network, ids } = japanFrom();
  assert.ok(!ids.has('svc-east-r3'));
  assert.deepEqual(network.tracks!.read('tracks-0')[0], {
    id: 5,
    mode: 'metro',
    lines: [ids.get('svc-east-r1')],
    path: [at(0), at(1)],
    power: '1500 V',
    tunnel: true,
  });
  assert.equal(network.overview!.length, 1);
  const { names, local } = network.lines.find(({ id }) => id === ids.get('svc-east-r9'))!;
  assert.deepEqual(names, { ...called('Express Line', '特急线', '特急線').names, ja: '特急線' });
  assert.deepEqual(local, ['ja']);
});

test('a Japanese timetable knows holidays, a wait at a platform and trains without a number', () => {
  const { network, ids } = japanFrom();
  const [{ calendars, patterns, profiles, trips, kinds, only }] = network.timetables as any[];
  assert.deepEqual(
    calendars.map(({ names, days, added, removed }) => [names.en, days.filter(Boolean).length, added, removed]),
    [
      ['Weekdays', 5, undefined, ['2027-01-11', '2027-02-11']],
      ['Holidays', 2, ['2027-01-11', '2027-02-11'], undefined],
    ],
  );
  assert.deepEqual(
    patterns[0].calls,
    ['e1', 'e2', 'e3'].map((key) => ids.get(key)),
  );
  assert.deepEqual(profiles, [[0, 0, 120, 360, 480, 480]]);
  assert.deepEqual(trips, [
    ['', 'feed.1', 0, 0, 85_800, ['101'], 'Local'],
    ['', 'feed.1', 1, 0, 36_000, undefined, 'Local'],
  ]);
  assert.deepEqual(Object.keys(kinds), ['Local']);
  assert.equal(only, undefined);
});

test('Japanese walks, doors and fares say what is known and nothing more', () => {
  const { network, ids } = japanFrom();
  const id = (key: string) => ids.get(key);
  assert.deepEqual(network.links, [
    { from: id('e3'), to: id('w3'), kind: 'transfer', metres: 150, seconds: 240, paid: false, stepFree: false },
    { from: id('e5'), to: id('w7'), kind: 'transfer', metres: 900, seconds: 900, paid: true, estimated: true },
  ]);
  assert.deepEqual(network.exits, [
    { place: 'jp-ichi', position: at(0, 0.1), ref: 'A1', names: { ja: '北口' }, stepFree: false, lift: true },
  ]);
  const [fare] = network.fares;
  assert.deepEqual([fare.products, fare.from], [['ticket', 'ic'], '2026-10-01']);
  assert.deepEqual(fare.rates![fare.pairs!['f-e1:f-e3']], [260, 250]);
  assert.equal(fare.zones![id('e3')!], 'f-e3');
});

const ferries = (): Record<string, any> => ({
  'network.json': {
    ...city().manifest,
    ...signs('atlas'),
    id: 'by-hand',
    regions: ['xx'],
    timezone: 'UTC',
    numbers: undefined,
    sources: sources('operators'),
    layers: { places: 'operators', services: 'operators', patterns: 'operators', links: 'operators' },
  },
  'operators.json': { 'ferry-co': {} },
  'lines.json': [
    {
      id: 'xx-ferry',
      mode: 'ferry',
      ...called('Pier Ferry', '码头渡轮', '碼頭渡輪'),
      operator: 'ferry-co',
      color: '#00888A',
      calls: ['xx-pier', 'xx-port'],
      transitOnly: true,
      suspended: true,
      sources: ['https://example.com/ferry'],
      checked: '2026-12-30',
    },
    {
      id: 'xx-train',
      mode: 'rail',
      ...called('Airport Train', '机场列车', '機場列車'),
      operator: 'ferry-co',
      calls: ['xx-main', 'xx-stop', 'xx-pier'],
      partial: true,
      trains: { forward: [{ number: '1', days: [1, 7] }], from: '2026-07-01' },
      sources: ['https://example.com/train'],
      checked: '2027-01-01',
    },
  ],
  'places.json': {
    'xx-pier': { kind: 'port', ...called('Pier', '码头', '碼頭'), position: at(1) },
    'xx-port': { kind: 'port', ...called('Port', '港口') },
    'xx-stop': { kind: 'stop', ...called('Stop', '车站', '車站'), position: at(0.5) },
  },
  'links.json': [['xx-main', 'xx-pier']],
});
function byHand(files = ferries()) {
  const folder = temporary();
  fill(join(folder, 'by-hand'), files);
  return list('by-hand', join(folder, 'by-hand'), {
    stations: [station('xx-main', '总站', at(0), { city: 'xx-city' })],
    cities: [],
    kept: folder,
  } as unknown as AdapterContext);
}

test('a network kept by hand has its identifiers from the files, and its stations from the directory', () => {
  const { network, ids } = finished(byHand());
  assert.ok([...ids].every(([key, id]) => key === id));
  assert.deepEqual(
    network.places.map(({ id, kind, names, city: where, position }) => [id, kind, names.en, where, position]),
    [
      ['xx-pier', 'port', 'Pier', undefined, at(1)],
      ['xx-port', 'port', 'Port', undefined, undefined],
      ['xx-main', 'station', 'main Station', 'xx-city', at(0)],
      ['xx-stop', 'stop', 'Stop', undefined, at(0.5)],
    ],
  );
  assert.equal(network.versions.operators.version, '2027-01-01');
});

test('what people wrote about a line stays with it: who may ride, whether it runs, its trains and its evidence', () => {
  const { lines, patterns } = byHand();
  const [ferry, train] = lines;
  assert.deepEqual(
    [ferry.mode, ferry.transitOnly, ferry.suspended, ferry.sources, ferry.checked],
    ['ferry', true, true, ['https://example.com/ferry'], '2026-12-30'],
  );
  assert.ok(!('transitOnly' in train) && !('suspended' in train));
  assert.deepEqual(patterns, [
    { id: 'xx-ferry.1', lines: ['xx-ferry'], calls: ['xx-pier', 'xx-port'], both: true },
    {
      id: 'xx-train.1',
      lines: ['xx-train'],
      calls: ['xx-main', 'xx-stop', 'xx-pier'],
      both: true,
      partial: true,
      trains: { forward: [{ number: '1', days: [1, 7] }], from: '2026-07-01' },
    },
  ]);
});

test('a change by hand is measured between its places, goes both ways and passes the gates', () => {
  const [{ metres, ...link }] = byHand().links;
  assert.deepEqual(link, { from: 'xx-main', to: 'xx-pier', kind: 'transfer', paid: false, estimated: true });
  assert.ok(metres > 1000 && metres < 1060);
  const files = ferries();
  files['links.json'] = [['xx-main', 'xx-port']];
  assert.throws(() => byHand(files), /by-hand: the change from xx-main to xx-port needs two positions/);
});

test('a call by hand at a place that nobody knows stops the import', () => {
  const files = ferries();
  files['lines.json'][0].calls.push('xx-nowhere');
  assert.throws(() => byHand(files), /by-hand: no place is called xx-nowhere/);
});
