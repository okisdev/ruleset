import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request } from '@okisdev/foundation';
import { replace } from '@okisdev/foundation/node';
import { accessBounds } from './src/access.ts';

const snapshot = '2027-01-01T00:00:00Z';
const notice = '© OpenStreetMap contributors · ODbL 1.0 · https://www.openstreetmap.org/copyright';
const endpoint = 'https://overpass-api.de/api/interpreter';
const cache = process.argv[2];
const root = fileURLToPath(new URL('../', import.meta.url));

// The query boxes use Overpass order, south, west, north, east.
const cities = {
  cn: [30.98, 121.15, 31.46, 121.85],
  hk: [22.22, 113.9, 22.485, 114.3],
  jp: [35.53, 139.55, 35.85, 139.94],
  tw: [24.9, 121.21, 25.18, 121.67],
  us: [40.54, -74.05, 40.91, -73.7],
};
const airports = {
  cn: {
    'cn-shanghai-hongqiao-international-airport': [31.181, 121.32, 31.21, 121.347],
    'cn-shanghai-pudong-international-airport': [31.12, 121.783, 31.166, 121.828],
  },
  hk: { 'hk-hong-kong-international-airport': [22.293, 113.9, 22.332, 113.948] },
  jp: {
    'jp-tokyo-haneda-international-airport': [35.537, 139.761, 35.56, 139.796],
    'jp-narita-international-airport': [35.756, 140.378, 35.783, 140.399],
  },
  tw: {
    'tw-taiwan-taoyuan-international-airport': [25.065, 121.21, 25.094, 121.254],
    'tw-taipei-songshan-international-airport': [25.063, 121.546, 25.076, 121.565],
  },
  us: {
    'us-john-f-kennedy-international-airport': [40.627, -73.811, 40.662, -73.747],
    'us-newark-liberty-international-airport': [40.675, -74.195, 40.705, -74.158],
    'us-laguardia-airport': [40.762, -73.888, 40.78, -73.852],
  },
};

async function extract(code, box) {
  const file = cache && join(cache, code + '-' + snapshot.slice(0, 10) + '.json');
  const selection = cities[code]
    ? `node["railway"="subway_entrance"](${box})->.gates;rel(bn.gates)["public_transport"="stop_area"]->.areas;(.gates;.areas;node(r.areas)["railway"="station"];way(r.areas)["railway"="station"];);out meta;`
    : `(node["aeroway"~"^(gate|terminal|lounge|check_in)$"](${box});node["amenity"~"^(lounge|baggage_claim|baggage_wrap|left_luggage|information|drinking_water|toilets|shower|atm)$"](${box});node["tourism"="information"](${box});node["aeroway"="security_control"](${box}););out meta;way["aeroway"="terminal"](${box});out geom;`;
  const query = new URLSearchParams({ data: `[out:json][date:"${snapshot}"][timeout:45];${selection}` });
  const kept = file && existsSync(file);
  const bytes = kept
    ? readFileSync(file)
    : (
        await request(endpoint + '?' + query, {
          headers: { 'user-agent': 'AtlasDirectory/1.0 (atlas.harisfox.com)' },
          within: 60_000,
          limit: 32 * 1024 * 1024,
        })
      ).body;
  const { remark, elements } = JSON.parse(new TextDecoder().decode(bytes));
  if (remark || !elements?.length || elements.some((e) => e.timestamp > snapshot))
    throw new Error(`Invalid extract for ${code}`);
  if (!kept && file) await replace(file, bytes);
  return elements;
}

function point(node, kind, names, ref) {
  const { id, lon, lat, tags } = node;
  const [english, simplified, traditional] = names;
  return {
    id: 'osm-' + id,
    names: { en: english, 'zh-Hans': simplified, 'zh-Hant': traditional },
    position: [lon, lat],
    kind,
    ref,
    level: tags.level,
    source: 'https://www.openstreetmap.org/node/' + id,
  };
}

const open = ({ tags }) =>
  (!tags.access || ['yes', 'public', 'permissive'].includes(tags.access)) &&
  !['no', 'private'].includes(tags.foot) &&
  !['no', 'emergency', 'service', 'private'].includes(tags.entrance) &&
  !tags.construction &&
  !tags.disused &&
  !tags.abandoned &&
  !/closed|停用|关闭|封閉|閉鎖|施工中/i.test([tags.ref, tags.name, tags['name:en'], tags.description].join(' '));

function hkStation(point, exits) {
  if (!point.ref) return;
  const [x, y] = point.position;
  const close = exits.filter(
    ({ ref, position: [lng, lat] }) => ref === point.ref && Math.hypot((lng - x) * 103000, (lat - y) * 111000) < 14,
  );
  if (close.length === 1) return close[0].place;
}
function entrances(region, rows) {
  const exits =
    region === 'hk'
      ? JSON.parse(readFileSync(join(root, 'dist/latest/catalog/transport/hk-transit/exits.json'), 'utf8'))
      : [];
  const { stations } = JSON.parse(readFileSync(join(root, 'dist/latest/catalog/stations', region + '.json'), 'utf8'));
  const byQid = Map.groupBy(
    stations.filter((s) => s.wikidata),
    (s) => s.wikidata,
  );
  const claims = new Map(
    rows.filter((r) => r.tags?.railway === 'station').map((r) => [r.type + r.id, r.tags.wikidata]),
  );
  const parents = new Map();
  const stopAreas = new Map(
    region === 'hk'
      ? [
          [13530024, 'hk-suw'],
          [13530025, 'hk-tkw'],
        ]
      : [],
  );
  for (const area of rows.filter((r) => r.type === 'relation' && r.tags?.public_transport === 'stop_area')) {
    const stations = [area.tags.wikidata, ...area.members.map((m) => claims.get(m.type + m.ref))].flatMap(
      (q) => byQid.get(q) ?? [],
    );
    for (const m of area.members) {
      if (m.type !== 'node') continue;
      const ids = parents.get(m.ref) ?? new Set();
      for (const s of stations) ids.add(s.id);
      const named = stopAreas.get(area.id);
      if (named) ids.add(named);
      parents.set(m.ref, ids);
    }
  }
  const [west, south, east, north] = accessBounds[region];
  return rows
    .filter(
      (n) =>
        n.type === 'node' &&
        n.tags?.railway === 'subway_entrance' &&
        open(n) &&
        n.lon >= west &&
        n.lon <= east &&
        n.lat >= south &&
        n.lat <= north,
    )
    .map((n) => {
      const t = n.tags;
      const exit = t.entrance === 'exit';
      const ref = t.ref ?? t['ref:local'] ?? (t.name ?? '').match(/^([A-Za-z]?\d+[A-Za-z]?)$/)?.[1];
      const label = exit ? ['Exit', '出口', '出口'] : ['Metro entrance', '地铁出入口', '地鐵出入口'];
      const names = ref ? label.map((name) => name + ' ' + ref) : label;
      const ids = parents.get(n.id);
      const p = point(n, 'entrance', names, ref);
      return { ...p, station: ids?.size === 1 ? [...ids][0] : !ids?.size ? hkStation(p, exits) : undefined };
    });
}

function contains(way, point) {
  if (way.nodes.includes(point.id)) return true;
  let inside = false;
  const ring = way.geometry;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    if (
      a.lat > point.lat !== b.lat > point.lat &&
      point.lon < ((b.lon - a.lon) * (point.lat - a.lat)) / (b.lat - a.lat) + a.lon
    )
      inside = !inside;
  }
  return inside;
}

const facilities = {
  toilets: ['Toilets', '洗手间', '洗手間'],
  drinking_water: ['Drinking water', '饮用水', '飲用水'],
  atm: ['ATM', '自动柜员机', '自動櫃員機'],
  information: ['Information', '问询处', '查詢處'],
  lounge: ['Lounge', '贵宾室', '貴賓室'],
  shower: ['Shower', '淋浴间', '淋浴間'],
  left_luggage: ['Baggage storage', '行李寄存', '行李寄存'],
  baggage_claim: ['Baggage claim', '行李提取', '行李認領'],
  check_in: ['Check in', '值机柜台', '登機櫃位'],
};

function atAirport(airport, rows) {
  const ways = rows.filter(
    (w) =>
      w.type === 'way' && w.nodes[0] === w.nodes.at(-1) && !w.tags.construction && !w.tags.name?.startsWith('Former'),
  );
  const points = [];
  for (const n of rows) {
    if (n.type !== 'node' || !open(n)) continue;
    const owners = ways.filter((w) => contains(w, n));
    const terminals = new Set(
      owners.flatMap(({ tags: t }) => {
        const name = t['name:en'] ?? t.name ?? '';
        const label = t.ref ?? name.match(/^(?:Narita Airport Terminal |Terminal |T)([A-Z0-9]+)\b/)?.[1];
        return label && /^T?[A-Z0-9]$/.test(label) ? ['T' + label.replace(/^T/, '')] : [];
      }),
    );
    const terminal = terminals.size === 1 ? [...terminals][0] : undefined;
    const t = n.tags;
    const gate = t.aeroway === 'gate' && t.ref;
    if (!gate && !terminal) continue;
    const labels = gate
      ? ['Gate ' + gate, '登机口 ' + gate, '登機閘口 ' + gate]
      : facilities[t.aeroway ?? t.amenity ?? t.tourism];
    if (!labels) continue;
    points.push({ ...point(n, gate ? 'gate' : 'facility', labels, t.ref), airport, terminal });
  }
  return points;
}

const files = [];
for (const [region, box] of Object.entries(cities)) {
  const points = entrances(region, await extract(region, box));
  if (!points.length) throw new Error('No entrances in ' + region);
  for (const [airport, box] of Object.entries(airports[region])) {
    const details = atAirport(airport, await extract(airport, box));
    if (!details.some((p) => p.kind === 'gate')) throw new Error('No gates in ' + airport);
    points.push(...details);
  }
  points.sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const body = `{"notice":${JSON.stringify(region === 'hk' ? notice + ' · Exit associations: Lands Department, Government of the Hong Kong Special Administrative Region, CSDI Portal' : notice)},"snapshot":${JSON.stringify(snapshot)},"points":[\n${points.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`;
  files.push([join(root, 'web/public/access', region + '.json'), body]);
}
for (const [file, body] of files) await replace(file, body);
