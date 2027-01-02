import { isTerritory, readTerritories } from '../directory/territories.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDate, isId, isList, isOfficialSource, type Checks, isTimezone, nameError } from '../directory/validation.ts';
import { type Airport, airportStatuses, type Names } from '../formats.ts';
import { positionError, type Subject } from './subject.ts';

const iataCode = /^[A-Z]{3}$/;
const icaoCode = /^[A-Z][A-Z0-9]{3}$/;
const types = ['hub', 'large', 'medium', 'small', 'heliport', 'seaplane'];

/** An airport names its city by its ID, or in full when the directory does not list it. */
type Entry = Omit<Airport, 'metro' | 'id' | 'region' | 'city'> & { city: string | Names };

export const airports: Subject<Airport> = {
  brand: { of: ({ brand }) => brand, types: ['airport'] },
  load(directory, checks, { cities }) {
    const { fail, keys } = checks;
    const airports: Airport[] = [];
    const claimed = new Map<string, string>();
    for (const { region, key, entry, where } of readTerritories<Entry>(directory, 'airports', checks, isTerritory)) {
      if (
        !keys(
          entry,
          ['iata', 'icao', 'timezone', 'type', 'status', 'name', 'zh', 'zhHant', 'city', 'position', 'brand'],
          where,
        )
      )
        continue;
      const { iata, icao, type, status, city, position, brand, ...names } = entry;
      const id = `${region}-${key}`;
      if (!isId(id)) fail(`${where}: the key is the English name in lowercase with hyphens`);
      if (status !== undefined && !airportStatuses.includes(status))
        fail(`${where}: status is one of ${airportStatuses.join(', ')}, or left out`);
      if (!iata && !status) fail(`${where}: an airport with scheduled flights has an IATA code`);
      if (!isTimezone(entry.timezone)) fail(where + ': invalid airport time zone');
      if (iata !== undefined && !iataCode.test(iata)) fail(`${where}: an IATA code is three letters`);
      if (icao !== undefined && !icaoCode.test(icao)) fail(`${where}: ${icao} is not an ICAO code`);
      for (const code of [iata, icao]) {
        if (!code) continue;
        if (claimed.has(code)) fail(`${where}: ${code} already belongs to ${claimed.get(code)}`);
        claimed.set(code, id);
      }
      if (!types.includes(type)) fail(`${where}: type is one of ${types.join(', ')}`);
      const error = nameError(names);
      if (error) fail(`${where}: ${error}`);
      const listed = typeof city === 'string' ? cities.get(city) : undefined;
      if (typeof city === 'string') {
        if (!listed) fail(`${where}: no city is called ${city}`);
      } else if (keys(city, ['name', 'zh', 'zhHant'], `${where} city`)) {
        const cityError = nameError(city);
        if (cityError) fail(`${where} city: ${cityError}`);
      }
      const misplaced = positionError(position);
      if (misplaced) fail(`${where}: ${misplaced}`);
      airports.push({
        id,
        ...(iata ? { iata } : {}),
        ...(icao ? { icao } : {}),
        region,
        type,
        ...(status ? { status } : {}),
        ...names,
        city: listed ? { id: listed.id, name: listed.name, zh: listed.zh, zhHant: listed.zhHant } : (city as Names),
        position,
        ...(brand ? { brand } : {}),
      });
    }
    return airports;
  },
};

interface Metro {
  code: string;
  airports: string[];
  checked: string;
  sources: string[];
}

export function loadMetros(directory: string, airports: Airport[], { keys, fail }: Checks) {
  const file = 'travel/metros.json';
  const rows: Metro[] = JSON.parse(readFileSync(join(directory, file), 'utf8'));
  if (!Array.isArray(rows)) {
    fail(file + ' must be an array');
    return [];
  }
  const seen = new Set<string>();
  const byId = new Map(airports.map((airport) => [airport.id, airport]));
  const codes = new Set(airports.map(({ iata }) => iata));
  for (const row of rows) {
    if (!keys(row, ['code', 'airports', 'checked', 'sources'], file)) continue;
    const { code, checked, sources } = row;
    if (typeof code !== 'string' || !iataCode.test(code) || seen.has(code) || codes.has(code))
      fail(file + ' invalid or repeated city code ' + code);
    seen.add(code);
    if (!isDate(checked) || !isList(sources, isOfficialSource)) fail(file + ' missing sources or date for ' + code);
    if (!isList(row.airports, (id) => typeof id === 'string' && byId.has(id)) || row.airports.length < 2) {
      fail(file + ' expected distinct known airports for ' + code);
      continue;
    }
    for (const id of row.airports) {
      const airport = byId.get(id)!;
      if (airport.metro) fail(file + ' conflicting city groups for ' + id);
      else airport.metro = code;
    }
  }
  return rows;
}
