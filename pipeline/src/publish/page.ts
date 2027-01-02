import { Converter } from 'opencc-js/cn2t';
import { tradeOf } from '../directory/descriptions.ts';
import { callingCodes, spaced } from '../directory/phones.ts';
import type { Cards, Evidence, Names, PageDirectory, PageNetwork, PageSubjects } from '../formats.ts';
import type { Source } from '../load.ts';
import type { Stores } from '../stores.ts';
import type { NamedOperator, TransportIndex } from '../transport/model.ts';
import { needsPlate } from './plates.ts';

const convert = Converter({ from: 'cn', to: 'hk' });
/** Hong Kong orders the word for a carrier the other way round. */
const traditional = (text: string) => convert(text).replaceAll('運營商', '營運商');

/** What a brand does, without its place, which the page takes from the regions. */
function describe(about: string, trades: Record<string, string>): Names {
  const trade = tradeOf(about);
  return { name: trades[trade], zh: trade, zhHant: traditional(trade) };
}

function withoutEvidence<Entry extends object>(entry: Entry) {
  const { sources, checked, wikidata, ...rest } = entry as Entry & Partial<Record<Evidence, unknown>>;
  return rest;
}

/** What the map loads: the directory without its evidence, and how much each published file holds. */
export function buildPage(
  {
    directory,
    subjects,
    guide,
    profiles,
    flights,
    archive,
    aircraft,
    bics,
    hotels,
    organizations,
    stations,
    routing,
  }: Source,
  stores: Stores,
  files: Map<string, string | Buffer>,
): PageDirectory {
  const ranges = (kind: string) =>
    new Map(
      [...files]
        .filter(([path]) => path.startsWith(`networks/${kind}/`))
        .map(([file, content]) => [
          file.slice(`networks/${kind}/`.length, -'.txt'.length),
          { file, total: String(content).split('\n').length - 1 },
        ]),
    );
  const read = <T>(path: string): T => JSON.parse(String(files.get(path)));
  const transport = read<TransportIndex>('catalog/transport/index.json').networks.map(
    ({ id, name, zh, zhHant, aliases, regions, modes, capabilities, numbers, timezone, airports }): PageNetwork => ({
      id,
      name,
      zh,
      zhHant,
      aliases,
      regions,
      modes,
      capabilities,
      numbers,
      timezone,
      airports,
      operators: read<NamedOperator[]>(`catalog/transport/${id}/operators.json`).map((operator) => operator.id),
    }),
  );
  const plates = new Set(
    [...files]
      .filter(([path, content]) => /^icons\/.*(?<!\.mono)\.(svg|png)$/.test(path) && needsPlate(content))
      .map(([path]) => path),
  );
  const owned = [ranges('carriers'), ranges('services')];
  const { books } = read<Cards>('contacts/cards.json');
  const carried = new Map<string, string[]>();
  const { stations: _, ...shown } = subjects;
  const { cities, ...run } = shown;
  for (const entry of Object.values(run).flat()) {
    if (!('id' in entry)) continue;
    const regions = 'regions' in entry ? entry.regions : entry.region ? [entry.region] : [];
    carried.set(entry.id, [...(carried.get(entry.id) ?? []), ...regions]);
  }

  const stays = Object.fromEntries(
    [...hotels].map(([id, entries]) => [
      id,
      Object.fromEntries(
        [...Map.groupBy(entries, ({ region }) => region)]
          .map(([region, { length }]): [string, number] => [region, length])
          .sort(([, a], [, b]) => b - a),
      ),
    ]),
  );
  const shops = Object.fromEntries(
    [...stores].map(([id, places]) => [
      id,
      Object.fromEntries(
        [...places].map(([region, { length }]): [string, number] => [region, length]).sort(([, a], [, b]) => b - a),
      ),
    ]),
  );
  const groups: Record<string, string[]> = {};
  for (const { id, owner } of directory.brands) if (owner && hotels.has(id)) (groups[owner] ??= []).push(id);

  return {
    transport,
    equipment: aircraft.aircraftTypes.map(withoutEvidence),
    registrations: profiles.airframes.map(({ id, aircraftType, registrations, msn }) => ({
      id,
      aircraftType,
      msn,
      marks: registrations.map((r) => r.registration),
      hex: registrations.flatMap((r) => (r.icaoHex ? [r.icaoHex] : [])),
    })),
    fleetBrands: [
      ...new Set([
        ...profiles.fleets.map((r) => r.airline),
        ...profiles.airframes.flatMap((r) => r.operators.map((o) => o.brand)),
      ]),
    ],
    aircraftRecords: profiles.models.length + profiles.fleets.length + profiles.airframes.length,
    guide: {
      airports: [...new Set([...guide.terminals.map((t) => t.airport), ...guide.facilities.map((t) => t.airport)])],
      stations: guide.stations.map((s) => s.id),
      airlines: [
        ...new Set([
          ...guide.services.map((r) => r.id),
          ...guide.terminals.flatMap((t) => t.checkIn.map((c) => c.brand)),
        ]),
      ],
      total: guide.terminals.length + guide.facilities.length + guide.services.length,
    },
    aircraftTypes: aircraft.aircraftTypes.length,
    flightArchives: archive.length,
    flightDays: read<{ total: number }>('catalog/flight-days.json').total,
    flightLegs: new Set(
      flights.flatMap((feed) => feed.flights.map(({ id, region, from, to }) => [id, region, from, to].join(' '))),
    ).size,
    types: Object.fromEntries(directory.types.map(({ id, name, zh, zhHant }) => [id, { name, zh, zhHant }])),
    brands: directory.brands.map(({ id, name, zh, zhHant, aliases, domains, type, about, icon, phones, regions }) => {
      const placed = routing.placements.get(id)?.region;
      return {
        id,
        name,
        zh,
        zhHant,
        aliases,
        domains,
        type,
        icon,
        plate: (icon && plates.has(icon)) || undefined,
        about: about ? describe(about, directory.trades) : undefined,
        regions: [
          ...new Set([
            ...(carried.get(id) ?? []),
            ...(groups[id] ?? [id]).flatMap((member) => Object.keys(stays[member] ?? {})),
            ...Object.keys(shops[id] ?? {}),
            ...(placed ? [placed] : []),
            ...(phones ?? []).map(({ region }) => region),
            ...regions,
          ]),
        ],
        phones: phones?.map(({ region, number, international }) => ({
          region,
          number,
          international,
          shown: international ? spaced(international) : number,
        })),
        networks: owned.some((found) => found.has(id)) ? owned.flatMap((found) => found.get(id) ?? []) : undefined,
      };
    }),
    ...(Object.fromEntries(
      Object.entries(shown).map(([name, entries]) => [name, entries.map(withoutEvidence)]),
    ) as unknown as PageSubjects),
    bics: Object.fromEntries([...bics.territories].map(([region, { size }]) => [region, size])),
    callingCodes: callingCodes(),
    hotels: stays,
    stores: shops,
    organizations: Object.fromEntries(
      Object.entries(organizations).map(([name, { places }]) => [
        name,
        Object.fromEntries([...places].map(([region, { length }]) => [region, length])),
      ]),
    ) as PageDirectory['organizations'],
    stations: Object.fromEntries([...stations.places].map(([region, { length }]) => [region, length])),
    groups,
    books: Object.fromEntries(Object.entries(books).map(([book, { ids }]) => [book, ids.length])),
    networks: Object.fromEntries([...ranges('countries')].map(([code, { total }]) => [code, total])),
  };
}
