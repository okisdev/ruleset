import { isDate, isList, isText, isTimezone, isTravelUrl, nameError, pairError } from '../directory/validation.ts';
import type { Named, Names } from '../formats.ts';
import { detour, inside } from './geometry.ts';
import {
  type Layer,
  type ListedTrains,
  layerNames,
  modes,
  placeKinds,
  roles,
  statuses,
  type Calendar,
  type Code,
  type Network,
  type Place,
  type Timetable,
} from './model.ts';
import type { Stored } from './store.ts';

export interface Known {
  /** What the registry of the network holds. */
  identities: { has: (id: string) => boolean };
  brands: { has: (id: string) => boolean };
  /** Places that another network or the directory of stations defines. */
  places: { has: (id: string) => boolean };
  cities: { has: (id: string) => boolean };
  subdivisions: { has: (id: string) => boolean };
}

const foreign = /(?!\p{Script=Latin})\p{L}/u;
const unreadable = /(?![\p{Script=Latin}\p{Script=Han}])\p{L}/u;
/** A place or a line has an English name, and no name is in the letters of another language. */
export const titlesError = ({ names }: Partial<Named>) => nameError({ names }) ?? scriptError(names!);
function scriptError(names: Names) {
  const { en = '', 'zh-Hans': simplified = '', 'zh-Hant': traditional = '' } = names;
  if (foreign.test(en)) return `the English name is in another script: ${en}`;
  if (unreadable.test(simplified) || unreadable.test(traditional))
    return `the Chinese name is in another script: ${simplified}`;
}
const isColor = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const isCode = ({ scheme, value, from, to }: Code) =>
  /^[a-z][a-z0-9-]*$/.test(scheme) &&
  isText(value) &&
  (from === undefined || isDate(from)) &&
  (to === undefined || isDate(to)) &&
  !(from && to && from > to);
const isCalendar = ({ days, from, to, added = [], removed = [] }: Calendar) =>
  days.length === 7 &&
  days.every((day) => typeof day === 'boolean') &&
  isDate(from) &&
  isDate(to) &&
  from <= to &&
  [...added, ...removed].every(isDate) &&
  (days.some(Boolean) || added.length > 0);

const isDay = (value: unknown) => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 7;
/** A number stands for one train, so it has one direction. */
function areTrains({ forward, back, from }: ListedTrains) {
  const all = [forward, back].flatMap((list) => list ?? []);
  return (
    isDate(from) &&
    all.length > 0 &&
    [forward, back].every((list) => !list || list.length > 0) &&
    new Set(all.map(({ number }) => number)).size === all.length &&
    all.every(({ number, days }) => /^[A-Z]{0,2}\d{1,5}$/.test(number) && (days === undefined || isList(days, isDay)))
  );
}

/** Matches the whole text or nothing. */
function isWhole(pattern: string) {
  try {
    return /^\^.+\$$/.test(pattern) && !!new RegExp(pattern);
  } catch {
    return false;
  }
}

const wrongOrder = 1.25;

/** The most stations in a row that a service shares with a line. */
export function shared(calls: string[], places: string[]) {
  const at = new Map(places.map((id, i) => [id, i]));
  let best = 0;
  let run = 0;
  let last: number | undefined;
  for (const call of calls) {
    const now = at.get(call);
    run = now === undefined ? 0 : last === undefined || run === 0 ? 1 : run + 1;
    last = now;
    best = Math.max(best, run);
  }
  return best;
}

export function countsOf(network: Stored): Record<string, number> {
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const entries: [string, number][] = [
    ['places', network.places.length],
    ['operators', network.operators.length],
    ['infrastructure', network.lines.filter(({ role }) => role === 'infrastructure').length],
    ['services', network.lines.filter(({ role }) => role === 'service').length],
    ['patterns', network.patterns.length],
    ['trips', sum(network.timetables.map(({ trips }) => trips.length))],
    ['sections', network.paths?.sections.length ?? 0],
    ['tracks', sum(network.tracks?.cells.map(({ total }) => total) ?? [])],
    ['links', network.links.length],
    ['exits', network.exits.length],
    ['fares', sum(network.fares.map(({ pairs, boarding }) => Object.keys(pairs ?? boarding ?? { one: 0 }).length))],
    ['plans', Object.keys(network.plans ?? {}).length],
    ['riders', network.places.filter(({ riders }) => riders).length],
    ['demand', Object.keys(network.demand?.places ?? {}).length],
    ['graphs', Object.keys(network.graphs ?? {}).length],
    ['facilities', Object.keys(network.facilities?.places ?? {}).length],
    ['spots', network.spots?.length ?? 0],
    ['labels', Object.keys(network.labels ?? {}).length],
  ];
  return Object.fromEntries(entries.filter(([, value]) => value));
}
/** What a refresh may lose without a person looking at it. */
export function losses(before: Record<string, number>, after: Record<string, number>, share = 0.03) {
  return Object.entries(before).flatMap(([name, was]) => {
    const now = after[name] ?? 0;
    return !now || was - now > Math.max(1, was * share) ? [`${name} fell from ${was} to ${now}`] : [];
  });
}

export function validate(network: Stored, known: Known): string[] {
  const errors: string[] = [];
  const { manifest } = network;
  const fail = (what: string) => errors.push(`${manifest.id}: ${what}`);
  manifestErrors(network, fail);

  const places = new Map<string, Place>();
  const owner = new Map<string, string>();
  const unique = new Set([...manifest.identifiedBy, ...Object.values(manifest.live ?? {}).map(({ scheme }) => scheme)]);
  for (const place of network.places) {
    const { id } = place;
    if (places.has(id)) fail(`${id} is listed twice`);
    places.set(id, place);
    if (!known.identities.has(id) && !known.places.has(id)) fail(`${id} is not in the identity table`);
    const error = titlesError(place);
    if (error) fail(`${id}: ${error}`);
    if (!placeKinds.includes(place.kind)) fail(`${id} has no kind`);
    if (place.status && !statuses.includes(place.status)) fail(`${id} has an unknown status`);
    if (place.position && !inside(manifest.frame, place.position)) fail(`${id} is outside the network`);
    if (place.city && !known.cities.has(place.city)) fail(`${id} is in no city called ${place.city}`);
    if (place.subdivision && !known.subdivisions.has(place.subdivision))
      fail(`${id} is in no subdivision called ${place.subdivision}`);
    if (place.riders && !(place.riders.daily > 0 && place.riders.year > 1900)) fail(`${id} has no valid ridership`);
    for (const code of place.codes ?? []) {
      if (!isCode(code)) fail(`${id} has a code that is not valid`);
      if (code.to || !unique.has(code.scheme)) continue;
      const key = `${code.scheme}:${code.value}`;
      if (owner.has(key)) fail(`${key} names ${owner.get(key)} and ${id}`);
      owner.set(key, id);
    }
  }
  for (const { id, parent } of network.places) {
    if (!parent) continue;
    if (!places.has(parent) && !known.places.has(parent)) fail(`${id} is part of ${parent}, which does not exist`);
    const above = new Set([id]);
    for (let at: string | undefined = parent; at; at = places.get(at)?.parent) {
      if (above.has(at)) {
        fail(`${id} is part of itself`);
        break;
      }
      above.add(at);
    }
  }
  for (const [id, { codes = [] }] of Object.entries(network.labels ?? {}))
    if (!places.has(id) || !codes.every(isCode)) fail(`the labels of ${id} are not valid`);

  for (const spot of network.spots ?? []) {
    const error = titlesError(spot);
    if (error) fail(`${spot.id}: ${error}`);
  }

  const operators = new Set(network.operators.map(({ id }) => id));
  for (const { id, color, status, url } of network.operators) {
    if (!known.brands.has(id)) fail(`the operator ${id} is not a brand`);
    if (color && !isColor(color)) fail(`the operator ${id} has no valid color`);
    for (const link of [status, url]) if (link && !isTravelUrl(link)) fail(`the operator ${id} has an unsafe link`);
  }
  const runs = (id: string, list: string[] = []) => {
    for (const operator of list) if (!operators.has(operator)) fail(`${id} has an unknown operator ${operator}`);
  };
  for (const place of network.places) runs(place.id, place.operators);

  const exists = (id: string) => places.has(id);
  const lines = new Map(network.lines.map((line) => [line.id, line]));
  if (lines.size !== network.lines.length) fail('a line is listed twice');
  const callsOf = Map.groupBy(
    network.patterns.flatMap((pattern) => pattern.lines.map((line) => ({ line, calls: pattern.calls }))),
    ({ line }) => line,
  );
  /* A vehicle that ran a list proves its order. A list without one is only as good as the map it came from. */
  const proven = new Set(
    network.timetables.flatMap(({ trips, headways = {}, windows = {}, patterns = [] }) => {
      const ran = new Set([...trips.map(([, pattern]) => pattern), ...Object.keys(headways), ...Object.keys(windows)]);
      return [...network.patterns, ...patterns].flatMap(({ id, calls }) => (ran.has(id) ? [calls.join()] : []));
    }),
  );
  const ordered = (id: string, calls: string[]) => {
    const points = calls.map((call) => places.get(call)?.position).filter((point) => point !== undefined);
    const longer = points.length > 3 ? detour(points) : 1;
    if (longer > wrongOrder) fail(`${id} calls out of order, ${longer.toFixed(2)} times the shortest way`);
  };
  for (const line of network.lines) {
    const { id } = line;
    if (!known.identities.has(id)) fail(`${id} is not in the identity table`);
    const error = titlesError(line);
    if (error) fail(`${id}: ${error}`);
    if (!modes.includes(line.mode)) fail(`${id} has no mode`);
    if (!roles.includes(line.role)) fail(`${id} has no role`);
    if (line.color && !isColor(line.color)) fail(`${id} has no valid color`);
    if (!(line.codes ?? []).every(isCode)) fail(`${id} has a code that is not valid`);
    if (line.sources && !isList(line.sources, isTravelUrl)) fail(`${id} has a source that is not valid`);
    if (line.checked !== undefined && !isDate(line.checked)) fail(`${id} was checked on no valid date`);
    runs(id, line.operators);
    for (const place of line.places ?? []) if (!exists(place)) fail(`${id} has an unknown station ${place}`);
    if (line.places) ordered(id, line.places);
    for (const base of line.over ?? []) {
      const under = lines.get(base);
      if (line.role === 'corridor') {
        if (under?.role !== 'service') fail(`${id} joins ${base}, which is no service`);
      } else if (under?.role !== 'infrastructure') fail(`${id} runs over ${base}, which is not infrastructure`);
      else if (!(callsOf.get(id) ?? []).some(({ calls }) => shared(calls, under.places ?? []) > 1))
        fail(`${id} runs over ${base} without two stations of it in a row`);
    }
  }

  const sections = network.paths?.sections ?? [];
  for (const { from, to, lines: on, path } of sections) {
    if (!exists(from) || !exists(to) || on.some((id) => !lines.has(id)) || path.length < 2)
      fail(`the track from ${from} to ${to} is not valid`);
    else if (!path.every((point) => inside(manifest.frame, point))) fail(`the track from ${from} leaves the network`);
  }
  const patterns = (list: Network['patterns'], where: string) => {
    const seen = new Set<string>();
    for (const pattern of list) {
      const id = where + pattern.id;
      if (seen.has(pattern.id)) fail(`${id} is listed twice`);
      seen.add(pattern.id);
      if (pattern.lines.some((line) => lines.get(line)?.role !== 'service')) fail(`${id} is no service`);
      const error = pattern.names && (pairError(pattern.names) ?? scriptError(pattern.names));
      if (error) fail(`${id}: ${error}`);
      if (pattern.trains && !areTrains(pattern.trains)) fail(`${id} has trains that are not valid`);
      if (pattern.calls.length < 2) fail(`${id} has fewer than two calls`);
      for (const [i, call] of pattern.calls.entries()) {
        if (!exists(call)) fail(`${id} calls at ${call}, which does not exist`);
        if (call === pattern.calls[i - 1]) fail(`${id} calls at ${call} twice in a row`);
      }
      if (pattern.bound && !exists(pattern.bound)) fail(`${id} goes to ${pattern.bound}, which does not exist`);
      const { distance } = pattern;
      if (
        distance &&
        (distance.length !== pattern.calls.length || distance.some((value, i) => !(value >= (distance[i - 1] ?? 0))))
      )
        fail(`${id} has distances that go back`);
      if (!proven.has(pattern.calls.join())) ordered(id, pattern.calls);
      const path = network.paths?.patterns[pattern.id];
      if (path) {
        if (path.length !== pattern.calls.length - 1) fail(`${id} has track for other calls`);
        for (const [i, at] of path.entries()) {
          if (at === null) continue;
          const section = sections[at];
          if (section?.from !== pattern.calls[i] || section.to !== pattern.calls[i + 1])
            fail(`${id} has the track of another service at ${pattern.calls[i]}`);
        }
      }
    }
    return seen;
  };
  const common = patterns(network.patterns, '');
  for (const timetable of network.timetables) timetableErrors(timetable, common, patterns, fail, network);

  const ways = new Set<string>();
  for (const { from, to, kind, metres, seconds, oneWay } of network.links) {
    if (!exists(from) || !exists(to) || from === to || !(metres >= 0 && metres <= 3000) || (seconds ?? 1) <= 0)
      fail(`the link from ${from} to ${to} is not valid`);
    for (const way of oneWay ? [`${from} ${to} ${kind}`] : [`${from} ${to} ${kind}`, `${to} ${from} ${kind}`]) {
      if (ways.has(way)) fail(`the link from ${from} to ${to} is listed twice`);
      ways.add(way);
    }
  }
  for (const { place, ref, position } of network.exits)
    if (!exists(place) || (ref !== undefined && !isText(ref)) || !inside(manifest.frame, position))
      fail(`an exit of ${place} is not valid`);
  for (const fare of network.fares) fareErrors(fare, exists, lines, operators, manifest, fail);
  for (const id of Object.keys(network.plans ?? {}))
    if (!exists(id) || !network.plans![id].floors.length) fail(`the floor plan of ${id} is not valid`);
  for (const [id, graph] of Object.entries(network.graphs ?? {})) {
    const node = (at: number) => Number.isInteger(at) && at >= 0 && at < graph.nodes.length;
    if (
      !network.plans?.[id] ||
      !graph.links.every(([a, b, length]) => node(a) && node(b) && length > 0) ||
      !graph.gates.every(node) ||
      !Object.values(graph.anchors).every(node)
    )
      fail(`the indoor paths of ${id} are not valid`);
  }
  for (const [id, list] of Object.entries(network.facilities?.places ?? {}))
    if (!exists(id) || list.some(([kind]) => !network.facilities!.kinds[kind]))
      fail(`the facilities of ${id} are not valid`);
  for (const [id, hours] of Object.entries(network.demand?.places ?? {}))
    if (!exists(id) || hours.length !== 48 || hours.some((value) => !Number.isSafeInteger(value) || value < 0))
      fail(`the passengers of ${id} are not valid`);
  return errors;
}

function manifestErrors(network: Stored, fail: (what: string) => void) {
  const { manifest, versions, lines } = network;
  const error = titlesError(manifest);
  if (error) fail(error);
  if (manifest.timezone !== 'UTC' && !isTimezone(manifest.timezone)) fail('has no valid timezone');
  if (!manifest.regions.length) fail('is in no territory');
  const sources = new Set<string>();
  for (const { id, name, url, license } of manifest.sources) {
    if (sources.has(id)) fail(`has two sources called ${id}`);
    sources.add(id);
    if (!isText(name) || !isText(license) || !isTravelUrl(url)) fail(`has no valid source ${id}`);
  }
  for (const [id, { version, digest }] of Object.entries(versions)) {
    if (!sources.has(id)) fail(`has a version of ${id}, which is no source`);
    if (!isText(version) || (digest !== undefined && !/^[a-f0-9]{64}$/.test(digest)))
      fail(`has no valid version of ${id}`);
  }
  const filled: Record<Layer, unknown> = {
    ...network,
    infrastructure: lines.filter(({ role }) => role === 'infrastructure'),
    services: lines.filter(({ role }) => role !== 'infrastructure'),
  } as unknown as Record<Layer, unknown>;
  for (const layer of layerNames) {
    const value = filled[layer];
    const source = manifest.layers[layer];
    if (source ? !sources.has(source) : value && Object.keys(value).length) fail(`has no terms for its ${layer}`);
  }
  if (manifest.numbers !== undefined && !isWhole(manifest.numbers)) fail('has no valid pattern for numbers');
  for (const mode of manifest.supplement ?? [])
    if (!modes.includes(mode)) fail(`has a ticket for ${mode}, which is no mode`);
  const schemes = new Set(network.places.flatMap(({ codes = [] }) => codes.map(({ scheme }) => scheme)));
  for (const { address, schemes: asked, ...names } of manifest.guides ?? []) {
    const wrong = titlesError(names);
    if (wrong) fail(`has a guide without valid names: ${wrong}`);
    if (!asked.length || !asked.every((scheme) => schemes.has(scheme)))
      fail(`has a guide for codes that no place has: ${asked.join(', ')}`);
    for (const url of Object.values(address))
      if (!url || !isTravelUrl(url.replace('{code}', '1'))) fail(`has no valid guide ${url}`);
  }
  for (const [kind, feed] of Object.entries(manifest.live ?? {}))
    if (!sources.has(feed.source)) fail(`has live ${kind} from ${feed.source}, which is no source`);
}

function timetableErrors(
  timetable: Timetable,
  common: Set<string>,
  check: (list: Network['patterns'], where: string) => Set<string>,
  fail: (what: string) => void,
  { manifest, patterns }: Stored,
) {
  const { id, calendars, profiles, trips } = timetable;
  const own = check(timetable.patterns ?? [], `${id}/`);
  for (const pattern of own) if (common.has(pattern)) fail(`${id} repeats the pattern ${pattern}`);
  const size = new Map([...patterns, ...(timetable.patterns ?? [])].map(({ id: key, calls }) => [key, calls.length]));
  if (!manifest.sources.some((source) => source.id === timetable.source)) fail(`${id} has no source`);
  if (!isDate(timetable.from) || !isDate(timetable.to) || timetable.from > timetable.to)
    fail(`${id} has no valid dates`);
  for (const [i, calendar] of calendars.entries()) {
    if (!isCalendar(calendar)) fail(`${id} has no valid calendar ${i}`);
    const error = calendar.names && titlesError(calendar);
    if (error) fail(`the calendar ${i} of ${id}: ${error}`);
  }
  for (const kind of new Set(trips.flatMap(([, , , , , , kind]) => (kind ? [kind] : [])))) {
    const error = timetable.kinds ? titlesError({ names: timetable.kinds[kind] }) : undefined;
    if (error) fail(`the kind ${kind} of ${id}: ${error}`);
  }
  for (const [i, profile] of profiles.entries())
    if (profile.length % 2 || profile.some((time, at) => !Number.isFinite(time) || (at > 0 && time < profile[at - 1])))
      fail(`${id} has times that go back in profile ${i}`);
  const names = new Set<string>();
  for (const [trip, pattern, calendar, profile, start] of trips) {
    if (trip && names.has(trip)) fail(`${id} has two trips called ${trip}`);
    names.add(trip);
    if (
      profiles[profile]?.length !== 2 * (size.get(pattern) ?? NaN) ||
      !calendars[calendar] ||
      !(start >= 0 && start <= 172_800)
    )
      fail(`${id} has no valid trip ${trip || pattern}`);
  }
  for (const [pattern, rows] of Object.entries(timetable.headways ?? {}))
    if (
      !size.has(pattern) ||
      rows.some(
        ([calendar, start, end, least, most = least]) =>
          !calendars[calendar] || start < 0 || end <= start || least <= 0 || most < least,
      )
    )
      fail(`${id} has no valid interval for ${pattern}`);
  for (const [pattern, rows] of Object.entries(timetable.windows ?? {}))
    for (const [calendar, first, last] of rows)
      if (
        !calendars[calendar] ||
        first.length !== size.get(pattern) ||
        last.length !== first.length ||
        first.some((time, i) =>
          time === null ? last[i] !== null : !(last[i] !== null && last[i] >= time && time >= 0),
        )
      )
        fail(`${id} has no valid hours for ${pattern}`);
}

function fareErrors(
  fare: Network['fares'][number],
  exists: (id: string) => boolean,
  lines: Map<string, unknown>,
  operators: Set<string>,
  { sources, currency }: Stored['manifest'],
  fail: (what: string) => void,
) {
  const { id, products, rates = [], pairs = {}, zones = {}, flat, boarding = {} } = fare;
  const isRate = (rate: unknown) =>
    Array.isArray(rate) &&
    rate.length === products.length &&
    rate.every((value) => value === null || (Number.isSafeInteger(value) && value > 0));
  const named = new Set(Object.values(zones));
  if (!sources.some((source) => source.id === fare.source)) fail(`the fares ${id} have no source`);
  if (fare.currency !== currency) fail(`the fares ${id} are in another currency`);
  if (fare.from && !isDate(fare.from)) fail(`the fares ${id} have no valid date`);
  if (![...rates, ...Object.values(boarding), ...(flat ? [flat] : [])].every(isRate))
    fail(`the fares ${id} have a rate that is not valid`);
  if (Object.values(pairs).some((at) => !rates[at])) fail(`the fares ${id} have a pair without a rate`);
  if (!Object.keys(zones).every(exists)) fail(`the fares ${id} have a zone for an unknown place`);
  if (Object.keys(pairs).some((pair) => pair.split(':').length !== 2))
    fail(`the fares ${id} have a pair that is not valid`);
  if (
    Object.keys(pairs).length &&
    ![...named].some((zone) => Object.keys(pairs).some((pair) => pair.startsWith(`${zone}:`)))
  )
    fail(`the fares ${id} have no zone with a price`);
  if ([...(fare.lines ?? []), ...Object.keys(boarding)].some((line) => !lines.has(line)))
    fail(`the fares ${id} have an unknown line`);
  if ((fare.operators ?? []).some((operator) => !operators.has(operator)))
    fail(`the fares ${id} have an unknown operator`);
}
