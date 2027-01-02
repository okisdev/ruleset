import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadDirectory } from './directory/brands.ts';
import { isRegion } from './directory/territories.ts';
import { validation } from './directory/validation.ts';
import { loadNetworks } from './networks/published.ts';
import { loadNumbers } from './numbers/load.ts';
import type { OrganizationKind } from './formats.ts';
import { loadOrganizations, organizationKinds } from './organizations.ts';
import { loadRouting } from './routing/load.ts';
import { loadUpstreams } from './sources.ts';
import { loadStations } from './stations.ts';
import { loadSubjects } from './subjects/index.ts';
import { loadProfiles } from './subjects/aircraft.ts';
import { servedAirports } from './subjects/airport-stations.ts';
import { loadGuide } from './subjects/guide.ts';
import { loadMetros } from './subjects/airports.ts';
import { loadFlights } from './subjects/flights.ts';
import { loadAircraftTypes } from './subjects/aircraft-types.ts';
import { loadCodeHistory } from './subjects/code-history.ts';

export type Source = ReturnType<typeof loadSource>;

/** Reads and checks everything in the data folder. */
export function loadSource(data: string) {
  const checks = validation();
  const directory = loadDirectory(data, checks);
  const networks = loadNetworks(join(data, 'generated/networks'), checks);
  const { entries: subjects, bics, hotels } = loadSubjects(data, directory.brands, checks);
  const metros = loadMetros(data, subjects.airports, checks);
  const aircraft = loadAircraftTypes(data, checks);
  const assignments = loadCodeHistory(data, subjects, checks, directory.brands);
  const flightDirectory = {
    airlines: subjects.airlines,
    airports: subjects.airports,
    assignments,
    equipment: new Set(aircraft.aircraftTypes.map((a) => a.id)),
  };
  const { flights, archive } = loadFlights(data, flightDirectory, checks);
  const numbers = loadNumbers(data, subjects.carriers, checks);
  const organizations = Object.fromEntries(
    Object.entries(organizationKinds).map(([name, type]) => [
      name,
      loadOrganizations(data, name, { brands: directory.brands, cities: subjects.cities }, type, checks),
    ]),
  ) as Record<OrganizationKind, ReturnType<typeof loadOrganizations>>;
  const stations = loadStations(data, subjects.stations, subjects.cities, checks);
  const profiles = loadProfiles(data, new Set(subjects.airlines.map((a) => a.id)), flightDirectory.equipment);
  const guide = loadGuide(data, subjects, stations.all);
  const served = servedAirports(
    JSON.parse(readFileSync(join(data, 'travel/airport-stations.json'), 'utf8')),
    guide.terminals,
    new Set(subjects.airports.map(({ id }) => id)),
    checks,
  );
  const ids = new Set(directory.brands.map(({ id }) => id));
  for (const path of networks.keys()) {
    const [kind, id] = path.split('/');
    if (kind === 'services' ? !ids.has(id) : !isRegion(id))
      checks.fail(`networks: ${path} names no ${kind === 'services' ? 'brand' : 'territory'}`);
  }
  const routing = loadRouting(join(data, 'routing'), directory.brands, networks, checks);
  const upstreams = loadUpstreams(data, checks);
  checks.finish();
  return {
    upstreams,
    directory,
    subjects,
    flights,
    archive,
    aircraft,
    assignments,
    metros,
    profiles,
    guide,
    served,
    flightDirectory,
    bics,
    hotels,
    networks,
    numbers,
    organizations,
    stations,
    routing,
  };
}
