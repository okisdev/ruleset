import { viewsOf } from './aircraft.ts';
import { flightDays } from '../subjects/schedule.ts';
import { renderContacts } from './contacts.ts';
import { renderNotice } from './notice.ts';
import type { Icon } from '../directory/icons.ts';
import { callingCodes } from '../directory/phones.ts';
import type { Brand, FlightCatalog, Owner, Service } from '../formats.ts';
import type { Source } from '../load.ts';
import { networkFile } from '../networks/ranges.ts';
import type { List } from '../routing/lists.ts';
import type { Target } from '../routing/rules.ts';
import { surge } from '../routing/surge.ts';
import { mihomo } from '../routing/mihomo.ts';
import { snapshotName } from '../subjects/flights.ts';

/** A list in the manifest, with the path of its file for each client. */
interface ListEntry
  extends Pick<List, 'path' | 'title' | 'policy' | 'sni' | 'region' | 'subcategory'>, Record<Target, string> {}

const targets = { surge, mihomo };
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

const catalogEntry =
  (icons: Map<string, Icon>) =>
  ({ id, names, ...rest }: Owner) => ({
    id,
    names,
    ...(icons.has(id) ? { icon: icons.get(id)!.path } : {}),
    ...rest,
  });

export function buildArtifacts({
  upstreams,
  directory,
  routing,
  subjects,
  flights,
  archive,
  aircraft,
  assignments,
  metros,
  guide,
  profiles,
  bics,
  hotels,
  networks,
}: Source) {
  const files = new Map<string, string | Buffer>();
  const lists: ListEntry[] = [];
  for (const list of routing.lists) {
    const { path, title, policy, sni } = list;
    const entry = { path, title, policy, sni } as ListEntry;
    if (list.kind === 'region') {
      entry.region = list.region;
      entry.subcategory = list.subcategory;
    }
    for (const name of ['surge', 'mihomo'] as const) {
      const target = targets[name];
      entry[name] = target.path(list);
      files.set(entry[name], target.render(list));
    }
    if (list.kind !== 'legacy') lists.push(entry);
  }
  const { types, owners, icons } = directory;
  const services = directory.brands.map(({ id, names, owner, category, domains }): Service => ({
    id,
    names,
    ...(owner ? { owner } : {}),
    category,
    ...routing.placements.get(id),
    domains,
  }));
  const describe = catalogEntry(icons);
  files.set(
    'catalog/services.json',
    json({
      owners: owners.map(describe),
      subcategories: routing.subcategories,
      services: services.filter(({ domains }) => domains.length).map(describe),
    }),
  );
  files.set(
    'catalog/brands.json',
    json({
      types,
      owners: owners.map((owner) => (icons.has(owner.id) ? { ...owner, icon: icons.get(owner.id)!.path } : owner)),
      brands: directory.brands.map(({ regions, ...brand }, index): Brand => ({ ...services[index], ...brand })),
    }),
  );
  const { territories, notice } = bics;
  for (const [name, entries] of Object.entries(subjects)) {
    const codes = name === 'airports' || name === 'airlines' ? assignments[name] : undefined;
    const attribution =
      name === 'banks'
        ? notice
        : name === 'airports'
          ? upstreams.find((source) => source.name.startsWith('airportsdata,'))?.license
          : undefined;
    const file = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    files.set(
      `catalog/${file}.json`,
      json({ notice: attribution, ...codes, ...(name === 'airports' ? { metros } : {}), [name]: entries }),
    );
  }
  const aircraftNotice = upstreams
    .filter((s) => s.use.includes('catalog/aircraft.json'))
    .map((s) => [s.name, s.url, s.license].join('\n'))
    .join('\n\n');
  files.set('catalog/aircraft.json', JSON.stringify({ notice: aircraftNotice, ...profiles }) + '\n');
  for (const model of profiles.models) files.set(model.views, viewsOf(model));
  files.set('catalog/airport-guide.json', json(guide));
  files.set('catalog/aircraft-types.json', json(aircraft));
  for (const [region, entries] of territories) {
    files.set(
      `catalog/bics/${region}.json`,
      json({ notice, bics: [...entries].map(([bic, entry]) => ({ bic, ...entry })) }),
    );
  }
  for (const [brand, entries] of hotels) files.set(`catalog/hotels/${brand}.json`, json({ hotels: entries }));
  const flightNotice = upstreams
    .filter(({ use }) => use.includes('catalog/flights.json'))
    .map(({ name, url, license }) => [name, url, license].join('\n'))
    .join('\n\n');
  files.set(
    'catalog/flights.json',
    JSON.stringify({ notice: flightNotice, feeds: flights } satisfies FlightCatalog) + '\n',
  );
  const days = flightDays(flights, subjects.airports);
  const feeds = flights.filter((f) => f.dateBasis === 'departure').map(({ flights: _, ...info }) => info);
  const months = Array.from(
    Map.groupBy(days.departures, (r) => r.start.slice(0, 7)),
    ([month, departures]) => {
      const file = 'catalog/flights/days/' + month + '.json';
      files.set(file, JSON.stringify({ notice: flightNotice, feeds, departures }) + '\n');
      return { month, file, total: departures.length };
    },
  );
  files.set(
    'catalog/flight-days.json',
    JSON.stringify({ notice: flightNotice, feeds, months, total: days.departures.length, weeks: days.weeks }) + '\n',
  );
  const snapshots = archive.map((snapshot) => {
    const { flights: rows, ...meta } = snapshot;
    const file = 'catalog/flights/history/' + snapshotName(snapshot);
    files.set(file, JSON.stringify({ notice: flightNotice, feeds: [snapshot] } satisfies FlightCatalog) + '\n');
    return { ...meta, file, total: rows.length };
  });
  files.set('catalog/flights/history.json', json({ notice: flightNotice, snapshots }));
  files.set('catalog/calling-codes.json', json({ callingCodes: callingCodes() }));
  for (const { path, content } of icons.values()) files.set(path, content);
  for (const [path, content] of renderContacts(directory)) files.set(path, content);
  for (const [path, values] of networks) files.set(`networks/${path}.txt`, networkFile(values));
  files.set('protected.json', routing.protectedText);

  files.set('NOTICE.txt', renderNotice(upstreams));
  files.set('manifest.json', json({ lists }));
  return files;
}
