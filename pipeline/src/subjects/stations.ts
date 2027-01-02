import { isTerritory, readTerritories } from '../directory/territories.ts';
import { isId, nameError } from '../directory/validation.ts';
import type { Station } from '../formats.ts';
import { localTo } from '../spelling.ts';
import { positionError, type Subject } from './subject.ts';

export const stationTypes = ['railway', 'metro', 'light-rail'];

export const stations: Subject<Station> = {
  brand: { of: () => undefined },
  load(directory, checks, { cities }) {
    const { fail, keys } = checks;
    const stations: Station[] = [];
    for (const { region, key, entry, where } of readTerritories<Omit<Station, 'id' | 'region'>>(
      directory,
      'stations',
      checks,
      isTerritory,
    )) {
      if (!keys(entry, ['code', 'type', 'names', 'city', 'position', 'wikidata'], where)) continue;
      const { code, type, names, city, position, wikidata } = entry;
      if (!isId(key)) fail(`${where}: a key has lowercase letters, digits and single hyphens`);
      if (code !== undefined && code.toLowerCase() !== key)
        fail(`${where}: the key of a station with a code is its code`);
      if (code !== undefined && !/^[A-Z0-9]{3}$/.test(code)) fail(`${where}: ${code} is not a station code`);
      if (!stationTypes.includes(type)) fail(`${where}: type is one of ${stationTypes.join(', ')}`);
      const error = nameError(entry) ?? positionError(position);
      if (error) fail(`${where}: ${error}`);
      if (city !== undefined && !cities.has(city)) fail(`${where}: no city is called ${city}`);
      if (wikidata !== undefined && !/^Q[1-9]\d*$/.test(wikidata)) fail(`${where}: ${wikidata} is not a Wikidata item`);
      stations.push({
        id: `${region}-${key}`,
        region,
        ...(code ? { code } : {}),
        type,
        names,
        ...localTo(region),
        ...(city ? { city } : {}),
        position,
        ...(wikidata ? { wikidata } : {}),
      });
    }
    return stations;
  },
};
