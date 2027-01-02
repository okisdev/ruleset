import type { Checks } from '../directory/validation.ts';
import type { Brand, Subjects } from '../formats.ts';
import { airlines } from './airlines.ts';
import { airports } from './airports.ts';
import { banks } from './banks.ts';
import { loadBics } from './bics.ts';
import { cardNetworks } from './card-networks.ts';
import { carriers } from './carriers.ts';
import { cities } from './cities.ts';
import { loadHotels } from './hotels.ts';
import { stations } from './stations.ts';
import { territories } from './territories.ts';
import type { Known, Subject } from './subject.ts';

const subjects: { [Name in keyof Subjects]: Subject<Subjects[Name][number]> } = {
  territories,
  cities,
  stations,
  carriers,
  airlines,
  airports,
  banks,
  cardNetworks,
};

/** Reads every subject and checks that its brands exist and have a fitting type. */
export function loadSubjects(directory: string, brands: Brand[], checks: Checks) {
  const types = new Map(brands.map(({ id, type }) => [id, type]));
  const bics = loadBics(directory, checks);
  const known: Known = { institutions: bics.territories, cities: new Map() };
  function load<Entry>(name: string, { load, brand }: Subject<Entry>) {
    const entries = load(directory, checks, known);
    for (const id of new Set(entries.map(brand.of))) {
      if (id === undefined) continue;
      if (!types.has(id)) checks.fail(`${name}: no brand is called ${id}`);
      else if (brand.types && !brand.types.includes(types.get(id) ?? ''))
        checks.fail(`${name} ${id}: needs the type ${brand.types.join(' or ')}`);
    }
    return entries;
  }
  const { cities: places, ...others } = subjects;
  const listed = load('cities', places);
  known.cities = new Map(listed.map((city) => [city.id, city]));
  const entries = Object.fromEntries([
    ['cities', listed],
    ...Object.entries(others).map(([name, subject]) => [name, load(name, subject as Subject<unknown>)]),
  ]) as unknown as Subjects;
  const codes = new Set(entries.airports.map(({ id }) => id));
  for (const { id, hubs } of entries.airlines)
    if (Array.isArray(hubs)) for (const hub of hubs) if (!codes.has(hub)) checks.fail(`${id}: unknown hub ${hub}`);
  return { entries, bics, hotels: loadHotels(directory, brands, checks) };
}
