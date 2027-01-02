import { isDate, isId, isList, isTravelUrl, isText, validation } from '../directory/validation.ts';
import { flightSources, terminal as terminalCode } from './flights.ts';

const modes = ['walk', 'shuttle', 'train', 'metro', 'people-mover'] as const;

export interface Terminal {
  id: string;
  airport: string;
  terminal: string;
  stations: string[];
  stationVia?: string;
  /** From the station to the terminal, excluding any onward walk to a particular counter. */
  walkMinutes?: number;
  /** Typical departure locations. The operating flight determines the actual assignment. */
  checkIn: {
    brand: string;
    service?: 'domestic' | 'international';
    floor: string;
    wing?: string;
    counters?: string;
  }[];
  /** Directed links to terminal IDs. Times exclude waiting, security and immigration. */
  transfers: {
    to: string;
    area: 'landside' | 'airside';
    mode: (typeof modes)[number];
    via?: string;
    minutes?: number;
    maxMinutes?: number;
  }[];
  map: string;
  sources: string[];
  checked: string;
  notice?: string;
}

const duration = (value: number) => Number.isSafeInteger(value) && value > 0;

export function checkTerminals(
  rows: Terminal[],
  airports: Set<string>,
  stations: Set<string>,
  brands: Set<string>,
): void {
  if (!Array.isArray(rows) || !rows.length) throw new Error('terminals.json: expected a nonempty array');
  const { keys, fail, finish } = validation();
  const byId = new Map(rows.map((row) => [row?.id, row]));
  if (byId.size !== rows.length) fail('terminals.json: duplicate terminal ID');
  for (const [index, row] of rows.entries()) {
    const where = `terminals.json row ${index + 1}`;
    if (
      !keys(
        row,
        [
          'id',
          'airport',
          'terminal',
          'stations',
          'stationVia',
          'walkMinutes',
          'checkIn',
          'transfers',
          'map',
          'sources',
          'checked',
          'notice',
        ],
        where,
      )
    )
      continue;
    const { id, airport, terminal, stationVia, walkMinutes, checkIn, transfers, map, sources, checked } = row;
    if (!isText(airport) || !airports.has(airport)) fail(`${where}: unknown airport ${airport}`);
    if (!isText(terminal) || !terminalCode.test(terminal) || !isId(id) || !id.endsWith(`-${terminal}`.toLowerCase()))
      fail(`${where}: invalid terminal ID`);
    if (!isTravelUrl(map)) fail(`${where}: invalid map`);
    if (!isList(sources, isTravelUrl) || !isDate(checked)) fail(`${where}: invalid sources or checked date`);
    else if (
      (row.notice !== undefined || flightSources.tpe.sources.some((url) => sources.includes(url))) &&
      !isText(row.notice)
    )
      fail(`${where}: missing source notice`);
    if (!isList(row.stations, (station) => stations.has(station))) fail(`${where}: unknown or duplicate station`);
    if (walkMinutes !== undefined && (!duration(walkMinutes) || stationVia !== undefined))
      fail(`${where}: invalid station walk`);
    if (!Array.isArray(checkIn) || !checkIn.length) fail(`${where}: expected check-in locations`);
    else {
      const airlines = new Set<string>();
      for (const entry of checkIn) {
        if (!keys(entry, ['brand', 'service', 'floor', 'wing', 'counters'], where)) continue;
        const { brand, service, floor, wing, counters } = entry;
        if (!brands.has(brand)) fail(`${where}: unknown brand ${brand}`);
        if (service !== undefined && !['domestic', 'international'].includes(service))
          fail(`${where}: invalid service`);
        if (!isText(floor) || ![wing, counters].every((value) => value === undefined || isText(value)))
          fail(`${where}: invalid check-in location for ${brand}`);
        const key = `${brand} ${service ?? ''}`;
        if (airlines.has(key)) fail(`${where}: duplicate check-in for ${brand}`);
        airlines.add(key);
      }
    }
    if (!Array.isArray(transfers)) {
      fail(`${where}: expected transfers`);
      continue;
    }
    const routes = new Set<string>();
    for (const transfer of transfers) {
      if (!keys(transfer, ['to', 'area', 'mode', 'via', 'minutes', 'maxMinutes'], where)) continue;
      const { to, area, mode, via, minutes, maxMinutes } = transfer;
      const target = byId.get(to);
      if (!target || to === id || (target.airport !== airport && area === 'airside'))
        fail(`${where}: invalid transfer destination ${to}`);
      if (!['landside', 'airside'].includes(area) || !modes.includes(mode) || (via !== undefined && !isText(via)))
        fail(`${where}: invalid transfer to ${to}`);
      if (
        (minutes !== undefined && !duration(minutes)) ||
        (maxMinutes !== undefined && (!duration(maxMinutes) || minutes === undefined || maxMinutes <= minutes))
      )
        fail(`${where}: invalid transfer time to ${to}`);
      const key = `${to} ${area} ${mode}`;
      if (routes.has(key)) fail(`${where}: duplicate transfer to ${to}`);
      routes.add(key);
    }
    if (stationVia !== undefined) {
      const via = byId.get(stationVia);
      if (
        !via ||
        via.airport !== airport ||
        via.stationVia !== undefined ||
        !Array.isArray(row.stations) ||
        !Array.isArray(via.stations) ||
        !row.stations.every((station) => via.stations.includes(station)) ||
        !Array.isArray(via.transfers) ||
        !via.transfers.some((route) => route?.to === id && route.area === 'landside') ||
        !transfers.some((route) => route?.to === stationVia && route.area === 'landside')
      )
        fail(`${where}: invalid station connection via ${stationVia}`);
    }
  }
  finish();
}
