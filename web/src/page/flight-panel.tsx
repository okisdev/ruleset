import { titleOf } from 'atlas-pipeline/languages';
import { useMemo } from 'react';
import { kilometers } from 'atlas-pipeline/distance';
import { monday, scheduleOf, type Departure } from 'atlas-pipeline/schedule';
import { BoardingPassIcon, ChevronRightIcon, GlobeIcon, PlaneIcon, RadioTowerIcon } from '@mokiea/react/icon';
import type { Airport, PageBrand } from 'atlas-pipeline/formats';
import { airportRoute } from '../search/names.ts';
import type { Asked } from './address.tsx';
import { Waiting } from './address.tsx';
import { connectionOf, type Connection, type Network } from './airways.ts';
import { Flag } from './icons.tsx';
import { useWords } from './language.ts';
import { Mark, Sign } from './mark.tsx';
import { BrandRow, Fact, Go, Head, type Shared } from './panel.tsx';
import { useMore } from './stores.tsx';
import type { Words } from './words/en.ts';

export type Routes = Asked<Network>;

const sourceNames = { kr: 'KAC', hk: 'HKIA', tw: 'CAA', tpe: 'TPE', us: 'BTS' };
const alliances = { star: 'Star Alliance', skyteam: 'SkyTeam', oneworld: 'oneworld' };

export function AirlineFacts({ directory, route: { id, place }, go }: Shared) {
  const words = useWords();
  const entries = directory.airlines.filter((a) => a.id === id && (!place || a.region === place));
  const hubs = new Set(entries.flatMap((a) => a.hubs ?? []));
  const unique = (values: string[]) => [...new Set(values)];
  return (
    <>
      <Fact sign={<BoardingPassIcon />} label="IATA" values={unique(entries.flatMap((a) => a.iata))} />
      <Fact sign={<PlaneIcon />} label="ICAO" values={unique(entries.flatMap((a) => a.icao))} />
      <Fact sign={<PlaneIcon />} label="DOT ID" values={unique(entries.flatMap((a) => a.dot ?? []))} />
      <Fact
        sign={<RadioTowerIcon />}
        label={words.callsign}
        values={unique(entries.flatMap((a) => Object.values(a.callsigns ?? {})))}
      />
      <Fact
        sign={<BoardingPassIcon />}
        label={words.prefix}
        values={unique(entries.flatMap((a) => a.prefixes ?? []))}
      />
      <Fact
        sign={<GlobeIcon />}
        label={words.alliance}
        values={unique(entries.flatMap((a) => (a.alliance ? [alliances[a.alliance]] : [])))}
      />
      {hubs.size > 0 && (
        <div>
          <dt>
            <PlaneIcon />
            {words.hubs}
          </dt>
          <dd>
            {directory.airports
              .filter((a) => hubs.has(a.id))
              .map((a) => (
                <span key={a.id}>
                  <Go go={go} to={airportRoute(a)}>
                    {titleOf(a.city, words.tag)} · {a.iata}
                  </Go>
                </span>
              ))}
          </dd>
        </div>
      )}
    </>
  );
}

function period({ start, end }: { start: string; end: string }, words: Words) {
  const dates = new Intl.DateTimeFormat(words.tag, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return dates.formatRange(new Date(start), new Date(end));
}

function scopeOf(network: Network, words: Words) {
  return [words.legs(network.pairs.length), words.servedCities(network.cities), words.regions(network.regions)].join(
    ' · ',
  );
}

function Coverage({ network }: { network: Network }) {
  const words = useWords();
  return (
    <small className="credit">
      {words.scope} ·{' '}
      <a href="/latest/NOTICE.txt" target="_blank" rel="noreferrer">
        {words.data.license}
      </a>
      {network.coverage.map((feed) => (
        <span key={feed.source}>
          {' · '}
          {feed.sources.map((url, i) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              {i > 0 ? ' / ' : ''}
              {sourceNames[feed.source]}
              {feed.sources.length > 1 ? ' ' + (i + 1) : ''}
            </a>
          ))}{' '}
          {period(feed, words)} {feed.coverage === 'sample' && words.sample}{' '}
          {feed.checked && words.checked + ' ' + feed.checked}
        </span>
      ))}
    </small>
  );
}

export function RouteLink({ network, route, go }: Pick<Shared, 'route' | 'go'> & { network: Routes }) {
  const words = useWords();
  if (!network.value) return <Waiting {...network} />;
  if (!network.value.legs.length) return <p className="credit">{words.noRoutes}</p>;
  return (
    <ul className="rows">
      <li>
        <Go go={go} to={{ ...route, leg: 'all' }}>
          <i aria-hidden>
            <PlaneIcon />
          </i>
          <b>{scopeOf(network.value, words)}</b>
          <ChevronRightIcon />
        </Go>
      </li>
    </ul>
  );
}

export function Serving({ network, directory, go }: Pick<Shared, 'directory' | 'go'> & { network: Network }) {
  const words = useWords();
  const carriers = network.airlines.toSorted((a, b) =>
    titleOf(a, words.tag).localeCompare(titleOf(b, words.tag), words.tag),
  );
  const { shown, more } = useMore(carriers.length);
  if (!carriers.length) return null;
  return (
    <section>
      <h2>
        <PlaneIcon />
        {words.serving}
      </h2>
      <ul className="rows">
        {carriers.slice(0, shown).map((brand) => (
          <BrandRow key={brand.id} brand={brand} directory={directory} go={go} />
        ))}
      </ul>
      {more}
    </section>
  );
}

function daysOf(days: string, words: Words) {
  if (days === '1234567') return words.daysAll;
  const day = new Intl.DateTimeFormat(words.tag, { weekday: 'short', timeZone: 'UTC' });
  return Array.from(days, (n) => day.format(Date.UTC(2024, 0, Number(n)))).join(words.comma);
}

function Details({ directory, connection, network, go, route }: Shared & { connection: Connection; network: Network }) {
  const words = useWords();
  const { from, to } = connection;
  const daily = useMemo(
    () => scheduleOf(connection.planned, [connection.from, connection.to], network.wanted),
    [connection, network.wanted],
  );
  const days = [...new Set(daily.map((r) => r.start))];
  const date = route.day && days.includes(route.day) ? route.day : undefined;
  const services = date ? daily.filter((r) => r.start === date) : connection.services;
  const week = date && monday(date);
  const dates = new Intl.DateTimeFormat(words.tag, { dateStyle: 'medium', timeZone: 'UTC' });
  const km = Math.round(kilometers(from.position, to.position));
  const station = (s?: string) => (s ? ' · ' + words.terminal + ' ' + s : '');

  return (
    <>
      <div className="chips">
        {[from, to].map((a) => (
          <Go key={a.iata} to={airportRoute(a)} go={go}>
            <Flag place={a.region} />
            {a.iata}
          </Go>
        ))}
      </div>
      <div className="flight-calendar">
        <small>{words.greatCircle(km)}</small>
        {daily.length > 0 && (
          <select
            aria-label={words.byDate}
            value={date ?? ''}
            onChange={(e) => go({ ...route, day: e.target.value || undefined })}
          >
            <option value="">{words.allPeriods}</option>
            {days.map((d) => (
              <option key={d} value={d}>
                {dates.format(new Date(d))}
              </option>
            ))}
          </select>
        )}
      </div>
      {[from, to].map((origin) => {
        const group = services
          .filter((s) => s.from === origin.iata)
          .sort(
            (a, b) =>
              b.end.localeCompare(a.end) ||
              ('number' in a && 'number' in b ? a.number.localeCompare(b.number) : a.id.localeCompare(b.id)),
          );
        if (!group.length) return null;
        const weekly = week
          ? daily.filter((r) => r.from === origin.iata && !r.ambiguous && monday(r.start) === week)
          : [];
        const carriers = new Set(weekly.map((r) => r.id + ' ' + r.region));
        return (
          <section key={origin.iata}>
            <h2>
              <PlaneIcon />
              {origin.iata} → {group[0].to}
            </h2>
            {week && (
              <small className="credit">
                {words.weekOf(dates.format(new Date(week)), weekly.length, carriers.size)}
              </small>
            )}
            <ul className="departures">
              {group.map((s, index) => {
                const airline = network.airlines.find((b) => b.id === s.id);
                const info = 'number' in s ? s : undefined;
                const dated = 'evidence' in s ? (s as Departure) : undefined;
                const hours =
                  info &&
                  [
                    info.departure && words.depart + ' ' + info.departure + station(info.departureTerminal),
                    info.arrival &&
                      words.arrive +
                        ' ' +
                        info.arrival +
                        (info.arrivalDayOffset ? ' (' + words.offsetDays(info.arrivalDayOffset) + ')' : '') +
                        station(info.arrivalTerminal),
                  ]
                    .filter(Boolean)
                    .join(' · ');
                return (
                  <li key={index}>
                    <Go go={go} to={{ id: s.id, place: s.region }}>
                      {airline && <Mark brand={airline} size={24} />}
                      <b>{info?.number ?? titleOf(airline, words.tag)}</b>
                      <span>{'count' in s ? words.performed(s.count) : titleOf(airline, words.tag)}</span>
                      <ChevronRightIcon />
                    </Go>
                    <div>
                      {'count' in s && (
                        <>
                          {s.seats !== undefined && <p>{words.seats(s.seats)}</p>}
                          {s.passengers !== undefined && <p>{words.passengers(s.passengers)}</p>}
                          {s.loadFactor !== undefined && (
                            <p>
                              {words.occupancy(
                                new Intl.NumberFormat(words.tag, { style: 'percent', maximumFractionDigits: 1 }).format(
                                  s.loadFactor,
                                ),
                              )}
                            </p>
                          )}
                          {s.aircraftMix && (
                            <p>
                              {words.equipment} ·{' '}
                              {Object.entries(s.aircraftMix)
                                .map(([code, n]) => code + ' × ' + n)
                                .join(words.comma)}
                            </p>
                          )}
                        </>
                      )}
                      {hours && (
                        <p>
                          {hours}
                          {info?.days && ' · ' + daysOf(info.days, words)}
                        </p>
                      )}
                      {dated?.minutes !== undefined && (
                        <p>{words.elapsed(Math.floor(dated.minutes / 60), dated.minutes % 60)}</p>
                      )}
                      {dated?.ambiguous && <p>{words.ambiguous}</p>}
                      {info?.aircraftType && (
                        <p>
                          {words.aircraft}{' '}
                          <Go go={go} to={{ model: info.aircraftType, id: s.id }}>
                            {directory.equipment.find((a) => a.id === info.aircraftType)?.name ?? info.aircraftType}
                          </Go>
                        </p>
                      )}
                      {info?.shares && (
                        <p>
                          {words.codeshare} {info.shares.join(words.comma)}
                        </p>
                      )}
                      {info?.itinerary && (
                        <p>
                          {words.itinerary} {info.itinerary.join(' → ')}
                        </p>
                      )}
                      <small>
                        {dated ? dated.evidence.map((name) => sourceNames[name]).join(' + ') : sourceNames[s.source]}
                        {s.sample ? ' · ' + words.sample : ''} ·{' '}
                        {s.source === 'us'
                          ? ''
                          : (s.source === 'hk' ? words.observed + ' · ' + words.hongKongDate : words.scheduled) + ' · '}
                        {period(s, words)}
                      </small>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}

export function FlightPanel({
  directory,
  route,
  go,
  brand,
  airport,
  asked,
}: Shared & { brand?: PageBrand; airport?: Airport; asked: Routes }) {
  const words = useWords();
  const { value: network } = asked;
  const { leg, flight, day: _, ...base } = route;
  const selected = connectionOf(network, leg);
  const { shown, more } = useMore(network?.pairs.length ?? 0);
  const title = selected
    ? [titleOf(selected.from.city, words.tag), titleOf(selected.to.city, words.tag)].join(' · ')
    : (flight ?? words.routes);
  const name = titleOf(brand, words.tag) ?? titleOf(airport, words.tag);
  const list = !selected;
  const back = list ? base : { ...base, flight, leg: flight ? undefined : 'all' };
  return (
    <>
      <Head
        title={title}
        mark={
          brand ? (
            <Mark brand={brand} size={36} />
          ) : (
            <Sign>
              <PlaneIcon />
            </Sign>
          )
        }
        note={name}
        wide
        back={back}
        go={go}
      />
      {!network ? (
        <Waiting {...asked} />
      ) : (
        <>
          {selected ? (
            <Details directory={directory} route={route} connection={selected} network={network} go={go} />
          ) : list && network.pairs.length ? (
            <>
              <section>
                <h2>
                  <GlobeIcon />
                  {scopeOf(network, words)}
                </h2>
                <ul className="rows">
                  {network.pairs.slice(0, shown).map(({ from, to, code, services }) => {
                    const forward = services.some((s) => s.from === from.iata),
                      reverse = services.some((s) => s.from === to.iata);
                    const arrow = forward && reverse ? ' ↔ ' : ' → ';
                    const [origin, destination] = forward ? [from, to] : [to, from];
                    return (
                      <li key={code}>
                        <Go go={go} to={{ ...route, leg: code, day: undefined }}>
                          <i aria-hidden>
                            <Flag place={to.region} />
                          </i>
                          <b>
                            {titleOf(origin.city, words.tag)}
                            {arrow}
                            {titleOf(destination.city, words.tag)}
                          </b>
                          <small>
                            {origin.iata}
                            {arrow}
                            {destination.iata}
                          </small>
                          <ChevronRightIcon />
                        </Go>
                      </li>
                    );
                  })}
                </ul>
                {more}
              </section>
            </>
          ) : (
            <p className="credit">{words.noRoutes}</p>
          )}
          <Coverage network={network} />
        </>
      )}
    </>
  );
}
