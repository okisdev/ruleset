import type { Airport, MapPoint as DirectoryPoint, PageCity } from 'atlas-pipeline/formats';
import { titleOf } from 'atlas-pipeline/languages';
import type { AccessPoint } from '../access.ts';
import { sizeOf } from './directory.ts';
import type { Route } from './route.ts';
import type { Words } from './words/en.ts';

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

type Reader = Pick<Words, 'tag'>;
export function locationsOf(points: MapPoint[], { tag }: Reader): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: points
      .filter((point) => !point.near)
      .map((point) => {
        return {
          type: 'Feature',
          properties: { code: pointKey(point), type: point.type, title: titleOf(point, tag) },
          geometry: { type: 'Point', coordinates: point.position },
        };
      }),
  };
}

export function citiesOf(cities: PageCity[], { tag }: Reader): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: cities.map((city) => ({
      type: 'Feature',
      properties: { code: city.id, title: titleOf(city, tag), population: city.population ?? 0 },
      geometry: { type: 'Point', coordinates: city.position },
    })),
  };
}

/** An airport goes by its IATA code from afar, and by its name when it has none. */
export function airportsOf(airports: Airport[], { tag }: Reader): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: airports.map((airport) => {
      const { id, iata, position } = airport;
      return {
        type: 'Feature',
        properties: { code: id, ...(iata ? { iata } : {}), title: titleOf(airport, tag), rank: sizeOf(airport) },
        geometry: { type: 'Point', coordinates: position },
      };
    }),
  };
}
