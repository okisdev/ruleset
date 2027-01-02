import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Subjects, Station } from '../formats.ts';
import { checkTerminals, type Terminal } from './terminals.ts';
import { checkFacilities, type Facility } from './facilities.ts';
import { loadAirlineServices } from './airline-services.ts';

export function loadGuide(directory: string, subjects: Subjects, stations: Station[]) {
  const read = (file: string) => JSON.parse(readFileSync(join(directory, 'travel', file + '.json'), 'utf8'));
  const terminals: Terminal[] = read('terminals');
  const facilities: Facility[] = read('facilities');
  const airports = new Set(subjects.airports.map(({ id }) => id));
  const brands = new Set(subjects.airlines.map((a) => a.id));
  const stops = new Set(stations.map((s) => s.id));
  if (![terminals, facilities].every((items) => Array.isArray(items) && !items.length)) {
    checkTerminals(terminals, airports, stops, brands);
    checkFacilities(facilities, airports);
  }
  const services = loadAirlineServices(directory, brands);
  const access = new Set(terminals.flatMap((t) => t.stations));
  const names = stations
    .filter((s) => access.has(s.id))
    .map(({ id, region, name, zh, zhHant }) => ({ id, region, name, zh, zhHant }));
  const notice = [...new Set(terminals.flatMap((t) => (t.notice ? [t.notice] : [])))].join('\n');
  return { notice, terminals, facilities, services, stations: names };
}
export type AirportGuide = ReturnType<typeof loadGuide>;
