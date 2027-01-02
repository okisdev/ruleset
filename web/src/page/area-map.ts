import { request } from '@okisdev/foundation';
import { holds } from 'atlas-pipeline/distance';
import type { PageCity } from 'atlas-pipeline/formats';
import { titleOf } from 'atlas-pipeline/languages';
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl';
import { areaRegions, type Area, type AreaFile, type AreaFeature } from '../areas.ts';
import type { Palette } from './style.ts';
import type { Words } from './words/en.ts';

export async function readAreas(region: string): Promise<AreaFile> {
  if (!areaRegions.has(region)) throw new Error('Unknown area file');
  const answer = await request(new URL(`/areas/${region}.json`, location.origin), {
    limit: 16 * 1024 * 1024,
    within: 10_000,
    redirects: 'refuse',
  });
  const file = answer.json() as AreaFile;
  if (
    file?.type !== 'FeatureCollection' ||
    !Array.isArray(file.features) ||
    !file.features.length ||
    !file.features.every(
      ({ properties: p, geometry }) =>
        p?.region === region &&
        (p.level === 'region' || p.level === 'district') &&
        typeof p.id === 'string' &&
        p.id.startsWith(region + '-') &&
        typeof p.names?.en === 'string' &&
        p.names.en.length > 0 &&
        p.frame?.length === 4 &&
        p.frame.every(Number.isFinite) &&
        p.center?.length === 2 &&
        p.center.every(Number.isFinite) &&
        (geometry?.type === 'Polygon' || geometry?.type === 'MultiPolygon') &&
        Array.isArray(geometry.coordinates) &&
        geometry.coordinates.length,
    )
  )
    throw new Error('Invalid area file');
  return file;
}

export function regionOf(city: PageCity, areas?: AreaFile) {
  if (!city.subdivision) return;
  return areas?.features.find(
    ({ properties: area }) =>
      area.level === 'region' && area.region === city.region && area.subdivision === city.subdivision,
  )?.properties;
}

export function citiesIn(area: Area, cities: readonly PageCity[]) {
  return cities.filter(
    (city) =>
      city.region === area.region &&
      (area.level === 'district'
        ? city.id === area.city
        : Boolean(area.subdivision && area.subdivision === city.subdivision)),
  );
}

export function areasAt(areas: AreaFile, city?: string) {
  const level = city || !areas.features.some((f) => f.properties.level === 'region') ? 'district' : 'region';
  return areas.features
    .map((f) => f.properties)
    .filter((area) => area.level === level && (!city || area.city === city));
}

export function areasForMap(areas: AreaFile | undefined, { tag }: Pick<Words, 'tag'>): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const { geometry, properties } of areas?.features ?? []) {
    const { id, level, center } = properties;
    features.push({ type: 'Feature', geometry, properties: { id, level } });
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: center },
      properties: { id, level, title: titleOf(properties, tag) },
    });
  }
  return { type: 'FeatureCollection', features };
}

export const areaLayers = (palette: Palette, words: Words): LayerSpecification[] => {
  const selected: ExpressionSpecification = ['==', ['get', 'id'], ['global-state', 'area']];
  const hovered: ExpressionSpecification = ['boolean', ['feature-state', 'hover'], false];
  return (['region', 'district'] as const).flatMap((level): LayerSpecification[] => {
    const district = level === 'district';
    const common = { source: 'areas', minzoom: district ? 8 : 3.5 };
    const here: ExpressionSpecification = ['==', ['get', 'level'], level];
    const shape: ExpressionSpecification = ['all', here, ['==', ['geometry-type'], 'Polygon']];
    return [
      {
        ...common,
        id: level + '-fill',
        type: 'fill',
        filter: shape,
        paint: {
          'fill-color': palette.accent,
          'fill-opacity': ['case', selected, 0.13, hovered, 0.08, 0],
        },
      },
      {
        ...common,
        id: level + '-line',
        type: 'line',
        filter: shape,
        paint: {
          'line-color': ['case', selected, palette.accent, palette.quiet],
          'line-opacity': ['case', selected, 1, hovered, 0.8, 0.4],
          'line-width': ['case', selected, 2, district ? 0.75 : 1],
          ...(district && { 'line-dasharray': [4, 3] }),
        },
      },
      {
        ...common,
        id: level + '-name',
        type: 'symbol',
        minzoom: district ? 9 : 4,
        maxzoom: district ? 14 : 8.5,
        filter: ['all', here, ['==', ['geometry-type'], 'Point']],
        layout: {
          'text-field': ['get', 'title'],
          'text-font': words.stack,
          'text-size': district ? 12 : 13,
          'text-padding': 12,
        },
        paint: {
          'text-color': ['case', selected, palette.accent, palette.quiet],
          'text-halo-color': palette.land,
          'text-halo-width': 1.5,
        },
      },
    ];
  });
};

export function inArea({ geometry, properties }: AreaFeature, [x, y]: [number, number]) {
  const [west, south, east, north] = properties.frame;
  if (x < west || x > east || y < south || y > north) return false;
  return holds(geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates, x, y);
}
