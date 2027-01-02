import type { Named, Viewport } from 'atlas-pipeline/formats';
import { titleOf } from 'atlas-pipeline/languages';
import { serviceTime } from 'atlas-pipeline/service-day';
import type { LiveBoard, LiveCall, LiveStatus, LiveTrains } from 'atlas-pipeline/transport/live';
import type { Line, Link, LiveKind, Mode, NetworkEntry, Point } from 'atlas-pipeline/transport/model';
import { type Net, waysFrom } from 'atlas-pipeline/transport/net';
import { preferences, type Preference } from 'atlas-pipeline/transport/plan';
import { useMemo, useState } from 'react';
import {
  demandOf,
  exitsOf,
  findTrips,
  linksOf,
  openNetwork,
  overviewOf,
  sectionsOf,
  spotsOf,
  trackCellsOf,
  tracksOf,
} from '../../transport/data.ts';
import {
  atHour,
  branchesOf,
  collect,
  drawHubs,
  drawJourney,
  drawOverview,
  drawStretches,
  drawTracks,
  drawTrip,
  drawVolume,
  drawWalks,
  frameAround,
  inView,
  meets,
  type Sections,
  type Stretch,
  sectionsIn,
  servicesShown,
  stretchesOf,
} from '../../transport/draw.ts';
import { boardKeys, boardOf, drawArrivals, drawTrains } from '../../transport/live.ts';
import { useAsked } from '../address.tsx';
import { useWords } from '../language.ts';
import { useLit } from '../lit.ts';
import type { MapPoint } from '../points.ts';
import type { Route } from '../route.ts';
import { useFeed, useFeeds, useJourneys, useLoaded, useNow, useSettled } from './hooks.ts';

const mostPins = 250;
const mostCells = 12;
export const mostPicks = 6;
/** A place with more boards than this shows one of them at a time. */
const mostBoards = 4;
const mostWalks = 10;
/** A pointer that rests on a row for this long wants to see its line. */
const rests = 90;
const second = 1000;

/** The first and the last day that a timetable of the network covers. */
export function coverage({ timetables }: NetworkEntry) {
  const from = timetables.map((table) => table.from).sort()[0];
  return from
    ? {
        from,
        to: timetables
          .map((table) => table.to)
          .sort()
          .at(-1)!,
      }
    : undefined;
}
const dayOf = (text?: string) =>
  text &&
  /^\d{4}-\d\d-\d\d$/.test(text) &&
  Number.isFinite(Date.parse(text)) &&
  new Date(text).toISOString().startsWith(text)
    ? text
    : undefined;
const secondsOf = (text?: string) => {
  const [, hour, minute] = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text ?? '') ?? [];
  return hour ? (Number(hour) * 60 + Number(minute)) * 60 : undefined;
};
export const picksOf = ({ lines }: Route) => lines?.split(',').filter(Boolean).slice(0, mostPicks) ?? [];
/** A network without services knows its trains one by one, so nobody can plan a change between them. */
export const isDirectOnly = ({ counts }: NetworkEntry) => !counts.services;
const counted = (layer?: string) => layer === 'demand' || layer === 'riders';
const isBus = (net: Net, id: string) => {
  const lines = net.linesAt(net.members(id));
  return lines.length > 0 && lines.every(({ mode }) => mode === 'bus');
};

function feedOf(net: Net | undefined, kind: LiveKind, key?: string) {
  const feed = net?.entry.live[kind];
  if (!net || !feed) return;
  if (feed.format === 'file')
    return net.has(kind) ? `/latest/catalog/transport/${net.entry.id}/${kind}.json` : undefined;
  return kind === 'status' ? `/live/${net.entry.id}/status` : key && `/live/${net.entry.id}/${kind}/${key}`;
}

/** The ways to walk from some places to others, the nearest first. A way between two of them counts once. */
function walksFrom(ways: ReadonlyMap<string, Link[]>, places: string[]): Link[] {
  const inside = new Set(places);
  const seen = new Set<string>();
  return places
    .flatMap((id) => ways.get(id) ?? [])
    .sort((a, b) => a.metres - b.metres)
    .filter(({ from, to }) => {
      const key = inside.has(to) ? [from, to].sort().join(' ') : to;
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, mostWalks);
}
/** Minutes until a live call, and none for one without a time or that does not run. */
export const minutesTo = ({ time, stopped }: Pick<LiveCall, 'time' | 'stopped'>, now: number) =>
  time === undefined || stopped ? undefined : Math.max(0, Math.ceil((time - now) / 60_000));

/** Everything that the panel and the map show of the open network. */
export function useTransport(route: Route, viewport?: Viewport) {
  const { transport: l, tag } = useWords();
  const id = route.network;
  const opened = useAsked(id, openNetwork);
  const net = opened.value;
  const entry = net?.entry;
  const now = useNow(!!id);
  const clock = useMemo(() => serviceTime(entry?.timezone ?? 'UTC', new Date(now)), [entry, now]);
  const day = dayOf(route.day) ?? clock.day;
  const at = secondsOf(route.at);
  const time = at ?? clock.minute * 60;
  const { layer } = route;

  const [stop, to] = [net?.place(route.stop), net?.place(route.to)];
  const places = useMemo(() => (net && stop ? net.members(stop.id) : []), [net, stop]);
  const pattern = net?.pattern(route.pattern);
  const line = net?.line(route.line ?? pattern?.lines[0]);
  const operator = route.operator ? net?.operators.get(route.operator) : undefined;
  const home = !(route.stop || route.line || route.pattern || route.trip || route.operator || route.spot);

  const trips = useLoaded(net && route.trip ? [id, route.trip, day, stop?.id].join(' ') : undefined, () =>
    findTrips(net!, route.trip!, day, stop?.id),
  );
  const found = trips.value?.[0];

  const sort = preferences.find((name) => name === route.sort) as Preference | undefined;
  /* A trip that begins now is not planned again with each minute that it stays open. */
  const [asked, ask] = useState({ key: '', time: 0 });
  const ends = net && stop && to && !route.trip && !isDirectOnly(net.entry) ? [stop.id, to.id, day, at].join(' ') : '';
  if (asked.key !== ends) ask({ key: ends, time });
  const journeys = useJourneys(
    ends && asked.key === ends
      ? { network: net!.entry.id, from: stop!.id, to: to!.id, date: day, time: asked.time, ...(sort ? { sort } : {}) }
      : undefined,
  );
  const journey = journeys.value?.[Number(route.run) || 0] ?? journeys.value?.[0];

  const { lines: compared } = route;
  const picks = useMemo(() => picksOf({ lines: compared }).flatMap((pick) => net?.line(pick) ?? []), [net, compared]);
  const mode = entry?.modes.find((name) => name === layer);
  const mapped = !!entry?.layers.overview;

  /** The services to draw from stop to stop, where no picture of the whole network has them. */
  const stretches = useMemo((): Stretch[] => {
    if (!net || found || route.trip) return [];
    if (journey) return stretchesOf(net, journey);
    if (to) return [];
    const whole = (services: Line[]) =>
      services.flatMap((service) =>
        branchesOf(net, service.id).map((branch) => ({ line: service, pattern: branch, calls: branch.calls })),
      );
    if (pattern) return [{ line, pattern, calls: pattern.calls }];
    if (line) return whole(line.role === 'corridor' ? line.over!.flatMap((base) => net.line(base) ?? []) : [line]);
    if (picks.length) return whole(picks);
    if (mapped || layer === 'demand' || mode === 'bus') return [];
    return whole(servicesShown(net, mode));
  }, [net, found, route.trip, journey, to, pattern, line, picks, mapped, layer, mode]);
  const wanted = useMemo(
    () => (found ? (found.pattern.path ?? []).filter((number) => number !== null) : sectionsIn(stretches)),
    [found, stretches],
  );
  const sections = useLoaded(wanted.length ? [id, ...wanted].join(' ') : undefined, () =>
    sectionsOf(net!.entry.id, wanted),
  );
  const drawn = wanted.length && !sections.failed ? sections.value : empty;

  const general = mapped && !stretches.length && !route.trip;
  const overview = useAsked(general ? id : undefined, overviewOf);
  const shown = useMemo(() => {
    const ids = new Set((line ? [line] : picks).map((picked) => picked.id));
    return (key: string, kind: Mode) =>
      ids.size
        ? ids.has(key)
        : operator
          ? !!net?.line(key)?.operators.includes(operator.id)
          : mode
            ? kind === mode
            : true;
  }, [net, line, picks, operator, mode]);
  const limited = !!(line || picks.length || operator || mode);
  const close = !!net?.has('tracks') && !!viewport && viewport.zoom >= 8 && layer !== 'riders' && !stretches.length;
  const cells = useAsked(close ? id : undefined, trackCellsOf);
  const files = close ? (cells.value ?? []).filter(({ frame }) => meets(frame, viewport)).map(({ file }) => file) : [];
  const near = useLoaded(files.length && files.length <= mostCells ? [id, ...files].join(' ') : undefined, () =>
    tracksOf(net!.entry.id, files),
  );
  const spots = useAsked(entry?.layers.spots && (route.spot || (viewport?.zoom ?? 0) >= 11) ? id : undefined, spotsOf);
  const spot = route.spot ? spots.value?.find((point) => String(point.id) === route.spot) : undefined;

  const around = !!stop && layer === 'around';
  const links = useLoaded(around && net?.has('walks') ? `links ${id}` : undefined, () => linksOf(net!.entry));
  const ways = useMemo(() => links.value && waysFrom(links.value), [links.value]);
  const walks = useMemo(() => ways && walksFrom(ways, places), [ways, places]);

  const lit = useSettled(useLit(), rests);
  const [kind, litId] = lit?.key.split(' ') ?? [];
  /** The way of the line that the reader points at, which the map has no other drawing of at a stop. */
  const pointed = useMemo((): Stretch[] => {
    if (!net || !stop || to || route.trip || counted(layer) || kind !== 'line') return [];
    const own = net.pattern(lit?.pattern);
    return (own ? [own] : branchesOf(net, litId)).map((way) => ({
      line: net.line(litId),
      pattern: way,
      calls: way.calls,
    }));
  }, [net, stop, to, route.trip, layer, kind, litId, lit?.pattern]);
  const pointedAt = useMemo(() => sectionsIn(pointed), [pointed]);
  const laid = useLoaded(pointedAt.length ? ['pointed', id, ...pointedAt].join(' ') : undefined, () =>
    sectionsOf(net!.entry.id, pointedAt),
  );

  const counting = layer === 'demand' && !!net?.has('demand');
  const demand = useLoaded(counting ? [id, stop?.id].join(' ') : undefined, () => demandOf(net!.entry, stop && places));
  const hour = Math.floor(time / 3600);

  const base = useMemo(() => {
    if (!net) return;
    if (counting && home) return demand.value && collect(drawVolume(net, atHour(demand.value, hour), tag));
    if (layer === 'riders' && home)
      return collect(
        drawVolume(
          net,
          net.places.map(({ id, riders }) => [id, riders?.daily ?? 0]),
          tag,
          1000,
        ),
      );
    if (journey) return drawn && collect(drawJourney(net, journey, drawn, tag));
    if (stretches.length) return drawn && collect(drawStretches(net, stretches, drawn, tag, picks.length > 1));
    if (near.value) return collect(drawTracks(net, near.value, limited ? shown : undefined));
    if (!general || !overview.value) return;
    return collect([...drawOverview(overview.value, shown), ...drawHubs(net, shown, tag, !!line)]);
  }, [
    net,
    counting,
    home,
    demand.value,
    hour,
    layer,
    journey,
    drawn,
    stretches,
    picks,
    near.value,
    limited,
    shown,
    general,
    overview.value,
    line,
    tag,
  ]);
  const tracks = useMemo(() => {
    if (!net || !(pointed.length || walks?.length)) return base;
    const way = pointed.length && (laid.value || !pointedAt.length) ? (laid.value ?? empty) : undefined;
    return collect([
      ...(base?.features ?? []),
      ...(way ? drawStretches(net, pointed, way, tag) : []),
      ...(walks ? drawWalks(net, walks, tag, l.metres) : []),
    ]);
  }, [net, base, pointed, pointedAt, laid.value, walks, l, tag]);
  const trip = useMemo(
    () => (net && found && drawn ? drawTrip(net, found.pattern, drawn, tag) : undefined),
    [net, found, drawn, tag],
  );
  const limits = !!(line || picks.length || operator);
  const bounds = useMemo(() => {
    if (trip) return frameAround(trip);
    if (journey || (limits && stretches.length)) return base && frameAround(base);
    if (limits) return overview.value && frameAround(collect(drawOverview(overview.value, shown)));
    return home && !route.to ? entry?.frame : undefined;
  }, [trip, journey, limits, stretches, base, overview.value, shown, home, route.to, entry]);

  const exits = useLoaded(net?.has('exits') && stop ? id : undefined, () => exitsOf(net!.entry));
  const doors = useMemo(() => exits.value?.filter(({ place }) => places.includes(place)) ?? [], [exits.value, places]);
  const door = route.exit ? doors.find(({ ref }) => ref === route.exit) : undefined;

  const today = day === clock.day && at === undefined;
  const keys = useMemo(() => (net && places.length ? boardKeys(net, places) : []), [net, places]);
  const [picked, pick] = useState('');
  const open = useMemo(
    () => (keys.length <= mostBoards ? keys : [keys.includes(picked) ? picked : keys[0]]),
    [keys, picked],
  );
  const live = !!entry?.live.boards && keys.length > 0 && today;
  const feeds = useFeeds<LiveBoard>(
    live && !to && !route.trip && !counting ? open.flatMap((key) => feedOf(net, 'boards', key) ?? []) : [],
    15 * second,
    45 * second,
  );
  const announced = useMemo(() => feeds.values && boardOf(open, feeds.values), [open, feeds.values]);
  const board = { ...feeds, value: announced };
  const tracked = net && line && entry?.live.trains ? net.code(line, entry.live.trains.scheme!) : undefined;
  const trains = useFeed<LiveTrains>(
    today && tracked ? feedOf(net, 'trains', tracked) : undefined,
    20 * second,
    120 * second,
  );
  const status = useFeed<LiveStatus>(
    feedOf(net, 'status'),
    60 * second,
    (entry?.live.status?.format === 'file' ? 600 : 120) * second,
  );

  const pins = useMemo(() => {
    const list: MapPoint[] = [];
    if (!net || trip || to || route.trip || !viewport) return list;
    const region = net.entry.regions[0];
    const stations = line?.places;
    if (stretches.length && !stop && home === false) return list;
    const visible = net.places.filter(({ id: key, position, parent, kind }) => {
      if (!position || !inView(position, viewport) || kind === 'platform' || kind === 'entrance') return false;
      const whole = viewport.zoom >= 14 ? kind !== 'complex' : !parent;
      if (stop) return key === stop.id || (!around && viewport.zoom >= 13 && whole);
      if (stations) return stations.includes(key);
      return whole && viewport.zoom >= (isBus(net, key) ? 13 : mapped ? 6 : 99);
    });
    const busy = (key: string) => net.linesAt(net.members(key), mapped ? 'infrastructure' : 'service').length;
    if (!counting && layer !== 'riders')
      for (const place of visible.length > mostPins
        ? visible.toSorted((a, b) => busy(b.id) - busy(a.id)).slice(0, mostPins)
        : visible)
        list.push({
          ...place,
          network: net.entry.id,
          position: place.position!,
          region,
          type: isBus(net, place.id) ? 'bus' : 'metro',
        });
    for (const { ref, names = {}, position } of doors.slice(0, 60))
      list.push({
        id: ref ?? titleOf({ names }, 'en'),
        position,
        region,
        type: 'entrance',
        names: ref ? { en: ref } : names,
      });
    if (viewport.zoom >= 11 && !stop)
      for (const { id: key, kind, position, ...spotted } of spots.value ?? [])
        if (kind !== 'station' && inView(position, viewport))
          list.push({ ...spotted, network: net.entry.id, id: String(key), position, region, type: 'spot' });
    return list;
  }, [
    net,
    trip,
    to,
    route.trip,
    viewport,
    line,
    stretches,
    stop,
    home,
    mapped,
    counting,
    layer,
    around,
    doors,
    spots.value,
  ]);

  const focus = useMemo((): (Named & { position: Point }) | undefined => {
    if (door) return { names: door.ref ? { en: door.ref } : (door.names ?? {}), position: door.position };
    if (trip || journey) return;
    const shownPlace = stop ?? spot;
    return (
      shownPlace?.position && {
        names: shownPlace.names,
        local: shownPlace.local,
        position: shownPlace.position,
      }
    );
  }, [door, trip, journey, stop, spot]);

  const vehicles = useMemo(() => {
    if (net && board.value && stop)
      return {
        data: drawArrivals(net, places, board.value.rows, (row) => {
          const minutes = minutesTo(row, now);
          return minutes === undefined ? row.line : `${row.line} · ${minutes ? l.minutes(minutes) : l.due}`;
        }),
      };
    if (net && trains.value && line) return { data: drawTrains(net, trains.value.trains) };
  }, [net, board.value, trains.value, stop, places, line, now, l]);

  return {
    active: !!id,
    opened,
    net,
    now,
    clock,
    day,
    at,
    time,
    today,
    hour,
    stop,
    to,
    places,
    line,
    pattern,
    operator,
    home,
    picks,
    mode,
    trips,
    found,
    journeys,
    journey,
    sort: sort ?? 'fast',
    sections: drawn,
    demand,
    counting,
    spot,
    spots,
    exits,
    doors,
    door,
    keys,
    open,
    pick,
    live,
    board,
    around,
    links,
    walks,
    trains,
    status,
    tracks,
    trip,
    bounds,
    pins,
    focus,
    focusZoom: stop && net && isBus(net, stop.id) ? 15 : 14,
    vehicles,
    failed: [overview, cells, near, spots, sections].find(({ failed }) => failed),
  };
}
const empty: Sections = new Map();
export type TransportView = ReturnType<typeof useTransport>;
/** The view once the network is there. */
export type OpenView = TransportView & { net: Net };
