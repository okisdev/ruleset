import { type Checks, isList, isText } from '../directory/validation.ts';
import type { Terminal } from './terminals.ts';

export interface AirportStation {
  /** A station, stop or port of any network. */
  place: string;
  /** The ID of the airport it serves on foot. */
  airport: string;
  terminals?: string[];
}
export type ServedAirports = ReadonlyMap<string, Omit<AirportStation, 'place'>>;

/** Which airport each place serves, from the terminals and from what only `airport-stations.json` says. */
export function servedAirports(
  rows: AirportStation[],
  terminals: Pick<Terminal, 'airport' | 'terminal' | 'stations'>[],
  airports: ReadonlySet<string>,
  { keys, fail }: Checks,
): ServedAirports {
  const served = new Map<string, { airport: string; terminals?: string[] }>();
  for (const { airport, terminal, stations } of terminals)
    for (const place of stations)
      served.set(place, { airport, terminals: [...(served.get(place)?.terminals ?? []), terminal] });
  for (const [index, row] of rows.entries()) {
    const where = `travel/airport-stations.json row ${index + 1}`;
    if (!keys(row, ['place', 'airport', 'terminals'], where)) continue;
    const { place, airport, terminals: reached } = row;
    if (!isText(place) || served.has(place)) fail(`${where}: ${place} is missing or stands twice`);
    if (!airports.has(airport)) fail(`${where}: unknown airport ${airport}`);
    if (reached !== undefined && !isList(reached, isText)) fail(`${where}: terminals are distinct names`);
    served.set(place, { airport, ...(reached ? { terminals: reached } : {}) });
  }
  return served;
}
