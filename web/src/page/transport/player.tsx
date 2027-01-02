import type { Viewport } from 'atlas-pipeline/formats';
import { serviceDay } from 'atlas-pipeline/service-day';
import { daySeconds } from 'atlas-pipeline/transport/calendar';
import { type Pattern, type Point, tripKey } from 'atlas-pipeline/transport/model';
import { type Book, offsetsFor } from 'atlas-pipeline/transport/timetable';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { type FoundTrip, inTurn, sectionsOf, windowsOf } from '../../transport/data.ts';
import { collect, type Drawing, inView, pathBetween, type Sections } from '../../transport/draw.ts';
import { measure, type Measured, motionOf, type Sample } from '../../transport/motion.ts';
import { Waiting } from '../address.tsx';
import { useWords } from '../language.ts';
import { useLoaded } from './hooks.ts';
import { clock, type Props } from './parts.tsx';
import type { OpenView } from './view.ts';

/** Vehicles on the map, with the one that it keeps in the middle. */
export interface Playback {
  data: Drawing;
  focus?: Point;
}
export interface PlayerProps {
  viewport?: Viewport;
  display: (playback?: Playback) => void;
}

const span = 7200;
const speeds = [1, 60, 300, 900, 1800];
const tick = 100;
const noon = 12 * 3600;
/** From here on a train is on its track. Farther out it is on the straight line, which looks the same. */
const closeUp = 8;
const mostSections = 2500;

const vehicle = (
  { position, bearing, status }: Sample,
  number: string,
  solo: boolean,
  open?: Record<string, string>,
): GeoJSON.Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: position! },
  properties: {
    number,
    solo,
    stopped: status !== 'moving',
    bearing: bearing ?? 0,
    ...(open ? { open: JSON.stringify(open) } : {}),
  },
});

/** A clock that runs faster, stops at the end and waits while the page is hidden. */
function usePlayback(first: number, last: number, initial: number, waiting = false) {
  const [second, seek] = useState(initial);
  const [playing, play] = useState(false);
  const [rate, setRate] = useState(300);
  const ended = second >= last;
  const running = playing && !ended;
  useEffect(() => {
    if (!running || waiting) return;
    let before = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const passed = (Math.min(now - before, 5 * tick) * rate) / 1000;
      before = now;
      if (!document.hidden) seek((at) => Math.min(at + passed, last));
    }, tick);
    return () => clearInterval(timer);
  }, [running, waiting, rate, last]);
  const toggle = () => {
    if (ended) seek(first);
    play(!running);
  };
  const jump = (at: number) => {
    play(false);
    seek(at);
  };
  return { second, running, rate, setRate, toggle, jump, first, last };
}

function Controls({
  player,
  onClose,
  children,
  caption,
}: {
  player: ReturnType<typeof usePlayback>;
  onClose: () => void;
  children: ReactNode;
  caption: ReactNode;
}) {
  const { transport: l } = useWords();
  const { second, running, rate, setRate, toggle, jump, first, last } = player;
  return (
    <div className="rail-player">
      <div className="rail-actions">
        <button type="button" onClick={toggle}>
          {running ? l.pause : l.play}
        </button>
        <time>{clock(second)}</time>
        <select aria-label={l.speed} value={rate} onChange={(event) => setRate(Number(event.target.value))}>
          {speeds.map((speed) => (
            <option key={speed} value={speed}>
              {speed}×
            </option>
          ))}
        </select>
        {children}
        <button type="button" aria-label={l.stop} onClick={onClose}>
          ×
        </button>
      </div>
      <input
        type="range"
        aria-label={l.timeline}
        aria-valuetext={clock(second)}
        min={first}
        max={last}
        step={1}
        value={second}
        onChange={(event) => jump(Number(event.target.value))}
      />
      <div className="rail-ticks">
        <span>{clock(first)}</span>
        <span>{clock(last)}</span>
      </div>
      <div className="rail-caption">
        <strong>{l.playing}</strong>
        {caption}
      </div>
    </div>
  );
}

const positionsOf = ({ net }: Pick<OpenView, 'net'>, { calls }: Pattern) => calls.map((id) => net.place(id)?.position);

/** One trip on its track, without the parts that no source has. */
function OneTrip({ view, found, display, onClose }: Props & PlayerProps & { found: FoundTrip; onClose: () => void }) {
  const { transport: l, field } = useWords();
  const { net, sections, line, day } = view;
  const { book, trip, pattern } = found;
  const times = useMemo(() => book.times(trip), [book, trip]);
  const player = usePlayback(times[1], times.at(-2)!, times[1]);
  const [follow, setFollow] = useState(false);
  const sampler = useMemo(() => {
    const parts = pattern.calls.map((from, i) => {
      const path = sections && pathBetween(sections, pattern.path?.[i] ?? undefined, from);
      return path && measure(path);
    });
    return motionOf(times, positionsOf(view, pattern), (i) => parts[i]);
  }, [times, view, pattern, sections]);
  const sample = useMemo(() => sampler(player.second), [sampler, player.second]);
  const number = trip[5]?.[0] ?? line?.sign ?? '';
  useEffect(() => {
    display({
      data: collect(sample.position ? [vehicle(sample, number, true)] : []),
      focus: follow ? sample.position : undefined,
    });
  }, [sample, number, follow, display]);
  const next = pattern.calls[sample.index + 1];
  const status = {
    before: l.dwelling,
    stopped: l.dwelling,
    moving: `${Math.round(sample.speed ?? 0)} km/h`,
    gap: l.noTrack,
    arrived: l.arrived,
    after: l.arrived,
  }[sample.status];
  return (
    <Controls
      player={player}
      onClose={onClose}
      caption={
        <span>
          {status}
          {next && ` · ${l.nextStop} ${net.place(next)?.[field]} ${clock(times[2 * sample.index + 2])}`}
        </span>
      }
    >
      <button type="button" aria-pressed={follow} onClick={() => setFollow(!follow)} title={day}>
        {l.follow}
      </button>
    </Controls>
  );
}

interface Run {
  key: string;
  day: string;
  number: string;
  kind?: string;
  pattern: Pattern;
  /** Seconds of the open date. */
  times: number[];
}
/** The trips that are under way in two hours of the open date, each of them once. */
function runsIn(
  { net, day, mode, picks }: Pick<OpenView, 'net' | 'day' | 'mode' | 'picks'>,
  books: Book[],
  since: number,
): Run[] {
  const seen = new Set<string>();
  const ids = new Set(picks.map(({ id }) => id));
  return books.flatMap((book) => {
    const { from, to, profiles } = book.table;
    return offsetsFor(book.nights, since + span).flatMap((offset) => {
      const began = serviceDay(day, offset);
      if (began < from || began > to) return [];
      const active = book.active(began);
      return book.patterns().flatMap((pattern) => {
        const lines = pattern.lines.flatMap((id) => net.line(id) ?? []);
        if (
          lines.length &&
          ((mode && !lines.some((line) => line.mode === mode)) || (ids.size && !lines.some(({ id }) => ids.has(id))))
        )
          return [];
        return book.tripsOf(pattern.id).flatMap((trip): Run[] => {
          const [, , calendar, profile, start, numbers, kind] = trip;
          const begins = start + offset * daySeconds;
          const key = tripKey(trip);
          const id = [began, pattern.id, start, key].join(' ');
          if (!active[calendar] || begins > since + span || begins + profiles[profile].at(-1)! < since || seen.has(id))
            return [];
          seen.add(id);
          const times = profiles[profile].map((time) => begins + time);
          return [{ key, day: began, number: numbers?.[0] ?? lines[0]?.sign ?? '', kind, pattern, times }];
        });
      });
    });
  });
}

const gridOf = (viewport: Viewport) =>
  [Math.floor(viewport.west), Math.floor(viewport.south), Math.ceil(viewport.east), Math.ceil(viewport.north)] as [
    number,
    number,
    number,
    number,
  ];

/** Every train that the timetable has on the way in the part of the map that is shown. */
function AllTrips({ view, viewport, display, onClose }: Props & PlayerProps & { onClose: () => void }) {
  const { transport: l, field } = useWords();
  const { net, day, at, mode, picks, today, clock: now } = view;
  const [kind, choose] = useState('');
  const [waiting, wait] = useState(false);
  const player = usePlayback(0, daySeconds - 1, at ?? (today ? now.minute * 60 : noon), waiting);
  const since = Math.floor(player.second / span) * span;
  const grid = viewport && gridOf(viewport);
  const cell = grid?.join();
  const asked = useLoaded(grid && ['traffic', net.entry.id, day, since, ...grid].join(' '), async () =>
    (
      await inTurn(
        net.entry.timetables.filter(({ trips }) => trips),
        (entry) => windowsOf(net, entry, since, since + span, grid),
      )
    ).flat(),
  );
  /* The trains stay on the map while the files for another part of it arrive. */
  const [kept, keep] = useState<{ books: Book[]; since: number }>();
  if (asked.value && asked.value !== kept?.books) keep({ books: asked.value, since });
  const pending = !asked.value && (!kept || kept.since !== since);
  if (waiting !== pending) wait(pending);

  const runs = useMemo(
    () => (kept ? runsIn({ net, day, mode, picks }, kept.books, kept.since) : []),
    [net, day, mode, picks, kept],
  );
  const near = (viewport?.zoom ?? 0) >= closeUp;
  const needed = useMemo(() => {
    if (!near || !cell) return [];
    const [west, south, east, north] = cell.split(',').map(Number);
    const frame = { west, south, east, north, zoom: closeUp };
    const visible = new Map<string, boolean>();
    const shown = (id: string) => {
      const known = visible.get(id);
      if (known !== undefined) return known;
      const position = net.place(id)?.position;
      const inside = !!position && inView(position, frame);
      visible.set(id, inside);
      return inside;
    };
    const numbers = new Set<number>();
    for (const { pattern } of runs)
      pattern.path?.forEach((number, i) => {
        if (number !== null && (shown(pattern.calls[i]) || shown(pattern.calls[i + 1]))) numbers.add(number);
      });
    return [...numbers].slice(0, mostSections);
  }, [near, cell, runs, net]);
  const laid = useLoaded(needed.length ? [net.entry.id, since, needed.length, cell].join(' ') : undefined, () =>
    sectionsOf(net.entry.id, needed),
  );
  const samplers = useMemo(() => {
    const sections: Sections = laid.value ?? new Map();
    const measured = new Map<string, Measured>();
    return runs
      .filter((run) => !kind || run.kind === kind)
      .map((run) => {
        const { pattern, times } = run;
        const positions = positionsOf({ net }, pattern);
        const between = (i: number) => {
          const number = pattern.path?.[i] ?? undefined;
          if (number === undefined) return;
          const from = pattern.calls[i];
          const key = `${number} ${from}`;
          if (!measured.has(key)) {
            const ends = [positions[i], positions[i + 1]].filter((point) => point !== undefined);
            measured.set(key, measure(pathBetween(sections, number, from) ?? ends));
          }
          return measured.get(key);
        };
        return { run, sample: motionOf(times, positions, between) };
      });
  }, [runs, laid.value, kind, net]);
  const features = useMemo(
    () =>
      samplers.flatMap(({ run, sample }) => {
        const { times, key, day: began, number, pattern } = run;
        if (player.second < times[1] || player.second > times.at(-2)!) return [];
        const at = sample(player.second);
        if (!at.position || (viewport && !inView(at.position, viewport))) return [];
        return [vehicle(at, number, false, { trip: key, stop: pattern.calls[0], day: began })];
      }),
    [samplers, player.second, viewport],
  );
  useEffect(() => display({ data: collect(features) }), [features, display]);

  const kinds = useMemo(() => {
    const names = new Map<string, string>();
    for (const { table } of kept?.books ?? [])
      for (const [, , , , , , key] of table.trips) if (key) names.set(key, table.kinds?.[key]?.[field] ?? key);
    return [...names].sort(([a], [b]) => a.localeCompare(b, 'en'));
  }, [kept, field]);
  return (
    <Controls
      player={player}
      onClose={onClose}
      caption={asked.failed || pending ? <Waiting {...asked} /> : <span>{l.inView(features.length)}</span>}
    >
      {kinds.length > 1 && (
        <select aria-label={l.categories} value={kind} onChange={(event) => choose(event.target.value)}>
          <option value="">{l.categories}</option>
          {kinds.map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Controls>
  );
}

function Opener({
  label,
  display,
  children,
}: {
  label: string;
  display: PlayerProps['display'];
  children: (close: () => void) => ReactNode;
}) {
  const [open, show] = useState(false);
  useEffect(() => () => display(undefined), [display]);
  const close = () => {
    show(false);
    display(undefined);
  };
  if (open) return children(close);
  return (
    <nav className="chips rail-replay">
      <button type="button" onClick={() => show(true)}>
        {label}
      </button>
    </nav>
  );
}
export function TripPlayer(props: Props & PlayerProps & { found: FoundTrip }) {
  const { transport: l } = useWords();
  return (
    <Opener label={l.replay} display={props.display}>
      {(close) => <OneTrip {...props} onClose={close} />}
    </Opener>
  );
}
export function TrafficPlayer(props: Props & PlayerProps) {
  const { transport: l } = useWords();
  if (!props.view.net.has('motion')) return null;
  return (
    <Opener label={l.traffic} display={props.display}>
      {(close) => <AllTrips {...props} onClose={close} />}
    </Opener>
  );
}
