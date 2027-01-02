/**
 * Cuts the base map into vector tiles from Natural Earth, which is in the public domain. Run it by hand after changing a layer:
 * node web/ground.mjs [download cache directory]
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GeoJSONVT } from '@maplibre/geojson-vt';
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import { replace } from '@okisdev/foundation/node';
import { request } from '@okisdev/foundation';

const RELEASE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/';
const SOURCES = {
  admin_0_map_units: '57da82be755f4afccd8f3b14251bb2752f5df1395f47d2d86f817470c4a48862',
  admin_0_boundary_lines_land: '74d9c16229c095fde65943a9919e337682f044bcebccb120764f38edf3b70f4a',
  admin_1_states_provinces_lines: '1a1f30ccaaf4cc9c4bde34266f0b8cbb955d3a4cf254b756912255f2ec7c75b6',
  lakes: '2d036f53dedec578001c5c30c2959ee7d4eebc1306900fa4367c49929ec8f2d9',
  railroads: 'a0962d7866060ae3e24df255f6d662389ac9ba7e0df40cf329c2281190b861e6',
};
const DEEPEST = 5;
const OUTPUT = fileURLToPath(new URL('./public/ground/', import.meta.url));
const PLACES = fileURLToPath(new URL('./src/page/places.json', import.meta.url));
const cache = process.argv[2];

async function read(name) {
  const file = `ne_10m_${name}.geojson`;
  const kept = cache && join(cache, file);
  const text =
    kept && existsSync(kept)
      ? readFileSync(kept)
      : Buffer.from((await request(RELEASE + file, { within: 120_000, limit: 128 * 1024 * 1024 })).body);
  if (createHash('sha256').update(text).digest('hex') !== SOURCES[name])
    throw new Error(`${file} is not the reviewed version`);
  return JSON.parse(text).features;
}

/** Units without a code of their own that belong to a territory of the catalog. */
const PART_OF = {
  Somaliland: 'so',
  'N. Cyprus': 'cy',
  'Cyprus U.N. Buffer Zone': 'cy',
  Dhekelia: 'cy',
  Akrotiri: 'cy',
  'Korean DMZ (south)': 'kr',
  'Korean DMZ (north)': 'kp',
  'USNB Guantanamo Bay': 'cu',
};
const codeOf = ({ ISO_A2_EH: code, NAME: name }) => (/^[A-Z]{2}$/.test(code) ? code.toLowerCase() : PART_OF[name]);

function measure(ring) {
  let [x, y, total] = [0, 0, 0];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const cross = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    total += cross;
    x += (ring[j][0] + ring[i][0]) * cross;
    y += (ring[j][1] + ring[i][1]) * cross;
  }
  return { area: Math.abs(total / 2), middle: [x / (3 * total), y / (3 * total)] };
}
const round = (value) => Math.round(value * 100) / 100;

/** A point to label each territory at, and the frame of its main land to fly to. */
function placesOf(units) {
  const territories = new Map();
  for (const { properties, geometry } of units) {
    const code = codeOf(properties);
    if (code && code !== 'aq') territories.set(code, [...(territories.get(code) ?? []), { properties, geometry }]);
  }
  return [...territories]
    .map(([code, members]) => {
      const rings = members.flatMap(({ geometry }) =>
        (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).map(([ring]) => ring),
      );
      const parts = rings.map((ring) => ({ ring, ...measure(ring) })).sort((a, b) => b.area - a.area);
      const [{ middle, area }] = parts;
      const main = parts.filter((part) => part.area >= area * (area > 50 ? 0.4 : 0.15)).flatMap(({ ring }) => ring);
      /* The far side of the date line continues past 180 degrees, next to the rest of its country. */
      const xs = main.map(([x]) => (middle[0] - x > 180 ? x + 360 : x - middle[0] > 180 ? x - 360 : x));
      const ys = main.map(([, y]) => y);
      const [{ properties }] = members;
      return {
        code,
        center: (members.length === 1 ? [properties.LABEL_X, properties.LABEL_Y] : middle).map(round),
        size: round(area),
        frame: [xs, ys]
          .map((all) => all.reduce((low, value) => Math.min(low, value)))
          .concat([xs, ys].map((all) => all.reduce((high, value) => Math.max(high, value))))
          .map(round),
      };
    })
    .sort((a, b) => (a.code < b.code ? -1 : 1));
}

const thin = (features, properties, from) =>
  features.flatMap((feature) => {
    const kept = properties(feature.properties);
    return kept
      ? [{ type: 'Feature', properties: { ...kept, from: from(feature.properties) }, geometry: feature.geometry }]
      : [];
  });

const [units, borders, provinces, lakes, rails] = await Promise.all(Object.keys(SOURCES).map(read));
const outline = new GeoJSONVT(
  { type: 'FeatureCollection', features: units },
  { maxZoom: 1, indexMaxZoom: 0, extent: 1024, tolerance: 2, buffer: 0 },
).getTile(0, 0, 0);
const path = outline.features.flatMap(({ geometry }) => geometry.map((ring) => 'M' + ring.join(' ') + 'Z')).join('');
await replace(
  fileURLToPath(new URL('./src/page/overview.svg', import.meta.url)),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path d="${path}"/></svg>\n`,
);
/** `from` is the first level of tiles that holds the feature. */
const layers = {
  territory: thin(
    units,
    (unit) => (codeOf(unit) ? { code: codeOf(unit) } : {}),
    () => 0,
  ),
  lake: thin(
    lakes,
    () => ({}),
    ({ min_zoom: zoom }) => zoom - 1,
  ),
  border: thin(
    borders,
    () => ({}),
    () => 0,
  ),
  province: thin(
    provinces,
    () => ({}),
    ({ MIN_ZOOM: zoom }) => Math.max(3, zoom - 2.5),
  ),
  rail: thin(
    rails,
    ({ scalerank }) => (scalerank < 10 ? {} : undefined),
    ({ scalerank }) => Math.min(5, scalerank - 1),
  ),
};

rmSync(OUTPUT, { recursive: true, force: true });
const indexes = Object.entries(layers).map(([name, features]) => [
  name,
  new GeoJSONVT(
    { type: 'FeatureCollection', features },
    { maxZoom: DEEPEST, indexMaxZoom: DEEPEST, indexMaxPoints: 0, tolerance: 1, buffer: 64 },
  ),
]);
let bytes = 0;
for (let z = 0; z <= DEEPEST; z++) {
  for (let x = 0; x < 2 ** z; x++) {
    mkdirSync(join(OUTPUT, `${z}/${x}`), { recursive: true });
    for (let y = 0; y < 2 ** z; y++) {
      const tile = {};
      for (const [name, index] of indexes) {
        const cut = index.getTile(z, x, y);
        const features =
          cut?.features
            .filter(({ tags }) => tags.from <= z)
            .map(({ tags: { from, ...tags }, ...feature }) => ({ ...feature, tags })) ?? [];
        if (features.length) tile[name] = { ...cut, features };
      }
      const data = fromGeojsonVt(tile, { version: 2 });
      bytes += data.length;
      await replace(join(OUTPUT, `${z}/${x}/${y}.pbf`), data);
    }
  }
}
const places = placesOf(units);
await replace(PLACES, `[\n${places.map((place) => JSON.stringify(place)).join(',\n')}\n]\n`);
console.log(`${places.length} territories, ${(bytes / 1e6).toFixed(1)} MB of tiles.`);
