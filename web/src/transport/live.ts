import type { Line, LiveKind, Place } from 'atlas-pipeline/transport/model';
import type { LiveBoard, LiveCall, LiveNotice, LiveStatus, LiveTrain } from 'atlas-pipeline/transport/live';
import type { Net, Stop } from 'atlas-pipeline/transport/net';
import { type Drawing, collect } from './draw.ts';

const codeOf = (net: Net, kind: LiveKind) => net.entry.live[kind]?.scheme;

/** The keys that a feed knows some places by. */
export function boardKeys(net: Net, places: string[]): string[] {
  const scheme = codeOf(net, 'boards');
  const codes = places.flatMap((id) => net.place(id)?.codes ?? []);
  return [...new Set(codes.flatMap((code) => (code.scheme === scheme && !code.to ? [code.value] : [])))];
}
export const coded = (net: Net, kind: LiveKind, code: string | undefined): Place | undefined =>
  code === undefined
    ? undefined
    : net
        .withCode(code)
        .find(({ codes }) =>
          codes?.some(({ scheme, value, to }) => scheme === codeOf(net, kind) && value === code && !to),
        );
/** A line by the code of a feed, or by what its signs show. */
export function lineCoded(net: Net, kind: LiveKind, code: string): Line | undefined {
  const services = net.lines.filter(({ role }) => role === 'service');
  return (
    services.find((line) => net.code(line, codeOf(net, kind) ?? '') === code) ??
    services.find(({ sign }) => sign?.toLowerCase() === code.toLowerCase())
  );
}

/** A call with the key of the board that it was on. */
export type Announced = LiveCall & { key: string };
/** The boards of one place as a single one. It is as old as the oldest of them, and without any of them there is none. */
export function boardOf(keys: string[], boards: (LiveBoard | undefined)[]) {
  const known = boards.flatMap((board, i) => (board ? [{ board, key: keys[i] }] : []));
  if (!known.length) return;
  return {
    updated: Math.min(...known.map(({ board }) => board.updated)),
    rows: known.flatMap(({ board, key }) => board.rows.map((row): Announced => ({ ...row, key }))),
    messages: [...new Set(known.flatMap(({ board }) => board.message ?? []))],
    delayed: known.some(({ board }) => board.delayed),
    unknown: known.every(({ board }) => board.unknown),
    /** Some of the boards did not answer. */
    partial: known.length < keys.length,
  };
}

/** The call of a pattern that a live arrival is about, when only one fits. */
export function callOf(net: Net, places: string[], row: LiveCall): Stop | undefined {
  const line = lineCoded(net, 'boards', row.line);
  const goal = coded(net, 'boards', row.to)?.id;
  const calls = net
    .callsAt(places)
    .filter(({ pattern, index }) => line && pattern.lines.includes(line.id) && index < pattern.calls.length - 1);
  const exact = calls.filter(({ pattern }) => pattern.calls.at(-1) === goal);
  const fitting = exact.length ? exact : calls;
  if (new Set(fitting.map(({ pattern }) => pattern)).size !== 1) return;
  return fitting.toSorted((a, b) => a.index - b.index)[(row.visit ?? 1) - 1];
}

const marker = (coordinates: [number, number], properties: GeoJSON.GeoJsonProperties): GeoJSON.Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates },
  properties,
});
/** Vehicles on their way to the open place, each with what its label says. */
export const drawArrivals = (net: Net, places: string[], rows: LiveCall[], label: (row: LiveCall) => string): Drawing =>
  collect(
    rows.flatMap((row) => {
      if (!row.position) return [];
      const line = lineCoded(net, 'boards', row.line)?.id;
      const pattern = callOf(net, places, row)?.pattern;
      const open = pattern && JSON.stringify({ line: pattern.lines[0], pattern: pattern.id });
      return [
        marker(row.position, {
          number: label(row),
          solo: true,
          stopped: true,
          bearing: 0,
          ...(line ? { line } : {}),
          ...(pattern ? { pattern: pattern.id } : {}),
          ...(open ? { open } : {}),
        }),
      ];
    }),
  );

/** Trains stand at the station they were last seen at, or half the way to the next one. */
export const drawTrains = (net: Net, trains: LiveTrain[]): Drawing =>
  collect(
    trains.flatMap(({ number, from, to }) => {
      const [start, next] = [from, to].map((code) => coded(net, 'trains', code)?.position);
      if (!start) return [];
      const [x, y] = start;
      const [u, v] = next ?? start;
      const bearing = (Math.atan2((u - x) * Math.cos((y * Math.PI) / 180), v - y) * 180) / Math.PI;
      return [marker([(x + u) / 2, (y + v) / 2], { number, solo: true, stopped: !next, bearing: next ? bearing : 0 })];
    }),
  );

export const linesOf = (net: Net, { lines = [] }: LiveNotice) =>
  lines.flatMap((code) => lineCoded(net, 'status', code) ?? []);
/** What the operators say about some lines and the open places, or about the whole network. */
export function noticesOf(net: Net, places: string[], { notices }: LiveStatus, lines?: Line[]) {
  const ids = lines && new Set(lines.map(({ id }) => id));
  const here = notices.filter((notice) => {
    if (notice.place) return places.length ? places.includes(notice.place) : notice.kind === 'lift' && !lines;
    return !ids || !notice.lines?.length || linesOf(net, notice).some(({ id }) => ids.has(id));
  });
  return {
    normal: here.filter((notice) => notice.normal),
    wrong: here.filter((notice) => notice.kind === 'service' && !notice.normal),
    lifts: here.filter(({ kind }) => kind === 'lift'),
    crowd: here.find(({ kind }) => kind === 'crowd'),
  };
}
