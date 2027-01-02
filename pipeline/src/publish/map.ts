import { createHash } from 'node:crypto';
import type { MapCell, MapPoint } from '../formats.ts';
import type { Source } from '../load.ts';
import type { Stores } from '../stores.ts';
import { positionError } from '../subjects/subject.ts';

const limit = 2048;

export function mapFiles(
  { stations, organizations, hotels }: Pick<Source, 'stations' | 'organizations' | 'hotels'>,
  stores: Stores,
) {
  const files = new Map<string, string>();
  const cells: MapCell[] = [];
  const points: MapPoint[] = [];
  function publish(layer: MapCell['layer']) {
    if (points.length) cut(points, layer);
    points.length = 0;
  }
  for (const { id, type, region, position, names, local } of stations.all)
    points.push({ id, type, region, position, names, local });
  for (const type of ['university', 'hospital'] as const) {
    const rows = type === 'university' ? organizations.universities.all : organizations.hospitals.all;
    for (const { id, region, position, names, local, near, brand } of rows)
      if (!near) points.push({ id, type, region, position, names, local, brand });
  }
  publish('landmarks');
  for (const [brand, rows] of hotels)
    for (const { id, region, position, names, local } of rows)
      points.push({ id, type: 'hotel', region, position, names, local, brand });
  for (const [brand, places] of stores)
    for (const [region, rows] of places)
      for (const { id, position, names = {}, local } of rows) {
        if (positionError(position)) throw new Error(`Invalid store position for ${brand} ${region} ${id}`);
        points.push({ id, type: 'store', region, position, names, local, brand });
      }
  publish('businesses');

  function cut(rows: MapPoint[], layer: MapCell['layer']) {
    let west = 180,
      east = -180,
      south = 90,
      north = -90;
    for (const {
      position: [x, y],
    } of rows) {
      west = Math.min(west, x);
      east = Math.max(east, x);
      south = Math.min(south, y);
      north = Math.max(north, y);
    }
    if (rows.length > limit) {
      const axis = east - west > north - south ? 0 : 1;
      const middle = Math.floor(rows.length / 2);
      rows.sort((a, b) => a.position[axis] - b.position[axis]);
      cut(rows.slice(0, middle), layer);
      cut(rows.slice(middle), layer);
      return;
    }
    const data = JSON.stringify(rows);
    const id = createHash('sha256').update(data).digest('hex').slice(0, 16);
    cells.push({ west, south, east, north, id, layer });
    files.set(`catalog/map/${id}.json`, data);
  }
  files.set('catalog/map/index.json', JSON.stringify(cells));
  return files;
}
