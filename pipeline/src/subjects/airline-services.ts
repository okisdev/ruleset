import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDate, isId, isList, isTravelUrl, isText, nameError, validation } from '../directory/validation.ts';
import type { Named } from '../formats.ts';

export interface AirlineLinks {
  manageBooking: string;
  checkIn: string;
  flightStatus: string;
  contact: string;
}

export interface AirlineApps {
  ios?: string;
  android?: string;
}

export interface AirlineLoyalty extends Named {
  id: string;
  currency: string;
  url: string;
}

export interface AirlineService {
  id: string;
  links: Partial<AirlineLinks>;
  apps?: AirlineApps;
  loyalty?: AirlineLoyalty;
  sources: string[];
  checked: string;
}

const linkKeys = ['manageBooking', 'checkIn', 'flightStatus', 'contact'] as const;
const appKeys = ['ios', 'android'];
const loyaltyKeys = ['id', 'names', 'currency', 'url'];
const iosAppId = /^\d{6,12}$/;
const androidAppId = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;

export function checkAirlineServices(rows: AirlineService[], brands: Set<string>): void {
  const checks = validation();
  const { fail, keys } = checks;

  if (!Array.isArray(rows) || rows.length === 0) {
    fail('travel/airline-services.json: needs at least one airline service entry');
    checks.finish();
    return;
  }

  const seenIds = new Set<string>();
  const loyaltyPrograms = new Map<string, { name: string; currency: string }>();

  for (const [index, row] of rows.entries()) {
    const where = `travel/airline-services.json ${index + 1}`;
    if (!keys(row, ['id', 'links', 'apps', 'loyalty', 'checked', 'sources'], where)) continue;

    if (!isId(row.id)) fail(`${where}: invalid id`);
    else if (!brands.has(row.id)) fail(`${where}: unknown brand ${row.id}`);
    else if (seenIds.has(row.id)) fail(`${where}: duplicate id ${row.id}`);
    else seenIds.add(row.id);

    const label = isId(row.id) ? `travel/airline-services.json ${row.id}` : where;

    if (keys(row.links, [...linkKeys], `${label} links`)) {
      for (const key of linkKeys) {
        if (row.links[key] !== undefined && !isTravelUrl(row.links[key])) {
          fail(`${label}: links.${key} must be a direct https URL without credentials or iata.org`);
        }
      }
    }

    if (row.apps !== undefined && keys(row.apps, appKeys, `${label} apps`)) {
      const { ios, android } = row.apps;
      if (ios === undefined && android === undefined) {
        fail(`${label}: apps needs ios or android`);
      }
      if (ios !== undefined && (typeof ios !== 'string' || !iosAppId.test(ios))) {
        fail(`${label}: invalid iOS app id`);
      }
      if (android !== undefined && (typeof android !== 'string' || !androidAppId.test(android))) {
        fail(`${label}: invalid Android package id`);
      }
    }

    if (row.loyalty !== undefined && keys(row.loyalty, loyaltyKeys, `${label} loyalty`)) {
      const { id, names, currency, url } = row.loyalty;
      const error = nameError({ names });
      const name = names?.en;
      if (!isId(id)) fail(`${label}: invalid loyalty id`);
      if (error) fail(`${label}: loyalty ${error}`);
      if (!isText(currency)) fail(`${label}: loyalty needs a currency`);
      if (!isTravelUrl(url)) {
        fail(`${label}: loyalty.url must be a direct https URL without credentials or iata.org`);
      }
      if (isId(id) && isText(name) && isText(currency)) {
        const prev = loyaltyPrograms.get(id);
        if (prev !== undefined && (prev.name !== name || prev.currency !== currency)) {
          fail(`${label}: loyalty ${id} conflicts with ${prev.name} (${prev.currency})`);
        } else {
          loyaltyPrograms.set(id, { name, currency });
        }
      }
    }

    if (row.links && !Object.keys(row.links).length && !row.apps && !row.loyalty)
      fail(label + ': no available services');
    if (!isList(row.sources, isTravelUrl)) {
      fail(`${label}: sources must be distinct direct https URLs without credentials or iata.org`);
    }
    if (!isDate(row.checked)) {
      fail(`${label}: needs the date it was checked`);
    }
  }

  checks.finish();
}

export function loadAirlineServices(directory: string, brands: Set<string>): AirlineService[] {
  const rows: AirlineService[] = JSON.parse(readFileSync(join(directory, 'travel/airline-services.json'), 'utf8'));
  if (!Array.isArray(rows) || rows.length) checkAirlineServices(rows, brands);
  return rows;
}
