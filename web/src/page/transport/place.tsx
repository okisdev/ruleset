import { textIn, textsOf, titleOf } from 'atlas-pipeline/languages';
import { MapPinIcon } from '@mokiea/react/icon';
import { kilometers } from 'atlas-pipeline/distance';
import type { Link, Place } from 'atlas-pipeline/transport/model';
import { airportRoute } from '../../search/names.ts';
import { stationsAt } from '../../search/read.ts';
import { facilitiesOf } from '../../transport/data.ts';
import { useAsked, Waiting } from '../address.tsx';
import { Indoors } from '../indoor.tsx';
import { useWords } from '../language.ts';
import { None } from '../none.tsx';
import { Go } from '../panel.tsx';
import { LiveBoard, Timetable } from './board.tsx';
import { Demand } from './demand.tsx';
import {
  Item,
  LineRow,
  lineLit,
  lineRoute,
  operatorNames,
  placeLit,
  PlaceRow,
  placeRoute,
  type Props,
} from './parts.tsx';
import { Lines } from './services.tsx';
import { Status } from './status.tsx';

const stationsWithin = 1;
const airportsWithin = 4;
const order = new Intl.Collator('en', { numeric: true });

const regionOf = ({ id }: Place) => id.split('-')[0];

function Exits({ view, route, go }: Props) {
  const { transport: l } = useWords();
  const { doors, door } = view;
  if (!doors.length) return null;
  const marks = ({ stepFree, lift }: (typeof doors)[number]) =>
    [...(stepFree ? [l.stepFree] : []), ...(lift ? [l.lift] : [])].join(' · ');
  return (
    <section>
      <h2>{l.gates}</h2>
      <nav className="chips">
        {doors
          .filter(({ ref }) => ref)
          .sort((a, b) => order.compare(a.ref!, b.ref!))
          .map((exit, i) => (
            <span key={i} data-active={exit === door || undefined}>
              <Go go={go} to={{ ...route, exit: exit === door ? undefined : exit.ref }}>
                {exit.ref}
              </Go>
            </span>
          ))}
      </nav>
      {door && (
        <p className="note">
          {[door.ref, ...textsOf({ names: door.names ?? {} }), marks(door)].filter(Boolean).join(' · ')}
        </p>
      )}
    </section>
  );
}

/** The ways to walk to other places, and between the parts of this one. */
function Walks({ view, route, go }: Props) {
  const words = useWords();
  const { transport: l } = words;
  const { net, places, links, walks } = view;
  if (links.failed) return <Waiting {...links} />;
  if (!walks?.length) return null;
  const inside = new Set(places);
  const about = ({ from, to, exit, entry, stepFree, indoor, paid, kind }: Link) => {
    const start = inside.has(to) ? net.place(from) : undefined;
    return [
      start && `${l.from} ${operatorNames(net, start.operators, words) || titleOf(start, words.tag)}`,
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
      <ul className="rows">
        {walks.map((link) => {
          const place = net.place(link.to);
          return (
            place && (
              <Item key={`${link.from} ${link.to}`} lit={placeLit(place)}>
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
              </Item>
            )
          );
        })}
      </ul>
      <p className="note">{border ? l.border : l.walkNote}</p>
    </section>
  );
}

/** Stations of other networks and airports of the directory close by. */
function Near({ view, directory, go }: Props) {
  const { transport: l, tag } = useWords();
  const { net } = view;
  const stop = view.stop!;
  const stations = useAsked(regionOf(stop), stationsAt);
  const position = stop.position!;
  if (stations.failed) return <Waiting {...stations} />;
  const near = [
    ...(stations.value ?? [])
      .filter(({ networks }) => !networks?.includes(net.entry.id))
      .map((station) => ({
        key: station.id,
        to: { place: station.region, station: station.id },
        name: titleOf(station, tag),
        position: station.position,
        most: stationsWithin,
      })),
    ...directory.airports
      .filter(({ status }) => !status)
      .map((airport) => ({
        key: airport.id,
        to: airportRoute(airport),
        name: [airport.iata, titleOf(airport, tag)].filter(Boolean).join(' · '),
        position: airport.position,
        most: airportsWithin,
      })),
  ]
    .map((other) => ({ ...other, away: kilometers(position, other.position) }))
    .filter(({ away, most }) => away <= most)
    .sort((a, b) => a.away - b.away);
  if (!near.length) return null;
  return (
    <section>
      <h2>
        {l.nearby} · {l.straight}
      </h2>
      <ul className="rows">
        {near.map(({ key, to, name, away, position: at }) => (
          <Item key={key} lit={{ key: `near ${key}`, at }}>
            <Go go={go} to={to}>
              <b>{name}</b>
              <small>{l.metres(away * 1000)}</small>
            </Go>
          </Item>
        ))}
      </ul>
    </section>
  );
}

function Around(props: Props) {
  return (
    <div className="columns">
      <Exits {...props} />
      <Walks {...props} />
      <Near {...props} />
    </div>
  );
}

function Facilities({ view }: Props) {
  const { transport: l, tag } = useWords();
  const { net, places } = view;
  const asked = useAsked(net.has('facilities') ? net.entry.id : undefined, facilitiesOf);
  if (!net.has('facilities')) return null;
  if (!asked.value) return <Waiting {...asked} />;
  const { kinds, places: held } = asked.value;
  const rows = new Set(
    places.flatMap((id) =>
      (held[id] ?? []).map(([kind, where]) =>
        [textIn(kinds[kind], tag), textIn(where, tag)].filter(Boolean).join(' · '),
      ),
    ),
  );
  return (
    <section>
      <h2>{l.facilities}</h2>
      {rows.size ? (
        <ul className="lists">
          {[...rows].map((row) => (
            <li key={row}>{row}</li>
          ))}
        </ul>
      ) : (
        <p className="note">{l.noFacilities}</p>
      )}
    </section>
  );
}

/** The stations of an interchange, which their own operators name and run. */
function Parts({ view, route, go }: Props) {
  const words = useWords();
  const { net, stop } = view;
  const parts = net.parts(stop!.id).filter(({ kind }) => kind !== 'platform' && kind !== 'entrance');
  return (
    <ul className="rows">
      {parts.map((place) => (
        <Item key={place.id} lit={placeLit(place)}>
          <PlaceRow
            net={net}
            place={place}
            to={placeRoute(route, place.id)}
            go={go}
            detail={operatorNames(net, place.operators, words) || undefined}
          >
            {place.riders && words.transport.perDay(place.riders.daily, place.riders.year)}
          </PlaceRow>
        </Item>
      ))}
    </ul>
  );
}

/** Where else the place leads: what it is part of, its page in the directory and its airport. */
function About({ view, route, go, stop, directory }: Props & { stop: Place }) {
  const { transport: l, tag } = useWords();
  const { net } = view;
  const parent = net.place(stop.parent);
  const airport = directory.airports.find(({ id }) => id === stop.airport);
  if (!parent && !stop.listed && !airport && !stop.riders && !stop.note) return null;
  return (
    <footer>
      <nav className="chips">
        {parent && (
          <Go go={go} to={placeRoute(route, parent.id)}>
            {l.partOf} {titleOf(parent, tag)}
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
      </nav>
      {stop.riders && (
        <p className="note">
          {l.riders}: {l.perDay(stop.riders.daily, stop.riders.year)}
        </p>
      )}
      {stop.note && (
        <p className="note" lang="en">
          {stop.note}
        </p>
      )}
    </footer>
  );
}

function Guides({ view, stop }: Pick<Props, 'view'> & { stop: Place }) {
  const { tag } = useWords();
  const { net } = view;
  const guides = (net.entry.guides ?? []).flatMap(({ schemes, address, ...guide }) => {
    const code = schemes.map((scheme) => net.code(stop, scheme)).find(Boolean);
    return code ? [{ name: titleOf(guide, tag), url: textIn(address, tag)!.replace('{code}', code) }] : [];
  });
  if (!guides.length) return null;
  return (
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
  );
}

/** A place with what comes next, where its lines go and what is around it. */
export function PlacePage(props: Props & { stop: Place; open: string }) {
  const { transport: l } = useWords();
  const { view, route, go, stop, open } = props;
  const { net, places, live } = view;
  const indoor = net.entry.indoor?.find((id) => places.includes(id));
  const lines = <Lines {...props} />;
  function body() {
    switch (open) {
      case 'board':
        return live ? (
          <>
            <LiveBoard key={stop.id} {...props} />
            {view.board.failed && lines}
          </>
        ) : (
          <Timetable key={stop.id} {...props} otherwise={lines} />
        );
      case 'lines':
        return (
          <>
            {lines}
            <Guides view={view} stop={stop} />
          </>
        );
      case 'parts':
        return <Parts {...props} />;
      case 'around':
        return <Around {...props} />;
      case 'inside':
        return (
          <>
            {indoor && <Indoors key={`${indoor} ${route.exit}`} network={net.entry} place={indoor} exit={route.exit} />}
            <Facilities {...props} />
          </>
        );
      case 'demand':
        return <Demand {...props} />;
      case 'tracks':
        return (
          <ul className="rows">
            {net.linesAt(places, 'infrastructure').map((line) => (
              <Item key={line.id} lit={lineLit(line.id)}>
                <LineRow net={net} line={line} to={lineRoute(route, line.id)} go={go} />
              </Item>
            ))}
          </ul>
        );
      case 'status':
        return <Status view={view} lines={net.linesAt(places)} />;
      default:
        return <None>{l.nothing}</None>;
    }
  }
  return (
    <>
      {body()}
      <About {...props} />
    </>
  );
}
