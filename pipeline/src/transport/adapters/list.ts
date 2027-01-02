import { join } from 'node:path';
import { kilometers } from '../../distance.ts';
import type { Named } from '../../formats.ts';
import { localTo } from '../../spelling.ts';
import type { Line, Link, ListedTrains, Mode, Pattern, Place, PlaceKind, Point } from '../model.ts';
import { readJson, readManifest, readOperators } from '../store.ts';
import { type AdapterContext, codesOf } from './common.ts';
import type { Draft } from '../import.ts';

interface ListedLine extends Named {
  id: string;
  mode: Mode;
  operator: string;
  color?: string;
  calls: string[];
  partial?: true;
  transitOnly?: true;
  suspended?: true;
  trains?: ListedTrains;
  sources: string[];
  checked: string;
}
type ListedPlace = Named & { kind: PlaceKind; position?: Point };

/** A network that people keep by hand in `lines.json`, with the places the directory has no station for. */
export function list(id: string, folder: string, { stations, kept }: AdapterContext): Draft {
  const manifest = readManifest(id, kept);
  const read = <T>(name: string) => readJson<T>(join(folder, `${name}.json`));
  const rows = read<ListedLine[]>('lines');
  const others = read<Record<string, ListedPlace>>('places');
  const known = new Map(stations.map((station) => [station.id, station]));
  const proposals = new Map<string, string>();
  const registered = (key: string) => {
    proposals.set(key, `=${key}`);
    return { id: key, codes: codesOf('atlas', [key]) };
  };
  const places = [...new Set(rows.flatMap(({ calls }) => calls))].map((key): Place => {
    const station = known.get(key);
    const place = station ? { ...station, kind: 'station' as const } : others[key];
    if (!place) throw new Error(`${id}: no place is called ${key}`);
    const { kind, names, position } = place;
    return {
      ...registered(key),
      kind,
      names,
      ...localTo(key.slice(0, 2)),
      ...(position ? { position } : {}),
      ...(station?.city ? { city: station.city } : {}),
    };
  });
  const lines = rows.map(
    ({ id: key, mode, names, operator, color, transitOnly, suspended, sources, checked }): Line => ({
      ...registered(key),
      role: 'service',
      mode,
      names,
      ...localTo(key.slice(0, 2)),
      operators: [operator],
      ...(color ? { color } : {}),
      ...(transitOnly ? { transitOnly } : {}),
      ...(suspended ? { suspended } : {}),
      sources,
      checked,
    }),
  );
  const patterns = rows.map(({ id: key, calls, partial, trains }): Pattern => ({
    id: `${key}.1`,
    lines: [key],
    calls,
    both: true,
    ...(partial ? { partial } : {}),
    ...(trains ? { trains } : {}),
  }));
  const at = new Map(places.map((place) => [place.id, place.position]));
  const links = read<[string, string][]>('links').flatMap(([from, to]): Link[] => {
    const [a, b] = [at.get(from), at.get(to)];
    if (!a || !b) throw new Error(`${id}: the change from ${from} to ${to} needs two positions`);
    return [
      {
        from,
        to,
        kind: 'transfer',
        metres: Math.max(1, Math.round(1000 * kilometers(a, b))),
        paid: false,
        estimated: true,
      },
    ];
  });
  const version = rows
    .map(({ checked }) => checked)
    .sort()
    .at(-1)!;
  return {
    manifest,
    versions: Object.fromEntries(manifest.sources.map((source) => [source.id, { version }])),
    places,
    operators: readOperators(id, kept),
    lines,
    patterns,
    links,
    exits: [],
    timetables: [],
    fares: [],
    proposals,
  };
}
