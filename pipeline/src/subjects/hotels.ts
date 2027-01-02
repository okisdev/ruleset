import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isTerritory, readTerritories } from '../directory/territories.ts';
import { type Checks, isDate, isId, isOfficialSource, isText, pairError } from '../directory/validation.ts';
import type { Brand, Hotel } from '../formats.ts';
import { localTo } from '../spelling.ts';
import { positionError } from './subject.ts';

/** The hotels of each brand, by the ID of the brand. */
export type Hotels = Map<string, Hotel[]>;

const fields = ['region', 'names', 'city', 'address', 'phone', 'url', 'position'];
/** `generated/hotels/` comes from a crawl, and `hotels/` holds the brands that the crawl misses. */
const folders = { 'generated/hotels': fields, hotels: [...fields, 'source', 'checked'] };

export function loadHotels(directory: string, brands: Brand[], checks: Checks): Hotels {
  const { fail, keys } = checks;
  const types = new Map(brands.map(({ id, type }) => [id, type]));
  const owners = new Map(brands.map(({ id, owner }) => [id, owner ?? id]));
  const hotels: Hotels = new Map();
  const claimed = new Map<string, string>();
  for (const [folder, allowed] of Object.entries(folders)) {
    if (!existsSync(join(directory, folder))) continue;
    for (const { region: brand, key: id, entry, where } of readTerritories<
      Omit<Hotel, 'id'> & { source?: string; checked?: string }
    >(directory, folder, checks, (name) => types.get(name) === 'lodging', 'a brand of the type lodging')) {
      if (!keys(entry, allowed, where)) continue;
      const { source, checked, ...hotel } = entry;
      if (!isId(id)) fail(`${where}: an ID is in kebab case`);
      /* Two groups may give the same code. */
      const code = `${owners.get(brand)} ${id}`;
      if (claimed.has(code)) fail(`${where}: ${id} already belongs to ${claimed.get(code)}`);
      claimed.set(code, brand);
      if (!isTerritory(hotel.region)) fail(`${where}: ${hotel.region} is not a territory`);
      const error = pairError(hotel.names);
      if (error) fail(`${where}: ${error}`);
      if (!isText(hotel.city)) fail(`${where}: city is one line of text`);
      for (const field of ['address', 'phone'] as const)
        if (hotel[field] !== undefined && !isText(hotel[field])) fail(`${where}: ${field} is one line of text`);
      if (hotel.url !== undefined && !isOfficialSource(hotel.url)) fail(`${where}: url is an https address`);
      const misplaced = positionError(hotel.position);
      if (misplaced) fail(`${where}: ${misplaced}`);
      if (folder === 'hotels' && !(isOfficialSource(source) && isDate(checked)))
        fail(`${where}: needs an https source and the date it was checked`);
      hotels.set(brand, [...(hotels.get(brand) ?? []), { id, ...hotel, ...localTo(hotel.region) }]);
    }
  }
  return hotels;
}
