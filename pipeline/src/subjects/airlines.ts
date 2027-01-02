import { isTerritory, readTerritories } from '../directory/territories.ts';
import { isDate, isId, isList, isOfficialSource } from '../directory/validation.ts';
import type { Airline } from '../formats.ts';
import { byBrand, type Subject } from './subject.ts';

type Entry = Omit<Airline, 'id' | 'region' | 'iata' | 'icao'> & Partial<Pick<Airline, 'iata' | 'icao'>>;

const iataCode = /^(?=.*[A-Z])[A-Z0-9]{2}$/;
const icaoCode = /^[A-Z]{3}$/;

export const airlines: Subject<Airline> = {
  brand: { of: ({ id }) => id, types: ['airline', 'courier'] },
  load(directory, checks) {
    const { fail, keys } = checks;
    const airlines: Airline[] = [];
    const claimed = new Map<string, string>();
    const issuers = new Map<string, string>();
    for (const { region, key: id, entry, where } of readTerritories<Entry>(
      directory,
      'airlines',
      checks,
      isTerritory,
    )) {
      if (
        !keys(
          entry,
          ['cargo', 'iata', 'icao', 'prefixes', 'dot', 'hubs', 'alliance', 'callsigns', 'sources', 'checked'],
          where,
        )
      )
        continue;
      const { iata, icao, ...rest } = entry;
      const { prefixes, hubs, alliance, callsigns } = rest;
      if (rest.dot !== undefined) {
        if (!isList(rest.dot, (v) => typeof v === 'string' && /^\d{5}$/.test(v)))
          fail(`${where}: invalid DOT airline IDs`);
        else
          for (const code of rest.dot) {
            if (claimed.has(code)) fail(`${where}: ${code} already belongs to ${claimed.get(code)}`);
            claimed.set(code, id);
          }
      }
      if (prefixes !== undefined) {
        if (!isList(prefixes, (value) => typeof value === 'string' && /^\d{3}$/.test(value)))
          fail(`${where}: ticket prefixes must be distinct strings of three digits`);
        else
          for (const prefix of prefixes) {
            if (issuers.has(prefix) && issuers.get(prefix) !== id)
              fail(`${where}: ${prefix} already belongs to ${issuers.get(prefix)}`);
            issuers.set(prefix, id);
          }
      }
      if (alliance !== undefined && !['oneworld', 'star', 'skyteam'].includes(alliance))
        fail(`${where}: unknown alliance`);
      if (hubs !== undefined && !isList(hubs, isId)) fail(`${where}: hubs must be distinct airport IDs`);
      if (callsigns !== undefined && keys(callsigns, Array.isArray(icao) ? icao : [], where)) {
        if (
          !Object.keys(callsigns).length ||
          !Object.values(callsigns).every(
            (value) => typeof value === 'string' && /^[A-Z0-9]+(?:[ '-][A-Z0-9]+)*$/.test(value),
          )
        )
          fail(`${where}: invalid callsigns`);
      }
      if (rest.cargo !== undefined && rest.cargo !== true) fail(`${where}: cargo is true or absent`);
      if (iata === undefined && icao === undefined) fail(`${where}: needs a code`);
      if (iata !== undefined && !isList(iata, (code) => iataCode.test(code)))
        fail(`${where}: iata must be distinct codes of two characters`);
      if (icao !== undefined && !isList(icao, (code) => icaoCode.test(code)))
        fail(`${where}: icao must be distinct codes of three letters`);
      for (const code of Array.isArray(icao) ? icao : []) {
        if (claimed.has(code)) fail(`${where}: ${code} already belongs to ${claimed.get(code)}`);
        claimed.set(code, id);
      }
      if (!isList(rest.sources, isOfficialSource)) fail(`${where}: needs https sources`);
      if (!isDate(rest.checked)) fail(`${where}: needs the date it was checked`);
      airlines.push({ id, region, ...rest, iata: iata ?? [], icao: icao ?? [] });
    }
    return byBrand(airlines);
  },
};
