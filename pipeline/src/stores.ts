import type { Store } from './formats.ts';
import { localTo, namesOf } from './spelling.ts';

/** One line of the pinned table: the stores of a brand in a territory. */
export interface StoreLine {
  brand: string;
  region: string;
  /** A store has the one name that its chain writes on it. */
  stores: (Omit<Store, 'names' | 'local'> & { name?: string })[];
}
/** The stores of each brand, by territory. */
export type Stores = Map<string, Map<string, Store[]>>;

export function readStores(table: string, brands: { id: string }[], isTerritory: (region: string) => boolean): Stores {
  const known = new Set(brands.map(({ id }) => id));
  const stores: Stores = new Map();
  for (const line of table.split('\n')) {
    if (!line) continue;
    const { brand, region, stores: listed }: StoreLine = JSON.parse(line);
    if (!known.has(brand)) throw new Error(`stores: no brand is called ${brand}`);
    if (!isTerritory(region)) throw new Error(`stores ${brand}: ${region} is not a territory`);
    if (new Set(listed.map(({ id }) => id)).size !== listed.length)
      throw new Error(`stores ${brand} ${region}: an ID stands twice`);
    if (!stores.has(brand)) stores.set(brand, new Map());
    stores.get(brand)!.set(
      region,
      listed.map(({ id, name, ...store }) => ({
        id,
        ...(name ? { names: namesOf({ name }, region), ...localTo(region) } : {}),
        ...store,
      })),
    );
  }
  return stores;
}

export const storeFiles = (stores: Stores) =>
  new Map(
    [...stores].flatMap(([brand, places]) =>
      [...places].map(([region, listed]): [string, string] => [
        `catalog/stores/${brand}/${region}.json`,
        JSON.stringify({ stores: listed }),
      ]),
    ),
  );
