import type { Line } from 'atlas-pipeline/transport/model';
import { noticesOf } from '../../transport/live.ts';
import type { View } from '../panel.tsx';
import { within } from '../route.ts';
import { type MaybeView, viewed } from '../views.ts';
import type { Words } from '../words/en.ts';
import type { Props } from './parts.tsx';
import type { OpenView } from './view.ts';

/** Fewer operators than this are named in the heading of each line anyway. */
const fewOperators = 8;

function status({ net, places, status: { value } }: OpenView, words: Words, lines?: Line[]): MaybeView {
  if (!net.has('status') || !value) return;
  const wrong = noticesOf(net, places, value, lines).wrong.length;
  return { key: 'status', label: words.transport.status, count: wrong || undefined, dot: wrong > 0 };
}

/** What a stop or a station has to tell. */
function placeViews(view: OpenView, words: Words): MaybeView[] {
  const { transport: l } = words;
  const { net, stop, places, live } = view;
  const at = (ids?: string[]) => !ids || places.some((place) => ids.includes(place));
  const lines = net.linesAt(places);
  const tracks = net.linesAt(places, 'infrastructure').length;
  const parts = net.parts(stop!.id).filter(({ kind }) => kind !== 'platform' && kind !== 'entrance').length;
  const timed = net.entry.timetables.some(({ trips, only }) => trips && at(only));
  return [
    live ? { key: 'board', label: l.liveBoard } : timed && { key: 'board', label: l.departures },
    parts > 0 && { key: 'parts', label: l.members, count: parts },
    lines.length > 0 && { key: 'lines', label: l.lines, count: lines.length },
    !!stop!.position && { key: 'around', label: l.around },
    (!!net.entry.indoor?.some((id) => places.includes(id)) || net.has('facilities')) && {
      key: 'inside',
      label: l.indoor,
    },
    net.has('demand') && { key: 'demand', label: l.demand },
    tracks > 0 && { key: 'tracks', label: l.infrastructure, count: tracks },
    status(view, words, lines),
  ];
}

function lineViews(view: OpenView, words: Words): MaybeView[] {
  const { transport: l } = words;
  const { net, line, trains } = view;
  const { id, role, over = [], places } = line!;
  const patterns = net.patternsOf(id);
  const related = over.length + (role === 'corridor' ? 0 : net.over(id).length);
  const numbered = patterns.some((pattern) => pattern.trains);
  const posted = net.entry.timetables.some(
    ({ frequency, trips, only }) =>
      (frequency || !trips) && patterns.some(({ calls }) => !only || only.includes(calls[0])),
  );
  return [
    (patterns.length > 0 || !!places?.length) && { key: 'stops', label: l.stations },
    role === 'corridor' && { key: 'services', label: l.lines, count: over.length },
    !!trains.value && { key: 'trains', label: l.trainsNow, count: trains.value.trains.length },
    (posted || numbered) && { key: 'hours', label: l.frequency },
    role !== 'corridor' && related > 0 && { key: 'related', label: l.related, count: related },
    status(view, words, [line!]),
  ];
}

function operatorViews(view: OpenView, words: Words): MaybeView[] {
  const { transport: l } = words;
  const { net, operator } = view;
  const own = net.lines.filter(({ operators }) => operators.includes(operator!.id));
  const services = own.filter(({ role }) => role === 'service').length;
  const tracks = own.filter(({ role }) => role === 'infrastructure').length;
  const stations = net.places.filter(
    ({ operators, kind }) => kind !== 'platform' && operators?.includes(operator!.id),
  ).length;
  return [
    services > 0 && { key: 'lines', label: l.lines, count: services },
    tracks > 0 && { key: 'tracks', label: l.infrastructure, count: tracks },
    stations > 0 && { key: 'stations', label: l.stations, count: stations },
    status(view, words, own),
  ];
}

function tripViews({ trips, found, sections }: OpenView, { transport: l }: Words): MaybeView[] {
  if (!found) return [];
  const others = trips.value!.filter((other) => other !== found && other.runs === found.runs).length;
  const lines = new Set([
    ...found.pattern.lines,
    ...[...(sections?.values() ?? [])].flatMap((section) => section.lines),
  ]);
  return [
    { key: 'calls', label: l.stations, count: found.pattern.calls.length },
    others > 0 && { key: 'others', label: l.otherTimes, count: others },
    lines.size > 0 && { key: 'lines', label: l.usedLines, count: lines.size },
  ];
}

function homeViews(view: OpenView, words: Words): MaybeView[] {
  const { transport: l } = words;
  const { net } = view;
  const { modes } = net.entry;
  return [
    { key: 'all', label: l.all },
    ...(modes.length > 1 ? modes.map((mode) => ({ key: mode, label: l.modes[mode] })) : []),
    net.operators.size > fewOperators && { key: 'operators', label: l.operators },
    net.places.some(({ kind, parent }) => kind === 'complex' && !parent) && { key: 'hubs', label: l.hubs },
    net.lines.some(({ role }) => role === 'corridor') && { key: 'corridors', label: l.corridors },
    net.has('demand') && { key: 'demand', label: l.demand },
    net.has('riders') && { key: 'riders', label: l.riders },
    status(view, words),
  ];
}

/** The views of what is open in a network. Each is there only when the data has something for it. */
export function viewsOf({ view, route }: Pick<Props, 'view' | 'route'>, words: Words): View[] {
  const { net, stop, to, line, operator, home } = view;
  if (route.trip) return viewed(route, tripViews(view, words));
  if (stop && to) return [];
  if (stop) return viewed(within(route, { stop: stop.id, exit: route.exit }), placeViews(view, words));
  if (line) return viewed(within(route, { line: line.id, pattern: route.pattern }), lineViews(view, words));
  if (operator) return viewed(within(route, { operator: operator.id }), operatorViews(view, words));
  return home && net ? viewed(within(route, { lines: route.lines }), homeViews(view, words)) : [];
}
