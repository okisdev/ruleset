import { MapPinIcon } from '@mokiea/react/icon';
import { kilometers } from 'atlas-pipeline/distance';
import type { Line, Link, Pattern, Place } from 'atlas-pipeline/transport/model';
import { waysFrom } from 'atlas-pipeline/transport/net';
import { hoursFrom } from 'atlas-pipeline/transport/timetable';
import { useDeferredValue, useMemo, useState } from 'react';
import { airportRoute } from '../../search/names.ts';
import { stationsAt } from '../../search/read.ts';
import { booksAt, facilitiesOf, frequenciesOn, linksOf } from '../../transport/data.ts';
import { findIn } from '../../transport/find.ts';
import { useAsked, Waiting } from '../address.tsx';
import { Indoors } from '../indoor.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { LiveBoard, Timetable } from './board.tsx';
import { Demand } from './demand.tsx';
import { useLoaded } from './hooks.ts';
import { clock, LineRow, lineRoute, More, operatorNames, PlaceRow, placeRoute, type Props, headed } from './parts.tsx';
import { Status } from './status.tsx';

const mostWalks = 10;
const mostExits = 24;
const mostGoals = 12;
const stationsWithin = 1;
const airportsWithin = 4;

const regionOf = ({ id }: Place) => id.split('-')[0];

/** Where the trip from the open place goes. */
export function Destination({ view, route, go }: Props) {
  const { transport: l, missing } = useWords();
  const { net, stop, to } = view;
  const [text, type] = useState('');
  const wanted = useDeferredValue(text.trim());
  const found = useMemo(() => (wanted ? findIn(net, wanted, mostGoals).places : []), [net, wanted]);
  if (to || !stop || !net.has('plan')) return null;
  return (
    <>
      <input
        className="rail-input"
        type="search"
        aria-label={l.to}
        placeholder={l.to}
        value={text}
        onChange={(event) => type(event.target.value)}
      />
      {wanted && !found.length && <None>{missing}</None>}
      {found.length > 0 && (
        <ul className="rows connections">
          {found
            .filter(({ id }) => id !== stop.id)
            .map((place) => (
              <li key={place.id}>
                <PlaceRow
                  net={net}
                  place={place}
                  to={{ ...placeRoute(route, stop.id), to: place.id, at: route.at }}
                  go={go}
                />
              </li>
            ))}
        </ul>
      )}
    </>
  );
}

/** The lines that leave here, one row for each way they go, with their first and last departure. */
function Services({ view, route, go }: Props) {
  const words = useWords();
  const { transport: l, field } = words;
  const { net, places, day } = view;
  const timed = net.entry.timetables.some(({ only }) => !only || places.some((place) => only.includes(place)));
  const asked = useLoaded(timed ? ['hours', net.entry.id, places.join(), day].join(' ') : undefined, async () => {
    const [own, posted] = await Promise.all([booksAt(net, places, day), frequenciesOn(net, day)]);
    return hoursFrom([...new Set([...own, ...posted])], new Set(places), day);
  });
  const rows = useMemo(() => {
    const found = new Map<string, { line: Line; pattern: Pattern; next: string; count: number }>();
    for (const { pattern, index } of net.callsAt(places)) {
      const next = pattern.calls[index + 1];
      if (next === undefined && !pattern.both) continue;
      for (const id of pattern.lines) {
        const line = net.line(id);
        const key = pattern.both ? id : `${id} ${next}`;
        const known = found.get(key);
        if (line && (!known || known.pattern.calls.length < pattern.calls.length))
          found.set(key, { line, pattern, next, count: index + 1 });
      }
    }
    return [...found.values()].sort((a, b) =>
      (a.line.sign ?? a.line.name).localeCompare(b.line.sign ?? b.line.name, 'en', { numeric: true }),
    );
  }, [net, places]);
  if (!rows.length) return null;
  const hoursOf = ({ line, pattern, next }: (typeof rows)[number]) => {
    const all = [...(asked.value ?? [])].filter(([key]) =>
      pattern.both ? key.startsWith(`${line.id} `) : key === `${line.id} ${next}`,
    );
    if (!all.length) return;
    return `${clock(Math.min(...all.map(([, { first }]) => first)))} · ${clock(Math.max(...all.map(([, { last }]) => last)))}`;
  };
  return (
    <section>
      <h2>{asked.value?.size ? l.firstLast : l.lines}</h2>
      {asked.failed && <Waiting {...asked} />}
      <ul className="rows connections">
        {rows.map((row) => {
          const { line, pattern, next } = row;
          const goal = headed(net, pattern, field);
          return (
            <li key={`${line.id} ${next}`}>
              <LineRow
                net={net}
                line={line}
                to={lineRoute(route, line.id, pattern.both ? undefined : pattern.id)}
                go={go}
                {...(pattern.both ? {} : { title: goal, detail: `${l.nextStop} ${net.place(next)?.[field]}` })}
              >
                {hoursOf(row)}
              </LineRow>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Exits({ view, route, go }: Props) {
  const { transport: l } = useWords();
  const [all, show] = useState(false);
  const { doors, door } = view;
  const order = new Intl.Collator('en', { numeric: true });
  const sorted = doors.toSorted((a, b) => order.compare(a.ref ?? '~', b.ref ?? '~'));
  if (!doors.length) return null;
  const marks = ({ stepFree, lift }: (typeof doors)[number]) =>
    [...(stepFree ? [l.stepFree] : []), ...(lift ? [l.lift] : [])].join(' · ');
  return (
    <section>
      <h2>{l.gates}</h2>
      <nav className="chips">
        {sorted
          .filter(({ ref }) => ref)
          .slice(0, all ? undefined : mostExits)
          .map((exit, i) => (
            <Go key={i} go={go} to={{ ...route, exit: route.exit === exit.ref ? undefined : exit.ref }}>
              {exit.ref}
            </Go>
          ))}
      </nav>
      {door && (
        <p className="rail-note">{[door.ref, door.name, door.local, marks(door)].filter(Boolean).join(' · ')}</p>
      )}
      {!all && sorted.length > mostExits && (
        <nav className="rail-actions">
          <button type="button" onClick={() => show(true)}>
            {l.all} · {sorted.length}
          </button>
        </nav>
      )}
    </section>
  );
}

/** The ways to walk to other places, and between the parts of this one. */
function Walks({ view, route, go }: Props) {
  const words = useWords();
  const { transport: l } = words;
  const { net, places } = view;
  const asked = useLoaded(net.has('walks') ? `links ${net.entry.id}` : undefined, () => linksOf(net.entry));
  const ways = useMemo(() => (asked.value ? waysFrom(asked.value) : undefined), [asked.value]);
  const inside = new Set(places);
  const seen = new Set<string>();
  const walks = places
    .flatMap((id) => ways?.get(id) ?? [])
    .sort((a, b) => a.metres - b.metres)
    .filter(({ from, to }) => {
      const key = inside.has(to) ? [from, to].sort().join(' ') : to;
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, mostWalks);
  if (asked.failed) return <Waiting {...asked} />;
  if (!walks.length) return null;
  const about = ({ from, to, exit, entry, stepFree, indoor, paid, kind }: Link) => {
    const start = inside.has(to) ? net.place(from) : undefined;
    return [
      start && `${l.from} ${operatorNames(net, start.operators, words) || start[words.field]}`,
      inside.has(to) && operatorNames(net, net.place(to)?.operators, words),
      exit && entry ? `${exit} → ${entry}` : (exit ?? entry),
      stepFree && l.stepFree,
      indoor && l.underground,
      kind === 'transfer' && paid === false && l.leaveGates,
    ]
      .filter(Boolean)
      .join(' · ');
  };
  const border = walks.some(({ from, to }) => net.place(from)?.border || net.place(to)?.border);
  return (
    <section>
      <h2>{l.walks}</h2>
      <ul className="rows connections">
        {walks.map((link) => {
          const place = net.place(link.to);
          return (
            place && (
              <li key={`${link.from} ${link.to}`}>
                <PlaceRow
                  net={net}
                  place={place}
                  to={{ ...placeRoute(route, place.id), exit: link.entry }}
                  go={go}
                  detail={about(link) || undefined}
                >
                  {l.metres(link.metres)}
                  {link.seconds ? ` · ${l.minutes(Math.ceil(link.seconds / 60))}` : ''}
                </PlaceRow>
              </li>
            )
          );
        })}
      </ul>
      <p className="rail-note">{border ? l.border : l.walkNote}</p>
    </section>
  );
}

function Facilities({ view }: Props) {
  const { transport: l, field } = useWords();
  const { net, places } = view;
  const [open, show] = useState(false);
  const asked = useAsked(open ? net.entry.id : undefined, facilitiesOf);
  if (!net.has('facilities')) return null;
  const i = field === 'name' ? 0 : 1;
  const rows = new Set(
    places.flatMap((id) =>
      (asked.value?.places[id] ?? []).map(([kind, where, zh]) =>
        [asked.value!.kinds[kind][i], i ? zh : where].filter(Boolean).join(' · '),
      ),
    ),
  );
  return (
    <More title={l.facilities} onOpen={() => show(true)}>
      {!asked.value ? (
        <Waiting {...asked} />
      ) : rows.size ? (
        <ul>
          {[...rows].map((row) => (
            <li key={row}>{row}</li>
          ))}
        </ul>
      ) : (
        <p>{l.noFacilities}</p>
      )}
      <p className="rail-note">{l.indoorNote}</p>
    </More>
  );
}

/** Stations of other networks and airports of the directory close by. */
function Around({ view, directory, go }: Props) {
  const { transport: l, field, empty } = useWords();
  const { net, stop } = view;
  const [open, show] = useState(false);
  const stations = useAsked(open && stop ? regionOf(stop) : undefined, stationsAt);
  if (!stop?.position) return null;
  const position = stop.position;
  const near = [
    ...(stations.value ?? [])
      .filter(({ networks }) => !networks?.includes(net.entry.id))
      .map((station) => ({
        key: station.id,
        to: { place: station.region, station: station.id },
        name: station[field],
        away: kilometers(position, station.position),
        most: stationsWithin,
      })),
    ...directory.airports
      .filter(({ status }) => !status)
      .map((airport) => ({
        key: airport.id,
        to: airportRoute(airport),
        name: [airport.iata, airport[field]].filter(Boolean).join(' · '),
        away: kilometers(position, airport.position),
        most: airportsWithin,
      })),
  ]
    .filter(({ away, most }) => away <= most)
    .sort((a, b) => a.away - b.away);
  return (
    <More title={`${l.nearby} · ${l.straight}`} onOpen={() => show(true)}>
      {!stations.value ? (
        <Waiting {...stations} />
      ) : near.length ? (
        <ul className="rows">
          {near.map(({ key, to, name, away }) => (
            <li key={key}>
              <Go go={go} to={to}>
                <b>{name}</b>
                <small>{l.metres(away * 1000)}</small>
              </Go>
            </li>
          ))}
        </ul>
      ) : (
        <p>{empty}</p>
      )}
    </More>
  );
}

/** A place with what comes next, where its lines go and what is around it. */
export function PlacePage(props: Props & { stop: Place }) {
  const words = useWords();
  const { transport: l, field } = words;
  const { view, route, go, stop, directory } = props;
  const { net, places, counting } = view;
  const parent = net.place(stop.parent);
  const parts = net.parts(stop.id).filter(({ kind }) => kind !== 'platform' && kind !== 'entrance');
  const tracks = net.linesAt(places, 'infrastructure');
  const indoor = net.entry.indoor?.find((id) => places.includes(id));
  const airport = directory.airports.find(({ id }) => id === stop.airport);
  const guides = (net.entry.guides ?? []).flatMap(({ schemes, address, ...names }) => {
    const code = schemes.map((scheme) => net.code(stop, scheme)).find(Boolean);
    return code ? [{ name: names[field], url: address[field].replace('{code}', code) }] : [];
  });
  const notes = [
    stop.status && l[stop.status],
    stop.occasional && l.occasional,
    stop.riders && `${l.riders}: ${l.perDay(stop.riders.daily, stop.riders.year)}`,
  ].filter(Boolean);
  return (
    <>
      <nav className="chips">
        {parent && (
          <Go go={go} to={placeRoute(route, parent.id)}>
            {l.partOf} {parent[field]}
          </Go>
        )}
        {stop.listed && (
          <Go go={go} to={{ place: regionOf(stop), station: stop.id }}>
            <MapPinIcon />
            {l.place}
          </Go>
        )}
        {airport && (
          <Go go={go} to={airportRoute(airport)}>
            {[airport.iata, ...(stop.terminals ?? []), l.airport].filter(Boolean).join(' · ')}
          </Go>
        )}
        {net.has('demand') && (
          <Go go={go} to={{ ...placeRoute(route, stop.id), layer: counting ? undefined : 'demand' }}>
            {counting ? l.lines : l.demand}
          </Go>
        )}
      </nav>
      {notes.length > 0 && <p className="rail-note">{notes.join(' · ')}</p>}
      {stop.note && (
        <p className="rail-note" lang="en">
          {stop.note}
        </p>
      )}
      {counting ? (
        <Demand {...props} />
      ) : (
        <>
          {!stop.occasional && <Destination {...props} />}
          <LiveBoard key={`live ${stop.id}`} {...props} />
          <Status view={view} lines={net.linesAt(places)} />
          <Timetable key={stop.id} {...props} />
          <Services {...props} />
          {parts.length > 0 && (
            <section>
              <h2>{l.members}</h2>
              <ul className="rows connections">
                {parts.map((place) => (
                  <li key={place.id}>
                    <PlaceRow
                      net={net}
                      place={place}
                      to={placeRoute(route, place.id)}
                      go={go}
                      detail={operatorNames(net, place.operators, words) || undefined}
                    >
                      {place.riders && l.perDay(place.riders.daily, place.riders.year)}
                    </PlaceRow>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Exits {...props} />
          {indoor && <Indoors key={`${indoor} ${route.exit}`} network={net.entry} place={indoor} exit={route.exit} />}
          <Walks {...props} />
          <Facilities key={`facilities ${stop.id}`} {...props} />
          {tracks.length > 0 && (
            <More title={`${l.infrastructure} · ${tracks.length}`} open={!net.entry.counts.services}>
              <ul className="rows connections">
                {tracks.map((line) => (
                  <li key={line.id}>
                    <LineRow net={net} line={line} to={lineRoute(route, line.id)} go={go} />
                  </li>
                ))}
              </ul>
            </More>
          )}
          <Around key={`around ${stop.id}`} {...props} />
          {guides.length > 0 && (
            <p className="credit">
              {guides.map(({ name, url }, i) => (
                <span key={name}>
                  {i > 0 && ' · '}
                  <a href={url} target="_blank" rel="noopener">
                    {name}
                  </a>
                </span>
              ))}
            </p>
          )}
        </>
      )}
    </>
  );
}
