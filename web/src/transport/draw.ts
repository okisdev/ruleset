import type { Viewport } from 'atlas-pipeline/formats';
import { titleOf } from 'atlas-pipeline/languages';
import type {
  Demand,
  Frame,
  Line,
  Link,
  Mode,
  Overview,
  Pattern,
  Place,
  Point,
  Section,
  Track,
} from 'atlas-pipeline/transport/model';
import type { Net } from 'atlas-pipeline/transport/net';
import { isRide, type Journey } from 'atlas-pipeline/transport/plan';

type Feature = GeoJSON.Feature;
/** The language that the names on the map are in. */
type Reader = string;
export type Drawing = GeoJSON.FeatureCollection;
/** What the map shows of a network: the sections of track that it needs are asked for by number. */
export type Sections = ReadonlyMap<number, Section>;

const busColors = ['#097b77', '#c6512c', '#8951c8', '#216ad0', '#b53678', '#997419'];
const walkColor = '#888888';

export const collect = (features: Feature[]): Drawing => ({ type: 'FeatureCollection', features });

export function frameOf(paths: Point[][]): Frame | undefined {
  const points = paths.flat();
  if (!points.length) return;
  const frame: Frame = [180, 90, -180, -90];
  for (const [x, y] of points) {
    frame[0] = Math.min(frame[0], x);
    frame[1] = Math.min(frame[1], y);
    frame[2] = Math.max(frame[2], x);
    frame[3] = Math.max(frame[3], y);
  }
  return frame;
}
/** The frame of everything that is drawn. */
export const frameAround = ({ features }: Drawing) =>
  frameOf(
    features.map(({ geometry }): Point[] =>
      geometry.type === 'Point'
        ? [geometry.coordinates as Point]
        : geometry.type === 'LineString'
          ? (geometry.coordinates as Point[])
          : geometry.type === 'MultiLineString'
            ? (geometry.coordinates.flat() as Point[])
            : [],
    ),
  );
export const inView = ([x, y]: Point, { west, south, east, north }: Viewport) =>
  x >= west && x <= east && y >= south && y <= north;

export const meets = (frame: Frame, { west, south, east, north }: Viewport) =>
  frame[0] <= east && frame[2] >= west && frame[1] <= north && frame[3] >= south;

const point = (coordinates: Point, properties: GeoJSON.GeoJsonProperties): Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates },
  properties,
});
const stroke = (coordinates: Point[], properties: GeoJSON.GeoJsonProperties): Feature => ({
  type: 'Feature',
  geometry: { type: 'LineString', coordinates },
  properties,
});

/** The number of the section between two calls of a pattern, in either direction. */
export function hopsOf({ calls, path = [] }: Pattern) {
  const hops = new Map<string, number>();
  path.forEach((number, i) => {
    if (number === null) return;
    hops.set(`${calls[i]} ${calls[i + 1]}`, number);
    const back = `${calls[i + 1]} ${calls[i]}`;
    if (!hops.has(back)) hops.set(back, number);
  });
  return (from: string, to: string) => hops.get(`${from} ${to}`);
}
export const pathBetween = (sections: Sections, number: number | undefined, from: string) => {
  const section = number === undefined ? undefined : sections.get(number);
  return section && (section.from === from ? section.path : section.path.toReversed());
};

export interface Stretch {
  pattern?: Pattern;
  line?: Line;
  calls: string[];
}
/** The services that the map shows while none is picked. Buses would cover everything else. */
export const servicesShown = (net: Net, mode?: Mode) =>
  net.lines.filter(
    (line) => line.role === 'service' && !line.suspended && (mode ? line.mode === mode : line.mode !== 'bus'),
  );
export const sectionsIn = (stretches: Stretch[]) =>
  stretches.flatMap(({ pattern, calls }) => {
    if (!pattern?.path) return [];
    const hop = hopsOf(pattern);
    return calls.slice(1).flatMap((to, i) => hop(calls[i], to) ?? []);
  });

/**
 * Lines with their stops. Where no track is known the line is a sketch from stop to stop. Lines to compare are drawn
 * apart, because they can share a road.
 */
export function drawStretches(
  net: Net,
  stretches: Stretch[],
  sections: Sections,
  reader: Reader,
  apart = false,
): Feature[] {
  const pins = new Map<string, { color: string; rank: number }>();
  const all = [...new Set(stretches.map(({ line }) => line?.id))];
  const lines = stretches.flatMap(({ pattern, line, calls }) => {
    const i = all.indexOf(line?.id);
    const color = pattern?.color ?? line?.color ?? busColors[i % busColors.length];
    const common = { line: line?.id ?? '', color, offset: apart ? (i - (all.length - 1) / 2) * 3 : 0 };
    calls.forEach((id, n) => {
      const rank = n === 0 || n === calls.length - 1 ? 0 : net.signs(net.place(id) ?? {}).length > 1 ? 1 : 2;
      if ((pins.get(id)?.rank ?? 3) > rank) pins.set(id, { rank, color });
    });
    const hop = pattern && hopsOf(pattern);
    const parts: { sketch: boolean; path: Point[] }[] = [];
    let broken = false;
    calls.slice(1).forEach((to, n) => {
      const known = pathBetween(sections, hop?.(calls[n], to), calls[n]);
      const path = known ?? net.positions([calls[n], to]);
      const before = broken ? undefined : parts.at(-1);
      broken = path.length < 2;
      if (broken) return;
      if (before && before.sketch === !known) before.path.push(...path);
      else parts.push({ sketch: !known, path: [...path] });
    });
    return parts.map(({ sketch, path }) => stroke(path, { ...common, sketch }));
  });
  return [
    ...lines,
    ...[...pins].flatMap(([id, look]) => {
      const place = net.place(id);
      return place?.position
        ? [point(place.position, { ...look, title: titleOf(place, reader), code: id, urban: true })]
        : [];
    }),
  ];
}

/** The rides of a journey in the colors of their lines, and the walks between them. */
export const stretchesOf = (net: Net, { legs }: Journey): Stretch[] =>
  legs
    .filter(isRide)
    .map(({ line, pattern, calls }) => ({ line: net.line(line), pattern: net.pattern(pattern), calls }));
export function drawJourney(net: Net, journey: Journey, sections: Sections, reader: Reader): Feature[] {
  const walks = journey.legs.flatMap((leg) => {
    const ends = isRide(leg) ? [] : net.positions([leg.from, leg.to]);
    return ends.length === 2 ? [stroke(ends, { line: '', color: walkColor, sketch: true, offset: 0 })] : [];
  });
  return [...walks, ...drawStretches(net, stretchesOf(net, journey), sections, reader)];
}

/** The ways to walk from the open place, each with its length at its other end. */
export function drawWalks(
  net: Net,
  walks: Pick<Link, 'from' | 'to' | 'metres'>[],
  reader: Reader,
  length: (metres: number) => string,
) {
  return walks.flatMap(({ from, to, metres }): Feature[] => {
    const ends = net.positions([from, to]);
    const place = net.place(to);
    if (ends.length < 2 || !place) return [];
    const title = `${titleOf(place, reader)} ${length(metres)}`;
    return [
      stroke(ends, { line: '', color: walkColor, sketch: true, offset: 0 }),
      point(ends[1], { title, code: to, urban: true, rank: 0, color: walkColor }),
    ];
  });
}

/** One trip over everything else on the map, without the parts whose track is unknown. */
export function drawTrip(net: Net, { calls, path = [] }: Pattern, sections: Sections, reader: Reader): Drawing {
  return collect([
    ...calls.flatMap((id, i) => {
      const place = net.place(id);
      const rank = i === 0 || i === calls.length - 1 ? 0 : 1;
      return place?.position ? [point(place.position, { title: titleOf(place, reader), code: id, rank })] : [];
    }),
    ...path.flatMap((number, i) => {
      const known = pathBetween(sections, number ?? undefined, calls[i]);
      return known ? [stroke(known, {})] : [];
    }),
  ]);
}

const kindOf = (mode: Mode) => (mode === 'metro' ? 'intercity' : mode);
/** The whole network from afar. */
export const drawOverview = (overview: Overview, shown: (line: string, mode: Mode) => boolean): Feature[] =>
  overview.flatMap(([line, color, mode, coordinates]) =>
    shown(line, mode)
      ? [
          {
            type: 'Feature',
            geometry: { type: 'MultiLineString', coordinates },
            properties: { line, kind: kindOf(mode), ...(color ? { color } : {}) },
          },
        ]
      : [],
  );
/** Every track close by, in the color of the first line that is shown. */
export const drawTracks = (net: Net, tracks: Track[], shown?: (line: string, mode: Mode) => boolean): Feature[] =>
  tracks.flatMap(({ lines, mode, path, use }) => {
    const line = shown ? lines.find((id) => shown(id, net.line(id)?.mode ?? mode)) : lines[0];
    if (shown && !line) return [];
    const color = net.line(line)?.color;
    return [stroke(path, { line: line ?? '', kind: kindOf(mode), service: !!use, ...(color ? { color } : {}) })];
  });

const mostHubs = 150;
/** The stations where most lines meet. A station of a complex counts for the complex. */
export function drawHubs(
  net: Net,
  shown: (line: string, mode: Mode) => boolean,
  reader: Reader,
  alone: boolean,
): Feature[] {
  const counts = new Map<Place, number>();
  for (const line of net.lines) {
    if (line.role === 'corridor' || !shown(line.id, line.mode)) continue;
    const calls = line.places ?? net.patternsOf(line.id).flatMap((pattern) => pattern.calls);
    for (const whole of new Set(calls.map((id) => net.whole(id))))
      if (whole) counts.set(whole, (counts.get(whole) ?? 0) + 1);
  }
  return [...counts]
    .filter(([{ position }, count]) => position && count >= (alone ? 1 : 2))
    .sort((a, b) => b[1] - a[1])
    .slice(0, mostHubs)
    .map(([place, count]) =>
      point(place.position!, {
        title: titleOf(place, reader).replace(/ (Railway )?Station$/i, ''),
        code: place.id,
        rank: -count,
      }),
    );
}

/** How many people a place counts, in one hour or on a day. */
export function drawVolume(
  net: Net,
  counts: Iterable<[place: string, count: number]>,
  reader: Reader,
  least = 1,
): Feature[] {
  return [...counts].flatMap(([id, count]) => {
    const place = net.place(id);
    return place?.position && count >= least
      ? [point(place.position, { title: titleOf(place, reader), code: id, count, volume: true })]
      : [];
  });
}
export const atHour = ({ places }: Demand, hour: number) =>
  Object.entries(places).map(([id, bins]): [string, number] => [id, bins[2 * hour] + bins[2 * hour + 1]]);

/** The patterns that show a line with all its branches: the longest one, and each that adds a stretch to those before. */
export function branchesOf(net: Net, line: string): Pattern[] {
  const known = new Set<string>();
  return net
    .patternsOf(line)
    .toSorted((a, b) => b.calls.length - a.calls.length)
    .filter(({ calls }) => {
      const hops = calls.slice(1).map((to, i) => [calls[i], to].sort().join(' '));
      const adds = hops.some((hop) => !known.has(hop));
      for (const hop of hops) known.add(hop);
      return adds;
    });
}
