import type { Airport, MapPoint as DirectoryPoint, PageCity } from 'atlas-pipeline/formats';
import type { AccessPoint } from '../access.ts';
import { sizeOf } from './directory.ts';
import type { Route } from './route.ts';

export type { Viewport } from 'atlas-pipeline/formats';
export type MapPoint = Omit<DirectoryPoint, 'type'> & {
  type: DirectoryPoint['type'] | AccessPoint['kind'] | 'bus' | 'spot';
  /** The network it is a place of. */
  network?: string;
};

export function pointRoute({ network, type, region, brand, id }: MapPoint): Route {
  if (network) return { network, [type === 'spot' ? 'spot' : 'stop']: id };
  if (type === 'entrance' || type === 'gate' || type === 'facility') return { place: region, access: id };
  if (type === 'hotel' || type === 'store') return { place: region, id: brand, [type]: id };
  if (type === 'hospital' || type === 'university') return { place: region, [type]: id };
  return { place: region, station: id };
}

export const pointKey = ({ type, region, brand, id }: MapPoint) => [type, region, brand, id].join('/');

export function locationsOf(points: MapPoint[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: points
      .filter((point) => !point.near)
      .map((point) => {
        const { type, name, zh, zhHant, position } = point;
        return {
          type: 'Feature',
          properties: { code: pointKey(point), type, name, zh, zhHant },
          geometry: { type: 'Point', coordinates: position },
        };
      }),
  };
}

export function citiesOf(cities: PageCity[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: cities.map(({ id, name, zh, zhHant, population = 0, position }) => ({
      type: 'Feature',
      properties: { code: id, name, zh, zhHant, population },
      geometry: { type: 'Point', coordinates: position },
    })),
  };
}

/** An airport goes by its IATA code from afar, and by its name when it has none. */
export function airportsOf(airports: Airport[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: airports.map((airport) => {
      const { id, iata, name, zh, zhHant, position } = airport;
      return {
        type: 'Feature',
        properties: { code: id, ...(iata ? { iata } : {}), name, zh, zhHant, rank: sizeOf(airport) },
        geometry: { type: 'Point', coordinates: position },
      };
    }),
  };
}
