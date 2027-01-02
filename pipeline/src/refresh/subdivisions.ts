import { holds } from '../distance.ts';
import { plainName } from '../networks/places.ts';
import { digest } from '../archives.ts';

type Ring = [number, number][];
interface Area {
  code: string;
  names: Set<string>;
  box: [west: number, south: number, east: number, north: number];
  polygons: Ring[][];
}
interface Feature {
  properties: Record<string, string | null>;
  geometry: { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] } | null;
}

/** Natural Earth is in the public domain. */
export const boundaries =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson';
const reviewed = '22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5';

/** Finds the code of ISO 3166-2, without its country, for a point. A point off a simplified coast goes by the name of its state. */
export function subdivisionReader(features: Feature[]) {
  const areas = new Map<string, Area[]>();
  for (const { properties, geometry } of features) {
    const [, country, code] = /^([A-Z]{2})-([A-Z0-9]{1,3})$/.exec(properties.iso_3166_2 ?? '') ?? [];
    if (!country || !geometry) continue;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    const box: Area['box'] = [180, 90, -180, -90];
    for (const [x, y] of polygons.flatMap(([ring]) => ring)) {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
    const names = [properties.name, properties.name_en, ...(properties.name_alt ?? '').split('|')];
    const region = country.toLowerCase();
    if (!areas.has(region)) areas.set(region, []);
    areas
      .get(region)!
      .push({ code, box, polygons, names: new Set(names.flatMap((name) => (name ? [plainName(name)] : []))) });
  }
  return (region: string, [x, y]: [number, number], state?: string) => {
    const known = areas.get(region) ?? [];
    const at = known.find(
      ({ box: [west, south, east, north], polygons }) =>
        x >= west && x <= east && y >= south && y <= north && holds(polygons, x, y),
    );
    const name = state && plainName(state);
    return (at ?? (name ? known.find(({ names }) => names.has(name)) : undefined))?.code;
  };
}

export function readBoundaries(content: Buffer): Feature[] {
  if (digest(content) !== reviewed) throw new Error(`${boundaries} is not the reviewed version`);
  return JSON.parse(content.toString('utf8')).features;
}
