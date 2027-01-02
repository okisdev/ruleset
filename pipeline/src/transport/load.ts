import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { kilometers } from '../distance.ts';
import type { Names, Station } from '../formats.ts';
import { loadIdentities } from './identity.ts';
import type { Place } from './model.ts';
import { kept, networkIds, readJson, readNetwork, type Stored } from './store.ts';
import { type Known, validate } from './validate.ts';

export const subdivisionFile = join(kept, 'subdivisions.json');
export const loadSubdivisions = (): Record<string, Names> =>
  existsSync(subdivisionFile) ? readJson(subdivisionFile) : {};

export interface Directory {
  brands: Iterable<{ id: string }>;
  stations: Station[];
  cities: Iterable<{ id: string }>;
}
const ids = (entries: Iterable<{ id: string }>) => new Set([...entries].map(({ id }) => id));
export function knownTo(id: string, { brands, stations, cities }: Directory, others: Iterable<string> = []): Known {
  return {
    identities: loadIdentities(join(kept, id)),
    brands: ids(brands),
    places: new Set([...ids(stations), ...others]),
    cities: ids(cities),
    subdivisions: new Set(Object.keys(loadSubdivisions())),
  };
}

/** A place that two networks call at is the same one in both. */
export function sharedErrors(networks: Pick<Stored, 'manifest' | 'places'>[]) {
  const seen = new Map<string, { place: Place; network: string }>();
  return networks.flatMap(({ manifest, places }) =>
    places.flatMap((place) => {
      const other = seen.get(place.id);
      seen.set(place.id, { place, network: manifest.id });
      if (!other) return [];
      const where = `${place.id} in ${other.network} and ${manifest.id}`;
      const [a, b] = [other.place.position, place.position];
      return [
        ...((['name', 'zh', 'zhHant'] as const).some((key) => other.place[key] !== place[key])
          ? [`${where} has two names`]
          : []),
        ...(a && b && kilometers(a, b) > 1 ? [`${where} is in two positions`] : []),
      ];
    }),
  );
}

/** Reads every network and refuses all of them when one has an error. */
export async function loadTransport(directory: Directory): Promise<Stored[]> {
  const networks = await Promise.all(networkIds().map((id) => readNetwork(id)));
  const places = networks.flatMap((network) => network.places.map(({ id }) => id));
  const errors = [
    ...networks.flatMap((network) => validate(network, knownTo(network.manifest.id, directory, places))),
    ...sharedErrors(networks),
  ];
  if (errors.length)
    throw new Error(
      [...errors.slice(0, 50), ...(errors.length > 50 ? [`and ${errors.length - 50} more`] : [])].join('\n'),
    );
  return networks;
}
