import { DoorOpenIcon, CircleInfoIcon, MapPinIcon, PlaneIcon, TicketIcon } from '@mokiea/react/icon';
import type { Viewport } from 'atlas-pipeline/formats';
import { accessBounds, type AccessFile, type AccessPoint } from '../access.ts';
import { airportRoute } from '../search/names.ts';
import { stationsAt } from '../search/read.ts';
import { type Asked, Waiting, useAsked } from './address.tsx';
import { useWords } from './language.ts';
import { Sign } from './mark.tsx';
import { None } from './none.tsx';
import { Fact, Go, Head, type Shared } from './panel.tsx';
import { useMore } from './stores.tsx';
import type { MapPoint } from './points.ts';
import type { Route } from './route.ts';

export function accessRegion({ place, access, kind, id }: Route, view?: Viewport) {
  if (access) return place;
  if (!view || id || (kind && kind !== 'travel')) return;
  const { west, south, north, east, zoom } = view;
  if (zoom < 12) return;
  return Object.keys(accessBounds).find((key) => {
    const [w, s, e, n] = accessBounds[key];
    return (!place || key === place) && west <= e && east >= w && north >= s && south <= n;
  });
}

export function accessPoints(region?: string, file?: AccessFile, view?: Viewport): MapPoint[] {
  if (!file || !region || !view || view.zoom < 14) return [];
  return file.points.flatMap(({ position: [x, y], kind, ...point }) =>
    x >= view.west && x <= view.east && y >= view.south && y <= view.north
      ? [{ ...point, position: [x, y] as [number, number], type: kind, region }]
      : [],
  );
}

const icons = { entrance: DoorOpenIcon, gate: TicketIcon, facility: CircleInfoIcon };

export function AccessLinks({
  asked,
  go,
  region,
  airport,
  station,
}: Pick<Shared, 'go'> & {
  asked: Asked<AccessFile>;
  region: string;
  airport?: string;
  station?: string;
}) {
  const words = useWords();
  const list = (asked.value?.points ?? [])
    .filter((p) => (airport ? p.airport === airport : station && p.station === station))
    .sort(
      (a, b) =>
        (a.terminal ?? '').localeCompare(b.terminal ?? '', words.tag, { numeric: true }) ||
        a[words.field].localeCompare(b[words.field], words.tag, { numeric: true }),
    );
  const { shown, more } = useMore(list.length);
  if (!list.length) return null;
  return (
    <section className="guide">
      <details>
        <summary>
          {airport ? words.gates : words.entrances} · {list.length}
        </summary>
        <ul className="rows">
          {list.slice(0, shown).map((p) => {
            const Icon = icons[p.kind];
            return (
              <li key={p.id}>
                <Go go={go} to={{ place: region, access: p.id }}>
                  <i aria-hidden>
                    <Icon />
                  </i>
                  <b>{p[words.field]}</b>
                  {p.terminal && <small>{p.terminal}</small>}
                </Go>
              </li>
            );
          })}
          {more && <li>{more}</li>}
        </ul>
      </details>
    </section>
  );
}

export function AccessCard({
  directory,
  route,
  go,
  asked,
  point,
}: Shared & { asked: Asked<AccessFile>; point?: AccessPoint }) {
  const words = useWords();
  const place = route.place;
  const airport = point?.airport && directory.airports.find(({ id }) => id === point.airport);
  const stations = useAsked(point?.station ? place : undefined, stationsAt);
  const station = stations.value?.find((s) => s.id === point?.station);
  const network =
    point?.kind === 'entrance'
      ? directory.transport.find(
          ({ id, capabilities }) => station?.networks?.includes(id) && capabilities.includes('exits'),
        )
      : undefined;
  const back = airport ? airportRoute(airport) : { place, station: point?.station };
  const Icon = point ? icons[point.kind] : MapPinIcon;
  return (
    <>
      <Head
        title={point?.[words.field] ?? words.map}
        note={[airport && (airport.iata ?? airport[words.field]), point?.terminal].filter(Boolean).join(' · ')}
        mark={
          <Sign>
            <Icon />
          </Sign>
        }
        go={go}
        back={back}
      />
      {!asked.value ? (
        <Waiting {...asked} />
      ) : !point ? (
        <None>{words.missing}</None>
      ) : (
        <>
          <dl className="facts">
            {point.level && <Fact sign={<CircleInfoIcon />} label={words.floor} values={point.level.split(';')} />}
            <Fact sign={<MapPinIcon />} label={words.position} values={[point.position.toReversed().join(', ')]} />
          </dl>
          {network && (
            <nav className="chips">
              <Go go={go} to={{ network: network.id, stop: point.station, exit: point.ref }}>
                {network[words.field]} · {point.ref}
              </Go>
            </nav>
          )}
          {(airport || point.station) && (
            <ul className="rows">
              <li>
                <Go go={go} to={back}>
                  <i aria-hidden>{airport ? <PlaneIcon /> : <DoorOpenIcon />}</i>
                  <b>{airport ? airport[words.field] : (station?.[words.field] ?? words.station)}</b>
                </Go>
              </li>
            </ul>
          )}
          <small className="credit">
            <a href={point.source} target="_blank" rel="noreferrer">
              OpenStreetMap
            </a>
            {' · '}
            <a href="/access/NOTICE.txt" target="_blank" rel="noreferrer">
              {words.data.license}
            </a>
          </small>
        </>
      )}
    </>
  );
}
