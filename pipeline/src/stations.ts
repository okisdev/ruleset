import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isTerritory, readTerritories } from './directory/territories.ts';
import { type Checks, isText } from './directory/validation.ts';
import type { City, Station, StationNames } from './formats.ts';
import { shards, shardsOf } from './names.ts';
import { kilometers } from './distance.ts';
import { stationTypes } from './subjects/stations.ts';
import { positionError } from './subjects/subject.ts';

/** What a file in `generated/stations/` holds for an item of Wikidata, before its city is matched. */
export interface RawStation extends Pick<Station, 'type' | 'name' | 'local' | 'position'> {
  zh?: string;
  zhHant?: string;
  /** How many wikis write about it. One that `data/stations/` lists has nothing else here. */
  links: number;
}
/** The stations of each territory and all of them, the best known first. */
export interface Stations {
  places: Map<string, Station[]>;
  all: Station[];
}

/** Kilometers around a city within which a station is in it. One of ten million people reaches further than a town. */
const reach = ({ population = 0 }: City) => Math.min(25, Math.max(5, 8 * Math.sqrt(population / 1e6)));
export function nearestCity(cities: City[], position: Station['position']) {
  let best: { id: string; away: number } | undefined;
  for (const city of cities) {
    if (Math.abs(city.position[1] - position[1]) > 0.3) continue;
    const away = kilometers(city.position, position);
    if (away <= reach(city) && (!best || away < best.away)) best = { id: city.id, away };
  }
  return best?.id;
}

/** Joins the stations of `data/stations/` with those that Wikidata adds. */
export function loadStations(directory: string, listed: Station[], cities: City[], checks: Checks): Stations {
  const { fail, keys } = checks;
  const folder = 'generated/stations';
  const inside = Map.groupBy(cities, ({ region }) => region);
  const byItem = new Map(listed.map((station) => [station.wikidata, station]));
  const links = new Map<Station, number>(listed.map((station) => [station, 0]));
  const seen = new Set<string>();
  if (existsSync(join(directory, folder)))
    for (const { region, key, entry, where } of readTerritories<RawStation>(directory, folder, checks, isTerritory)) {
      if (!keys(entry, ['type', 'name', 'zh', 'zhHant', 'local', 'position', 'links'], where)) continue;
      const { type, name, zh, zhHant, local, position } = entry;
      const wikidata = key.toUpperCase();
      if (!/^q[1-9]\d*$/.test(key)) fail(`${where}: is not a Wikidata item`);
      if (seen.has(key)) fail(`${where}: stands in two territories`);
      seen.add(key);
      const own = byItem.get(wikidata);
      if (own) {
        links.set(own, entry.links);
        continue;
      }
      /* One that left `data/stations/` waits for the next refresh. */
      if (!name) continue;
      if (!stationTypes.includes(type)) fail(`${where}: type is one of ${stationTypes.join(', ')}`);
      if (![name, zh, zhHant, local].every((text) => text === undefined || isText(text)))
        fail(`${where}: needs names in one line`);
      if (!zh !== !zhHant) fail(`${where}: zh and zhHant come together`);
      const error = positionError(position);
      if (error) fail(`${where}: ${error}`);
      const city = nearestCity(inside.get(region) ?? [], position);
      links.set(
        {
          id: `${region}-${key}`,
          region,
          type,
          name,
          zh: zh ?? name,
          zhHant: zhHant ?? name,
          ...(local ? { local } : {}),
          ...(city ? { city } : {}),
          position,
          wikidata,
        },
        entry.links,
      );
    }
  const all = [...links].sort(([a, more], [b, less]) => less - more || (a.id < b.id ? -1 : 1)).map(([own]) => own);
  return { places: Map.groupBy(all, ({ region }) => region), all };
}

/** One file for each territory, an index of them, and the names cut into files that a search picks by the words it looks for. */
export function stationFiles({ places, all }: Stations, networks: Map<string, string[]> = new Map()) {
  const files = new Map<string, string>();
  if (!all.length) return files;
  const joined = (station: Station): Station =>
    networks.has(station.id) ? { ...station, networks: networks.get(station.id) } : station;
  const totals = Object.fromEntries([...places].map(([region, { length }]) => [region, length]));
  files.set('catalog/stations/index.json', `${JSON.stringify({ total: all.length, territories: totals }, null, 2)}\n`);
  for (const [region, stations] of places)
    files.set(`catalog/stations/${region}.json`, `${JSON.stringify({ stations: stations.map(joined) }, null, 2)}\n`);
  /* Every file exists, so that a search never asks for one that is missing. */
  const cut = new Map(shards.map((shard): [string, StationNames[]] => [shard, []]));
  for (const [rank, { id, region, type, code, name, zh, zhHant, local, city }] of all.entries()) {
    const entry: StationNames = {
      id,
      region,
      type,
      code,
      name,
      zh: zh === name ? undefined : zh,
      zhHant: zhHant === name ? undefined : zhHant,
      local,
      city,
      networks: networks.get(id),
      rank,
    };
    const texts = [name, zh, zhHant, local, code].filter((text) => text !== undefined);
    for (const shard of new Set(texts.flatMap(shardsOf))) cut.get(shard)!.push(entry);
  }
  for (const [shard, stations] of cut) files.set(`catalog/stations/names/${shard}.json`, JSON.stringify({ stations }));
  return files;
}
