import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { Named } from 'atlas-pipeline/formats';
import regions from './area-regions.json' with { type: 'json' };

export const areaRegions = new Set<string>(regions);

export interface Area extends Named {
  id: string;
  region: string;
  level: 'region' | 'district';
  subdivision?: string;
  city?: string;
  center: [number, number];
  frame: [number, number, number, number];
}

export type AreaFeature = Feature<Polygon | MultiPolygon, Area>;
export type AreaFile = FeatureCollection<Polygon | MultiPolygon, Area> & { notice: string };
