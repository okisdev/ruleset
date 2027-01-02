import { titleOf } from 'atlas-pipeline/languages';
import type { Airport, FlightCatalog, FlightFeed, PageDirectory } from 'atlas-pipeline/formats';
import { flightKey, scheduleOf, type Planned } from 'atlas-pipeline/schedule';
import type { Route } from './route.ts';

type Service = Pick<FlightFeed, 'start' | 'end' | 'source'> & { sample: boolean } & FlightFeed['flights'][number];

/** Flight tables know an airport by its code alone. */
export type CodedAirport = Airport & { iata: string };
const isCoded = (airport: Airport): airport is CodedAirport => airport.iata !== undefined;

export interface Connection {
  code: string;
  from: CodedAirport;
  to: CodedAirport;
  services: Service[];
  planned: Planned[];
}

export function networkOf(directory: PageDirectory, catalog: FlightCatalog, { airport, id, place, flight }: Route) {
  const airports = new Map(directory.airports.filter(isCoded).map((airport) => [airport.iata, airport]));
  const airlines = directory.airlines.filter((a) => !a.cargo && a.id === id && (!place || a.region === place));
  const wanted = flight && flightKey(flight);
  const issuers = wanted ? directory.airlines.filter((a) => !a.cargo && a.iata.includes(wanted.slice(0, 2))) : [];
  const marketing = issuers.length === 1 && airlines.includes(issuers[0]);
  const hubs = new Set(airlines.flatMap((a) => a.hubs ?? []));
  const connections = new Map<string, Connection>();
  const latest = new Map<string, Service>();
  const served = new Set<CodedAirport>();
  const carriers = new Set<string>();
  const sources = new Set<FlightFeed['source']>();
  let itinerary: string[] | undefined;
  for (const feed of catalog.feeds) {
    for (const row of feed.flights) {
      if (airport && row.from !== airport && row.to !== airport) continue;
      const own = airport || (row.id === id && (!place || row.region === place));
      if (wanted) {
        if (!('number' in row)) continue;
        const shared = (airport || marketing) && row.shares?.some((n) => flightKey(n) === wanted);
        if (!shared && (!own || flightKey(row.number) !== wanted)) continue;
        itinerary ??= row.itinerary;
      } else if (!own) continue;
      const origin = airports.get(row.from),
        dest = airports.get(row.to);
      if (!origin || !dest) continue;
      served.add(origin);
      served.add(dest);
      carriers.add(row.id);
      sources.add(feed.source);
      const reverse =
        !flight &&
        (airport
          ? dest.iata === airport
          : hubs.has(dest.id) !== hubs.has(origin.id)
            ? hubs.has(dest.id)
            : dest.iata < origin.iata);
      const [from, to] = reverse ? [dest, origin] : [origin, dest];
      const code = from.iata + '-' + to.iata;
      const connection = connections.get(code) ?? { code, from, to, services: [], planned: [] };
      const service = {
        sample: feed.coverage === 'sample',
        start: feed.start,
        end: feed.end,
        ...row,
        source: feed.source,
      };
      if ('days' in service && service.days) {
        const { start, end, ...details } = service;
        const key = JSON.stringify(details);
        const previous = latest.get(key);
        if (previous && Date.parse(start) - Date.parse(previous.end) === 86_400_000) {
          previous.end = end;
          continue;
        }
        latest.set(key, service);
      }
      connection.services.push(service);
      connections.set(code, connection);
    }
  }
  const byLeg = new Map<string, Connection>();
  for (const pair of connections.values())
    for (const row of pair.services)
      if ('number' in row) byLeg.set([row.from, row.to, row.id, row.region, flightKey(row.number)].join(' '), pair);
  for (const feed of catalog.feeds)
    if (feed.dateBasis === 'departure')
      for (const row of feed.flights) {
        const pair = byLeg.get([row.from, row.to, row.id, row.region, flightKey(row.number)].join(' '));
        if (pair) pair.planned.push({ ...row, source: feed.source, sample: feed.coverage === 'sample' });
      }
  if (wanted)
    for (const pair of connections.values()) {
      for (const row of scheduleOf(pair.planned, [], wanted)) for (const source of row.evidence) sources.add(source);
    }
  const pairs = [...connections.values()].sort(
    (a, b) => Number(hubs.has(b.from.id)) - Number(hubs.has(a.from.id)) || a.code.localeCompare(b.code, 'en'),
  );
  if (itinerary) {
    const order = new Map(itinerary.map((code, i) => [code, i]));
    pairs.sort((a, b) => (order.get(a.from.iata) ?? Infinity) - (order.get(b.from.iata) ?? Infinity));
  }
  return {
    pairs,
    wanted,
    legs: pairs.map(({ from, to }) => ({ from: from.iata, to: to.iata })),
    airlines: directory.brands.filter((b) => carriers.has(b.id)),
    cities: new Set([...served].map((a) => a.city.id ?? a.region + ' ' + titleOf(a.city, 'en'))).size,
    regions: new Set([...served].map((a) => a.region)).size,
    coverage: catalog.feeds
      .filter((f) => sources.has(f.source))
      .map(({ source, start, end, checked, sources, coverage }) => ({
        source,
        start,
        end,
        checked,
        sources,
        coverage,
      })),
  };
}

export type Network = ReturnType<typeof networkOf>;

export const connectionOf = (network: Network | undefined, code: string | undefined) =>
  network?.pairs.find((p) => p.code === code) ?? network?.pairs.find((p) => p.to.iata + '-' + p.from.iata === code);
