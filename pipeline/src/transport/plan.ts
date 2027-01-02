import { kilometers } from '../distance.ts';
import { serviceDay } from '../service-day.ts';
import { daySeconds } from './calendar.ts';
import type { Line, Link, Mode, Pattern } from './model.ts';
import { type Net, waysFrom } from './net.ts';
import { type Book, hoursAt, inForce, intervalsOn, offsetsFor } from './timetable.ts';

export const preferences = ['fast', 'changes', 'walk', 'direct'] as const;
export type Preference = (typeof preferences)[number];

/** Times are seconds from midnight of the date asked for. A ride without them is an estimate of its length only. */
export interface Ride {
  line: string;
  /** Missing on infrastructure, whose trains this network does not know. */
  pattern?: string;
  calls: string[];
  /** The number of the first call in the pattern. */
  index: number;
  seconds: number;
  kilometers: number;
  board?: number;
  alight?: number;
  basis: 'timetable' | 'interval' | 'estimate';
  /** The corridor that makes the next ride go on in the same vehicle. */
  through?: string;
}
export type Walk = Link & { seconds: number };
export type Leg = Ride | Walk;
export const isRide = (leg: Leg): leg is Ride => 'basis' in leg;
export interface Journey {
  legs: Leg[];
  seconds: number;
  /** When it begins and ends, unless a part of it is an estimate. */
  start?: number;
  end?: number;
  walking: number;
  rides: number;
}
export interface Query {
  from: string;
  to: string;
  date: string;
  /** Seconds from midnight. */
  time: number;
  sort?: Preference;
}

const minute = 60;
const walkingPace = 72 / minute;
const mostWalking = 1000;
const horizon = 4 * 3600;
const changing = 4 * minute;
/** How fast a mode goes between two calls, and the minutes that each call adds. Both are fits to the timetables. */
const pace: Record<Mode, [speed: number, call: number]> = {
  'high-speed': [250, 3],
  intercity: [90, 3],
  suburban: [85, 1.5],
  rail: [65, 1.4],
  metro: [64, 1.3],
  'light-rail': [27, 0.7],
  tram: [30, 1],
  monorail: [64, 1.3],
  'people-mover': [64, 1.2],
  maglev: [90, 1.5],
  funicular: [14, 1],
  'cable-car': [14, 1],
  bus: [26, 0.35],
  ferry: [25, 2],
};
const express = 37.5;
/** What a change costs in the order of the results, on top of the time it takes. */
const cost = { board: 5 * minute, through: minute, gates: 6 * minute, transfer: 3 * minute, infrastructure: 9 };

/** A list of calls that can be ridden in this order. */
interface Run {
  line: Line;
  pattern?: Pattern;
  calls: string[];
  /** Turns an index of this run into one of the pattern. */
  at: (index: number) => number;
  around: boolean;
  /** Estimated seconds from the first call. */
  clock: number[];
  distance: number[];
}
interface Label {
  before?: Label;
  leg?: Leg;
  time: number;
  walking: number;
  rides: number;
  extra: number;
}

function runOf(net: Net, line: Line, calls: string[], rest: Pick<Run, 'pattern' | 'at'>, estimate: boolean): Run {
  const { pattern } = rest;
  const around = estimate && calls.length > 3 && calls[0] === calls.at(-1);
  const all = around ? [...calls, ...calls.slice(1)] : calls;
  const [speed, call] = pace[line.mode];
  const pacing = line.mode === 'bus' && pattern?.kind === 'express' ? express : speed;
  const [clock, distance] = [[0], [0]];
  for (let i = 1; i < all.length; i++) {
    const [a, b] = [net.place(all[i - 1])?.position, net.place(all[i])?.position];
    const known =
      pattern?.distance && !around
        ? Math.abs(pattern.distance[rest.at(i)] - pattern.distance[rest.at(i - 1)])
        : undefined;
    const step = known ?? (a && b ? kilometers(a, b) : 1);
    distance.push(distance[i - 1] + step);
    clock.push(clock[i - 1] + ((step / pacing) * 60 + call) * minute);
  }
  return { line, ...rest, calls: all, around, clock, distance };
}

/** Every list that the network knows, and where no train is known the lines themselves. */
function runsOf(net: Net, estimate: boolean): Run[] {
  const runs = net.patterns.flatMap((pattern) => {
    const line = net.line(pattern.lines[0]);
    if (!line || line.suspended) return [];
    const last = pattern.calls.length - 1;
    const there = runOf(net, line, pattern.calls, { pattern, at: (i) => (i > last ? i - last : i) }, estimate);
    if (!pattern.both || !estimate) return [there];
    return [there, runOf(net, line, [...pattern.calls].reverse(), { pattern, at: (i) => last - i }, estimate)];
  });
  if (!estimate) return runs;
  for (const line of net.lines)
    if (line.role === 'infrastructure' && !line.suspended && (line.places?.length ?? 0) > 1)
      for (const calls of [line.places!, [...line.places!].reverse()])
        runs.push(runOf(net, line, calls, { at: (i) => i }, true));
  return runs;
}

const ready = new WeakMap<Net, { timed?: Run[]; estimated?: Run[] }>();
function prepared(net: Net, estimate: boolean) {
  const cached = ready.get(net) ?? {};
  ready.set(net, cached);
  return estimate ? (cached.estimated ??= runsOf(net, true)) : (cached.timed ??= runsOf(net, false));
}

type Vehicle = { board: number; arrive: (index: number) => number; basis: Ride['basis'] };
/** When the next vehicle leaves, from a trip where there is one and otherwise from the posted hours and intervals. */
function boarder(books: Book[], date: string) {
  const nights = Math.max(1, ...books.map((book) => book.nights));
  const days = offsetsFor(nights, 2 * daySeconds).map((offset) => ({
    day: serviceDay(date, offset),
    shift: offset * daySeconds,
  }));
  const sorted = new Map<string, { start: number; profile: number[] }[]>();
  const trips = (id: string) => {
    let list = sorted.get(id);
    if (!list) {
      list = books.flatMap((book) =>
        days.flatMap(({ day, shift }) =>
          inForce(book, day)
            ? book
                .tripsOf(id)
                .filter((trip) => book.active(day)[trip[2]])
                .map((trip) => ({ start: trip[4] + shift, profile: book.table.profiles[trip[3]] }))
            : [],
        ),
      );
      sorted.set(id, list);
    }
    return list;
  };
  /* Where no hours are posted, a line runs while its intervals last. */
  const hoursOf = (book: Book, id: string, index: number, day: string) => {
    const bands = book.table.windows?.[id] ? [] : intervalsOn(book, id, day);
    return bands.length
      ? { first: bands[0][1], last: Math.max(...bands.map(([, , end]) => end)) }
      : hoursAt(book, id, index, day);
  };
  return ({ pattern, clock }: Run, index: number, time: number): Vehicle | undefined => {
    const { id } = pattern!;
    const list = trips(id);
    let next: (typeof list)[number] | undefined;
    for (const trip of list) {
      const leaves = trip.start + trip.profile[2 * index + 1];
      if (leaves >= time && leaves <= time + horizon && (!next || leaves < next.start + next.profile[2 * index + 1]))
        next = trip;
    }
    if (next) {
      const { start, profile } = next;
      return { board: start + profile[2 * index + 1], arrive: (j) => start + profile[2 * j], basis: 'timetable' };
    }
    if (list.length) return;
    for (const book of books)
      for (const { day, shift } of days) {
        const hours = hoursOf(book, id, index, day);
        if (!hours || time > hours.last + shift || hours.first + shift > time + horizon) continue;
        const local = time - shift;
        const posted = intervalsOn(book, id, day).find(([, start, end]) => start <= local && local < end);
        const wait = posted ? (posted[3] + (posted[4] ?? posted[3])) / 4 : 8 * minute;
        const board = Math.max(hours.first + shift, Math.min(hours.last + shift, time + wait));
        /* The first vehicle of a day can begin in the middle, so the first departures of two calls are not a running time. */
        const arrive = (j: number) =>
          hoursOf(book, id, j, day)
            ? board + Math.max(minute, Math.ceil((clock[j] - clock[index]) / minute) * minute)
            : NaN;
        return { board, arrive, basis: 'interval' };
      }
  };
}

/**
 * The best ways between two places. With books every ride leaves after the one before it arrives. Without any, the
 * lengths are estimates from distance and mode, and no clock time is given.
 */
export function plan(
  net: Net,
  links: Link[],
  books: Book[],
  { from, to, date, time, sort = 'fast' }: Query,
): Journey[] {
  const [origin, target] = [net.place(from), net.place(to)];
  if (!origin || !target || origin.occasional || target.occasional) return [];
  const [starts, goals] = [new Set(net.members(origin.id)), new Set(net.members(target.id))];
  if ([...starts].some((id) => goals.has(id))) return [];
  const estimate = !books.length;
  const runs = prepared(net, estimate);
  const ways = waysFrom(links);
  const next = estimate ? undefined : boarder(books, date);
  const through = (a: string, b: string) =>
    net.over(a).find(({ role, over }) => role === 'corridor' && over!.includes(b))?.id;
  const rank = ({ time: end, extra, rides, walking }: Label) =>
    end + extra + (sort === 'changes' ? 300 * minute * rides : 0) + (sort === 'walk' ? 300 * minute * walking : 0);

  const first: Label = { time, walking: 0, rides: 0, extra: 0 };
  /* Nobody walks twice in a row, so the best label of a ride stays even where a walk is quicker. */
  const [bestRide, best] = [new Map<string, Label>(), new Map<string, Label>()];
  const results: Label[] = [];
  let bound = Infinity;
  const better = (at: string, value: number, known: Map<string, Label>) => {
    const label = known.get(at);
    return value <= bound && (!label || value < rank(label));
  };
  const finish = (label: Label) => {
    results.push(label);
    bound = Math.min(bound, rank(label));
  };
  const walk = (arrived: Map<string, Label>) => {
    const layer = new Map([...arrived].filter(([id, label]) => better(id, rank(label), best)));
    for (const [id, label] of layer) best.set(id, label);
    if (sort === 'direct') return layer;
    for (const [id, before] of arrived)
      for (const link of ways.get(id) ?? []) {
        const walking = before.walking + link.metres;
        if (link.kind === 'walk' && walking > mostWalking) continue;
        const seconds = link.seconds ?? Math.ceil(link.metres / walkingPace / minute) * minute;
        const gates = link.paid === undefined ? 0 : link.paid ? cost.transfer : cost.gates;
        const leg: Walk = { ...link, seconds };
        const label = {
          before,
          leg,
          time: before.time + seconds,
          walking,
          rides: before.rides,
          extra: before.extra + gates,
        };
        if (goals.has(link.to)) finish(label);
        else if (better(link.to, rank(label), best)) {
          best.set(link.to, label);
          layer.set(link.to, label);
        }
      }
    return layer;
  };
  const lastRide = (label: Label) => {
    for (let at: Label | undefined = label; at; at = at.before) if (at.leg && isRide(at.leg)) return at.leg;
  };

  let frontier = walk(new Map([...starts].map((id) => [id, first])));
  for (let round = 0; round < (sort === 'direct' ? 1 : estimate ? 12 : 4) && frontier.size; round++) {
    const reached = new Map<string, Label>();
    for (const run of runs) {
      const { line, pattern, calls, clock, distance, around } = run;
      const lap = around ? (calls.length - 1) / 2 : calls.length;
      for (let i = 0; i < Math.min(lap, calls.length - 1); i++) {
        const before = frontier.get(calls[i]);
        if (!before || before.time > time + horizon * (estimate ? 24 : 1)) continue;
        const ride = lastRide(before);
        if (ride && (pattern ? ride.pattern === pattern.id : ride.line === line.id)) continue;
        const vehicle = next?.(run, i, before.time + (ride ? changing : 0));
        if (next && !vehicle) continue;
        const corridor = ride && before.leg === ride ? through(ride.line, line.id) : undefined;
        const change = !estimate || !ride ? 0 : corridor ? cost.through : cost.board;
        for (let j = i + 1; j < Math.min(calls.length, i + lap); j++) {
          if (starts.has(calls[j]) || calls[j] === ride?.calls[0]) break;
          if (pattern?.closed?.some(([a, b]) => a === run.at(i) && b === run.at(j))) continue;
          const alight = vehicle ? vehicle.arrive(j) : before.time + clock[j] - clock[i];
          if (!(alight > (vehicle?.board ?? before.time)) || (vehicle && alight > time + horizon)) continue;
          const extra = before.extra + change + (pattern ? 0 : cost.infrastructure * (j - i));
          const label: Label = { before, time: alight, walking: before.walking, rides: before.rides + 1, extra };
          const goal = goals.has(calls[j]);
          if (!goal && !better(calls[j], rank(label), bestRide)) continue;
          label.leg = {
            line: line.id,
            ...(pattern ? { pattern: pattern.id } : {}),
            calls: calls.slice(i, j + 1),
            index: run.at(i),
            seconds: alight - (vehicle?.board ?? before.time),
            kilometers: distance[j] - distance[i],
            ...(vehicle ? { board: vehicle.board, alight } : {}),
            basis: vehicle?.basis ?? 'estimate',
            ...(corridor ? { through: corridor } : {}),
          };
          if (goal) finish(label);
          else {
            bestRide.set(calls[j], label);
            reached.set(calls[j], label);
          }
        }
      }
    }
    frontier = walk(reached);
  }

  const seen = new Set<string>();
  results.sort((a, b) => rank(a) - rank(b));
  const longest = results.length ? time + 2 * (results[0].time - time) + 10 * minute : 0;
  return results
    .filter((label) => label.time <= longest)
    .flatMap((label): Journey[] => {
      const legs: Leg[] = [];
      for (let at: Label | undefined = label; at; at = at.before) if (at.leg) legs.unshift(at.leg);
      const key = legs.map((leg) => (isRide(leg) ? leg.line : 'walk')).join('/');
      if (seen.has(key)) return [];
      seen.add(key);
      return [
        {
          legs,
          seconds: estimate ? legs.reduce((sum, leg) => sum + leg.seconds, 0) : label.time - time,
          ...(estimate ? {} : { start: time, end: label.time }),
          walking: label.walking,
          rides: label.rides,
        },
      ];
    })
    .filter((journey, _, all) => !all.some((other) => dominates(other, journey)))
    .slice(0, 4);
}
/** Another way with fewer changes that is neither longer nor more of a walk leaves no reason to take this one. */
const dominates = (a: Journey, b: Journey) => a.rides < b.rides && a.seconds <= b.seconds && a.walking <= b.walking;
